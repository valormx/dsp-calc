/**
 * 传送带 / 分拣器等级与单条产线的物流容量计算。
 *
 * 数值来源：戴森球计划 BWIKI（wiki.biligame.com/dsp）
 *  - 传送带：6 / 12 / 30 个每秒；解锁「集装物流系统」后蓝带可 4 堆叠 → 120 个每秒。
 *  - 分拣器（1 格距离）：1.5 / 3 / 6 / 10 个货物每秒；集装分拣器可搬运 4 堆叠 → 40 个每秒。
 *
 * 计算口径（按实际布局：每种原料各一条进料带，出料单独一条带）：
 *   1. 单台设备每秒完成配方轮数 = 建筑倍率 / 配方时间(秒)，再按增产模式修正。
 *   2. 每条「物料流」= 一种原料的进料 或 一种产物的出料，各自独占一条传送带；
 *      该流单台每秒吞吐 = 配方中该物料数量 × 每秒轮数（出料再乘增产倍率）。
 *      同一物品若既是原料又是产物，也按两条独立的带分别计算，不合并。
 *   3. 每条流上每台设备固定配 1 个分拣器（1 格距离），不存在一条流配多个分拣器的情况。
 *   4. 标称上限由带速决定：包裹能挤满时，该侧最多串联 floor(带速 / 单台速率) 台。
 *   5. 出料侧还要看爪能不能形成堆叠：带上实际吞吐 = 包裹速率 × min(带堆叠, 爪堆叠)。
 *      4 堆叠带的 120/s 配不堆叠的普通爪只能走 30/s，台数上限必须按这个真实流量取
 *      （30 台），否则照着 120 台去摆一定在产品端堵住；换集装分拣器才能回到 120 台。
 *      进料侧不受此限——带上的包裹由上游产线形成，本线进料爪只负责取料。
 *   6. 单台速率 > 爪速时设备饿料 / 堵料，这一项与台数上限无关，只能升级爪来解决。
 *   7. 进料与出料的分拣器分别计算：两组的吞吐速率通常不同（出料还叠增产倍率），
 *      实际布局里也允许进料用低速爪、出料用高速爪。每组各取组内最高速率的流定档。
 *   8. 分拣器可选「自动」：进料侧按设备消耗速率选档（留一档余量）；
 *      出料侧按「标称满载总产出」选档，所以 4 堆叠带下的出料侧会自动落到集装分拣器。
 *      因为不同产线可能用不同等级的工厂，自动档按行计算而不改动全局设置。
 *
 * 注意：混带、多带并联、分拣器跨 2~3 格降速等情况不在估算范围内。
 */

// 单位统一为「个/秒」。stack 表示该等级下单个货物包裹可堆叠的物品数。
export const BELT_LEVELS = [
    {value: 1, name: '传送带 Mk.I', icon: '传送带', speed: 6, stack: 1},
    {value: 2, name: '高速传送带 Mk.II', icon: '高速传送带', speed: 12, stack: 1},
    {value: 3, name: '极速传送带 Mk.III', icon: '极速传送带', speed: 30, stack: 1},
    {value: 4, name: '极速传送带 · 4堆叠', icon: '极速传送带', speed: 120, stack: 4},
];

export const SORTER_LEVELS = [
    {value: 1, name: '分拣器 Mk.I', short: 'Mk.I', icon: '分拣器', speed: 1.5, stack: 1},
    {value: 2, name: '高速分拣器 Mk.II', short: 'Mk.II', icon: '高速分拣器', speed: 3, stack: 1},
    {value: 3, name: '极速分拣器 Mk.III', short: 'Mk.III', icon: '极速分拣器', speed: 6, stack: 1},
    {value: 4, name: '集装分拣器 · 4堆叠', short: '集装', icon: '集装分拣器', speed: 10, stack: 4},
];

export const DEFAULT_BELT_LEVEL = 3;
export const DEFAULT_SORTER_LEVEL = 3;

// value 0 = 自动：每条产线按自身工厂的物料速率匹配分拣器档位，并留一档余量。
// 因为不同产线可能用不同等级的工厂，自动档按行计算，不改动全局设置。
export const AUTO_SORTER_LEVEL = 0;
export const AUTO_SORTER = {
    value: AUTO_SORTER_LEVEL,
    name: '自动（按设备匹配）',
    short: '自动',
    icon: null,
    speed: 0,
    stack: 1,
    auto: true
};

export const BELT_OPTIONS = BELT_LEVELS.map(x => ({value: x.value, label: `${x.name} · ${x.speed}/s`}));
export const SORTER_OPTIONS = [
    {value: AUTO_SORTER_LEVEL, label: '自动 · 按设备等级匹配'},
    ...SORTER_LEVELS.map(x => ({
        value: x.value,
        label: `${x.name} · ${x.speed * x.stack}/s`
    }))
];

export function get_belt_level(value) {
    return BELT_LEVELS.find(x => x.value === Number(value)) || BELT_LEVELS[DEFAULT_BELT_LEVEL - 1];
}

export function get_sorter_level(value) {
    if (Number(value) === AUTO_SORTER_LEVEL) return AUTO_SORTER;
    return SORTER_LEVELS.find(x => x.value === Number(value)) || SORTER_LEVELS[DEFAULT_SORTER_LEVEL - 1];
}

/**
 * 计算一条产线在指定传送带 / 分拣器等级下的串联上限。
 *
 * @param {object} recipe       game_data.recipe_data 的配方（中文键：原料/产物/时间）
 * @param {object} factory_info game_data.factory_data[设施][建筑]（含「倍率」「名称」）
 * @param {object} scheme_recipe scheme_data.scheme_for_recipe[recipe_id]（增产模式/增产点数）
 * @param {object} game_data     含 proliferator_effect
 * @param {object} settings     含 acc_rate / inc_rate
 * @param {object} belt         BELT_LEVELS 中的一项
 * @param {object} sorter_in    进料分拣器：SORTER_LEVELS 中的一项，或 AUTO_SORTER
 * @param {object} sorter_out   出料分拣器：同上
 * @returns {object|null} 计算结果；无配方或数据异常时返回 null
 */
export function compute_line_capacity(recipe, factory_info, scheme_recipe, game_data, settings, belt, sorter_in, sorter_out) {
    if (!recipe || !factory_info) return null;
    const recipe_time = Number(recipe['时间']);
    const building_speed = Number(factory_info['倍率']);
    if (!(recipe_time > 0) || !(building_speed > 0)) return null;

    const mode = Number(scheme_recipe?.['增产模式'] ?? 0);
    const pro_num = Number(scheme_recipe?.['增产点数'] ?? 0);
    const pro_effect = game_data?.proliferator_effect?.[pro_num] || {'加速效果': 1, '增产效果': 1};
    const acc_rate = Number(settings?.acc_rate ?? 1);
    const inc_rate = Number(settings?.inc_rate ?? 1);

    // 每秒完成的配方轮数；加速模式直接提高轮速，增产 / 透镜模式只提高产物数量。
    let cycles_per_sec = building_speed / recipe_time;
    let output_multiplier = 1;
    if (pro_num > 0) {
        if (mode === 1) {
            cycles_per_sec *= pro_effect['加速效果'] * acc_rate;
        } else if (mode === 2) {
            output_multiplier = pro_effect['增产效果'] * inc_rate;
        } else if (mode === 3) {
            // 射线接收站透镜喷涂：按加速效果计算额外产出
            output_multiplier = pro_effect['加速效果'] * acc_rate;
        }
        // 模式 4（分馏塔增产）按游戏内独立公式计算，此处保持保守估计。
    }

    // 每条物料流独占一条带：一种原料一条进料带，一种产物一条出料带。
    const flows = [];
    for (const [name, count] of Object.entries(recipe['原料'] || {})) {
        flows.push({name, kind: '进料', rate: Number(count) * cycles_per_sec});
    }
    for (const [name, count] of Object.entries(recipe['产物'] || {})) {
        flows.push({name, kind: '出料', rate: Number(count) * cycles_per_sec * output_multiplier});
    }
    if (flows.length === 0) return null;

    const belt_speed = belt.speed;
    const belt_pack_rate = belt_speed / belt.stack;   // 包裹数/秒

    // 能喂饱某条流的最低分拣器档位；连最高档都不够时返回最高档。
    function min_sorter_for(rate) {
        return SORTER_LEVELS.find(x => x.speed * x.stack >= rate - 1e-9)
            || SORTER_LEVELS[SORTER_LEVELS.length - 1];
    }

    // 推荐档位 = 最低要求再高一档，留出余量
    // （实践中 Mk.III 制造台不会只配刚好够用的分拣器，而是配极速分拣器）。
    function next_sorter(sorter) {
        return SORTER_LEVELS.find(x => x.value === sorter.value + 1) || sorter;
    }

    // 某个档位下这条带实际能通过的物品数：
    //  - 进料侧：包裹由上游产线形成，带的吞吐就是标称带速，与本线进料爪无关；
    //  - 出料侧：包裹由本线出料爪放上去，堆叠数只能取「带堆叠数」与「爪堆叠数」的较小值，
    //    普通爪一次只放 1 个，4 堆叠带的 120/s 实际只有 30/s。
    function belt_capacity_with(sorter, is_input) {
        return is_input ? belt_speed : belt_pack_rate * Math.min(belt.stack, sorter.stack);
    }

    for (const flow of flows) {
        flow.min_sorter = min_sorter_for(flow.rate);
    }

    // 进料 / 出料各配一套分拣器：组内吞吐最高那条流决定所需档位，
    // 两组的速率通常不同（出料还要叠增产倍率），实际布局也允许两侧用不同等级。
    //
    // 顺序是先定台数、再定爪：上限只由传送带运力决定，然后检查分拣器在这个台数下够不够用。
    function resolve_side(kind, chosen) {
        const side_flows = flows.filter(f => f.kind === kind);
        if (side_flows.length === 0) return null;
        const is_input = kind === '进料';
        const peak = side_flows.reduce((a, b) => b.rate > a.rate ? b : a, side_flows[0]);

        // ① 标称上限：包裹能挤满时这条带最多过多少台。进料侧这就是真实上限；
        //    出料侧还要看爪能不能形成堆叠（见 ③）。
        const belt_limit_belt = peak.rate > 0
            ? Math.floor(belt_speed / peak.rate + 1e-9) : Infinity;
        // 标称满载总流量：反查「这个台数下爪要多大的承载能力」
        const full_load_nominal = Number.isFinite(belt_limit_belt)
            ? peak.rate * belt_limit_belt : 0;

        // ② 分拣器档位：单台速率要够；出料侧还要扛得住标称满载总流量
        //    （扛不住说明必须用集装爪形成堆叠，否则产品在带上堵住）
        function fits(x) {
            if (x.speed * x.stack < peak.rate - 1e-9) return false;
            if (is_input) return true;
            return belt_capacity_with(x, false) >= full_load_nominal - 1e-9;
        }

        const required = SORTER_LEVELS.find(fits) || SORTER_LEVELS[SORTER_LEVELS.length - 1];
        const suggested = next_sorter(required);
        const auto = !!chosen?.auto;
        const effective = auto ? suggested : (chosen || SORTER_LEVELS[DEFAULT_SORTER_LEVEL - 1]);

        const speed = effective.speed * effective.stack;
        const belt_capacity = belt_capacity_with(effective, is_input);

        // ③ 实际可达台数：出料侧带上能形成多少堆叠由爪决定，普通爪配 4 堆叠带只走 30/s，
        //    台数上限必须按这个真实流量取，不能按标称 120/s 报。
        //    进料侧 belt_capacity 就是带速，两者相等，不影响结果。
        const belt_limit = peak.rate > 0
            ? Math.min(belt_limit_belt, Math.floor(belt_capacity / peak.rate + 1e-9))
            : Infinity;
        // 爪不堆叠把带速拖低了：上限低于标称，提示换集装爪能到多少台
        const stack_limited = !is_input && belt_limit < belt_limit_belt;

        for (const flow of side_flows) {
            flow.sorter_ok = flow.rate <= speed + 1e-9;
        }
        const limiting = side_flows.filter(f => !f.sorter_ok);
        return {
            kind,
            belt_count: side_flows.length,
            flows: side_flows,
            peak_item: peak.name,
            peak_rate: peak.rate,
            required,
            suggested,
            auto,
            sorter: effective,
            // 分拣器速率不足时设备无法满速，只能升级档位，不存在「一台配多个爪」的方案
            speed,
            stack: is_input ? belt.stack : Math.min(belt.stack, effective.stack),
            belt_capacity,
            // 该上限下单侧的实际满载流量
            full_load: Number.isFinite(belt_limit) ? peak.rate * belt_limit : 0,
            // 标称上限（爪能堆满包裹时的台数），用于提示「换集装爪能到 N 台」
            belt_limit_belt,
            // 爪拖低了带速上限，而不是带本身不够
            stack_limited,
            // 爪能否撑到标称台数（进料侧恒为 true）
            belt_full: !stack_limited,
            belt_limit,
            sorter_ok: limiting.length === 0,
            ok: limiting.length === 0,
            limiting_flows: limiting,
        };
    }

    const input = resolve_side('进料', sorter_in);
    const output = resolve_side('出料', sorter_out);
    const sides = [input, output].filter(Boolean);
    if (sides.length === 0) return null;

    // 整条线要同时满足进料与出料，取两侧里更小的带宽上限。
    // 上限相同时优先把「爪撑不住」的一侧标为瓶颈——那才是真正先撞墙的地方。
    const limit_side = sides.reduce((a, b) => {
        if (b.belt_limit !== a.belt_limit) return b.belt_limit < a.belt_limit ? b : a;
        if (b.belt_full !== a.belt_full) return b.belt_full ? a : b;
        return a;
    });
    if (!Number.isFinite(limit_side.belt_limit)) return null;

    return {
        factory_name: factory_info['名称'],
        belt_speed,
        belt_name: belt.name,
        belt_stack: belt.stack,
        flows,
        input,
        output,
        input_belt_count: input ? input.belt_count : 0,
        output_belt_count: output ? output.belt_count : 0,
        max_rate: limit_side.peak_rate,
        bottleneck_item: limit_side.peak_item,
        bottleneck_kind: limit_side.kind,
        cycles_per_sec,
        belt_limit: limit_side.belt_limit,
        // 两侧都满足才算整条产线满速；否则按提示升级对应一侧的分拣器
        sorter_ok: (!input || input.ok) && (!output || output.ok),
        limiting_flows: [...(input?.limiting_flows || []), ...(output?.limiting_flows || [])],
    };
}
