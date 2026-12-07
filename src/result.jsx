import {useContext, useMemo, useState, useEffect, useRef} from 'react';
import {createPortal} from 'react-dom';
import {Modal} from 'bootstrap';
import {CompactModeContext, GlobalStateContext, SchemeDataSetterContext, SettingsSetterContext} from './contexts';
import {ItemIcon} from './icon';
import {NplRows} from './natural_production_line';
import {HorizontalMultiButtonSelect, Recipe} from './recipe';
import {AutoSizedInput} from './ui_components/auto_sized_input.jsx';
import {compute_line_capacity, get_belt_level, get_sorter_level} from './logistics_data.js';
import {FUEL_RODS, find_fuel_rod} from './fuel_rods.js';

const ValueWithDifference = ({currentValue, previousValue, fixedNum}) => {
    const global_state = useContext(GlobalStateContext);
    const digits = fixedNum ?? global_state.settings.fixed_num;
    // 如果没有上一次的值或者值相同，则只显示当前值
    if (previousValue === undefined || Math.abs(currentValue - previousValue) < 1e-6) {
        return <>
            {currentValue.toFixed(digits)}
        </>;
    }

    // 计算差值
    const diff = currentValue - previousValue;
    const diffSign = diff > 0 ? '+' : '';

    // 根据差值正负设置颜色
    const color = diff > 0 ? 'red' : 'green';

    return (
        <>
            {currentValue.toFixed(digits)}
            <span className="text-xs align-sub" style={{ fontSize: '0.7em', verticalAlign: 'sub', color: color, opacity: '0.5', marginLeft: '2px', marginRight: '2px' }}>
                {diffSign}{diff.toFixed(digits)}
            </span>
        </>
    );
};

// 燃料棒热值（MJ/根）与名称定义在 fuel_rods.js

function FuelRodCost({totalEnergyCost, previousTotalEnergyCost, timeTick, iconSize}) {
    const global_state = useContext(GlobalStateContext);
    const set_settings = useContext(SettingsSetterContext);
    const unit = timeTick === 60 ? "min" : "sec";
    // 燃料棒消耗数值通常很小，至少保留 3 位小数
    const digits = Math.max(global_state.settings.fixed_num, 3);
    const chosen = global_state.settings.power_fuel;
    const fuel_options = [{value: "", label: "不计入"}].concat(
        FUEL_RODS.map(rod => ({value: rod.item, label: rod.label}))
    );

    return <fieldset className="w-fit">
        <legend>
            <small title="按热值折算（发电机基础热效率 100%）：黑棒=反物质燃料棒 7200 MJ/根（人造恒星），黄棒=奇异湮灭燃料棒 72000 MJ/根（人造恒星），核能=氘核燃料棒 600 MJ/根（微型聚变发电站）">
                燃料棒消耗
            </small>
        </legend>
        <table>
            <tbody>
            {FUEL_RODS.map(({item, label, energy}) => {
                const currentValue = totalEnergyCost * timeTick / energy;
                const previousValue = previousTotalEnergyCost === undefined
                    ? undefined
                    : previousTotalEnergyCost * timeTick / energy;
                return <tr key={item} className={item === chosen ? "fuel-row-selected" : ""}>
                    <td className="d-flex align-items-center text-nowrap">
                        <span className="ms-auto me-1 compact-hide-text" title={item}>{label}</span>
                        <ItemIcon item={item} size={iconSize}/>
                    </td>
                    <td className="ps-2 text-nowrap">
                        {'x '}
                        <ValueWithDifference currentValue={currentValue} previousValue={previousValue}
                                             fixedNum={digits}/>
                        /{unit}
                    </td>
                </tr>;
            })}
            </tbody>
        </table>
        <div className="d-flex align-items-center gap-1 mt-1">
            <small className="text-muted compact-hide-text">计入计划</small>
            <HorizontalMultiButtonSelect choice={chosen || ""} options={fuel_options}
                                         onChange={(value) => set_settings({power_fuel: value || null})}/>
        </div>
        <small className="text-muted d-block">
            {chosen
                ? "所选燃料按总电力折算后进入配方表，其产线耗电已回代计算"
                : "按总电力（含采集设备）折算"}
        </small>
    </fieldset>;
}

export function RecipeSelect({item, choice, onChange, compact}) {
    const global_state = useContext(GlobalStateContext);

    let game_data = global_state.game_data;
    let item_data = global_state.item_data;

    if (item_data[item].length == 2) {
        let recipe_index = item_data[item][1];
        let recipe = game_data.recipe_data[recipe_index];
        return <div className="my-1 px-2 py-1"><Recipe recipe={recipe} compact={compact}/></div>
    } else {
        let doms = [];
        for (let i = 1; i < item_data[item].length; i++) {
            let recipe_index = item_data[item][i];
            let recipe = game_data.recipe_data[recipe_index];
            let bg_class = (i == choice) ? "selected" : "";
            doms.push(<a key={i}
                         className={`recipe-item px-2 py-1 d-block text-decoration-none text-reset cursor-pointer ${bg_class}`}
                         onClick={() => onChange(i)}>
                <Recipe recipe={recipe} compact={compact}/>
            </a>);
        }

        return <div className="border-recipe-item">{doms}</div>;
    }
}

export function ProNumSelect({choice, onChange, icon_size}) {
    const global_state = useContext(GlobalStateContext);
    let game_data = global_state.game_data;
    let pro_num_text = {};
    for (let i = 0; i < game_data.proliferator_data.length; i++) {
        pro_num_text[game_data.proliferator_data[i]["增产点数"]] = game_data.proliferator_data[i]["名称"];
    }
    let pro_num_options = [];
    for (let i = 0; i < game_data.proliferator_effect.length; i++) {
        if (i == 0) {
            continue;
        } else if (global_state.proliferator_price[i] != -1)
            pro_num_options.push({value: i, item_icon: pro_num_text[i]});

    }

    return <HorizontalMultiButtonSelect choice={choice} options={pro_num_options} onChange={onChange}
                                        icon_size={icon_size} optionType={"proNumSelect"}/>;
}

export const pro_mode_class = {
    [1]: "pro-mode-speedup",
    [2]: "pro-mode-extra-products"
}

export function ProModeSelect({recipe_id, choice, onChange, recommend}) {
    const global_state = useContext(GlobalStateContext);
    let game_data = global_state.game_data;
    let pro_modes = {[0]: "无"};
    //如果是增产塔，只能选择增产分馏
    if (game_data.recipe_data[recipe_id]["增产"] & (1 << 3)) {
        pro_modes = {};
    }
    ["加速", "增产", "接收站透镜喷涂", "增产分馏"].forEach((e, i) => {
        if (game_data.recipe_data[recipe_id]["增产"] & (1 << i)) pro_modes[i + 1] = e
    })
    let options = Object.entries(pro_modes).map(([value, label]) => {
        let recommended = recommend && Number(value) === recommend.mode;
        return {
            value: value,
            label: label,
            className: `${pro_mode_class[value] || ""} ${recommended ? "pro-mode-recommended" : ""}`.trim(),
            badge: recommended ? "荐" : undefined,
        };
    });

    let tip = null;
    if (recommend) {
        let mode_name = recommend.mode === 1 ? "加速" : "增产";
        let ratio_text = recommend.ratio === null ? "—" : recommend.ratio.toFixed(2);
        tip = `推荐「${mode_name}」\n上游成本 S ÷ 本步成本 K = ${ratio_text}，临界值 ${recommend.threshold.toFixed(2)}\n`
            + `比值低于临界值时加速更省机器，高于时增产更省上游物料`;
        if (recommend.assumed) {
            tip += "\n当前该配方未喷涂增产剂，此建议按可用的最高级增产剂估算";
        }
    }

    return <span className="d-inline-block" title={tip || undefined}>
        <HorizontalMultiButtonSelect choice={choice} options={options} onChange={onChange}
                                     className={"raw-text-selection"}/>
    </span>;
}

export function FactorySelect({recipe_id, choice, onChange, no_gap, icon_size}) {
    const global_state = useContext(GlobalStateContext);
    let game_data = global_state.game_data;

    let factory_kind = game_data.recipe_data[recipe_id]["设施"];
    let factory_list = game_data.factory_data[factory_kind];

    let options = factory_list.map((factory_data, idx) => (
        {value: idx, item_icon: factory_data["名称"]}
    ));

    return <HorizontalMultiButtonSelect choice={choice} options={options} onChange={onChange}
                                        no_gap={no_gap} icon_size={icon_size}/>;
}
// 简易的对象相等性检查函数
const isEqual = (obj1, obj2) => {
    if (!obj1 || !obj2) return obj1 === obj2;

    // 比较能源成本
    if (Math.abs(obj1.energyCost - obj2.energyCost) > 1e-6 ||
        Math.abs(obj1.totalEnergyCost - obj2.totalEnergyCost) > 1e-6) {
        return false;
    }

    // 比较建筑数量
    const buildings1 = Object.keys(obj1.buildingCounts);
    const buildings2 = Object.keys(obj2.buildingCounts);

    if (buildings1.length !== buildings2.length) {
        return false;
    }

    for (const building of buildings1) {
        if (obj1.buildingCounts[building] !== obj2.buildingCounts[building]) {
            return false;
        }
    }

    // 比较原矿材料
    const materials1 = Object.keys(obj1.rawMaterials);
    const materials2 = Object.keys(obj2.rawMaterials);

    if (materials1.length !== materials2.length) {
        return false;
    }

    for (const material of materials1) {
        if (Math.abs(obj1.rawMaterials[material] - (obj2.rawMaterials[material] || 0)) > 1e-6) {
            return false;
        }
    }

    return true;
};

/**
 * 单行「物流上限」：按全局选择的传送带 / 分拣器等级，
 * 先按带速算出这条带能串多少台当前工厂（与爪无关），
 * 再检查进料 / 出料两套分拣器在这个台数下够不够用。
 * 出料侧还要扛得住 N 台满载的总产出，扛不住就说明必须上集装分拣器（普通爪不堆叠）。
 * 也供 natural_production_line.jsx 的「现有产线」行复用。
 *
 * need_count 是该行实际要摆的设备台数，用来算「需要几条产线 / 几个物流塔」。
 */
export function LogisticsCapacity({recipe, factory_info, scheme_recipe, game_data, settings,
                                      need_count}) {
    const belt = get_belt_level(settings.belt_level);
    const sorter_in = get_sorter_level(settings.sorter_level_in);
    const sorter_out = get_sorter_level(settings.sorter_level_out);
    const cap = compute_line_capacity(recipe, factory_info, scheme_recipe, game_data, settings,
        belt, sorter_in, sorter_out);
    if (!cap) return <span className="text-muted">—</span>;
    // 这一行实际要摆多少台设备（来自求解结果），据此算「需要几条产线」；
    // 没传（如自然产线还没填建筑数量）就按推荐上限估。
    const need_total = Number(need_count) || 0;

    const limit_text = cap.belt_limit > 9999 ? '≥9999' : `≤ ${cap.belt_limit}`;
    const fmt = v => v >= 10 ? v.toFixed(0) : v.toFixed(2);

    // 单侧摘要：档位 + 该档实际速率；爪把带速拖低时直接说明上限降到几台
    function side_text(side) {
        if (!side) return null;
        if (!side.sorter_ok) return `⚠ 需 ${side.required.short} 以上`;
        if (side.stack_limited) return `⚠ ${side.sorter.short} ${side.speed}/s → 上限 ${side.belt_limit} 台`;
        return `${side.sorter.short} ${side.speed}/s ✓`;
    }

    // 单侧压成一行：档位（够/不够）+ 带速口径。多原料按侧汇总，明细看表格各行即可
    function side_tooltip(side) {
        if (!side) return null;
        const head = `${side.kind} ${side.belt_count} 条带 → ` + (side.ok
            ? `${side.sorter.short} ${side.speed}/s ✓`
            : side.sorter_ok
                ? `${side.sorter.short} ${side.speed}/s`
                : `⚠ 需 ${side.required.short} 以上（现 ${side.sorter.short} ${side.speed}/s）`);
        let note;
        if (side.kind === '进料') {
            note = `带速 ${side.belt_capacity}/s，包裹由上游形成，爪只负责取料`;
        } else if (side.stack_limited) {
            note = `⚠ 爪不堆叠，带上只能走 ${fmt(side.belt_capacity)}/s → 上限 ${side.belt_limit} 台；`
                + (side.required === side.sorter
                    ? `标称带速可到 ${side.belt_limit_belt} 台`
                    : `换 ${side.required.name} 可到 ${side.belt_limit_belt} 台`);
        } else {
            note = `${side.stack > 1 ? `${side.stack} 堆叠，` : ''}`
                + `${side.belt_limit} 台满载 ${fmt(side.full_load)}/s`;
        }
        return `${head}｜${note}`;
    }

    // 星际物流塔推荐配置：先看「一个塔进出通吃」够不够，不够才拆成进料塔 + 出料塔。
    // 塔共 12 个带口（每口可进可出，方向由传送带朝向决定）+ 5 个物品槽，
    // 单塔方案里这两样都要被「进 + 出」同时分摊：
    //   ① 带口：1 条线占 (进种类 + 出种类) 个口 → 最多 floor(12 / 该数) 条线；
    //   ② 运力：单塔约 600 个/s（载重 1000 × 10 船、充能 300 MW、同星系），
    //      推荐只用 80%（480）吸收发船抖动 → 进出合计流量算；
    //   ③ 槽位：进出种类之和不能超 5 格。
    // 拆成两塔后两侧各 12 口、各 5 槽，1 条线每侧只占该侧种类数，线数翻倍但多一个塔。
    // 流量按「该侧所有流的速率之和 × 每条线台数」算：多原料是一条线要吃下全部原料，
    // 不能只按最快的单条带估。
    //
    // 多原料配方（宇宙矩阵 6 种原料 1 种产物）装不进单塔 5 格，只能拆；拆开时出料塔
    // 只坐 1 种产物、富余 4 槽，把 1~2 种微量原料改成「星际需求」由它代收，
    // 进料塔的槽位和带口同时减压，代价是出料塔的槽位 / 带口 / 运力。
    // 所以拆塔方案穷举「代收 0/1/2 种」，再按「塔数最少，其次线数最多」挑最优。
    const TOWER_PORTS = 12;
    const TOWER_SLOTS = 5;      // 星际塔 5 个物品槽（行星塔 4 个）
    const TOWER_SPILLOVER = 2;  // 最多代收 2 种原料
    const TOWER_LINES = 4;      // 默认最多推荐 4 条线，留余量
    const TOWER_LIMIT = 600;
    const TOWER_TARGET = 480;   // 推荐只用 80% 运力

    const has_in = !!cap.input;
    const has_out = !!cap.output;
    const in_count = has_in ? Math.max(1, cap.input_belt_count) : 0;
    const out_count = has_out ? Math.max(1, cap.output_belt_count) : 0;
    const line_flow_in = has_in
        ? cap.input.flows.reduce((s, f) => s + f.rate, 0) * cap.belt_limit : 0;
    const line_flow_out = has_out
        ? cap.output.flows.reduce((s, f) => s + f.rate, 0) * cap.belt_limit : 0;

    // 「够不够」的基准：这行实际要摆 need_total 台，每线 cap.belt_limit 台 → 需要几条线。
    // 没拿到台数（自然产线还没填建筑数量）就按推荐上限估。
    const need_lines = need_total > 0
        ? Math.max(1, Math.ceil(need_total / Math.max(1, cap.belt_limit) - 1e-9)) : null;
    const want_lines = Math.min(TOWER_LINES, need_lines ?? TOWER_LINES);

    // ① 单塔兼作进出（优先方案）：一个塔的 12 个带口 + 5 个物品槽要同时装下「进 + 出」。
    //    1 条线占 (进种类 + 出种类) 个口，运力按进出合计流量算，槽位按合计种类算。
    //    12 个口被进出分摊后线数会掉一半，但能省掉一整个塔 —— 先看它够不够。
    const both_kinds = in_count + out_count;
    const both_flow = line_flow_in + line_flow_out;
    const single_slots_ok = both_kinds > 0 && both_kinds <= TOWER_SLOTS;
    const single_by_port = both_kinds > 0 ? Math.floor(TOWER_PORTS / both_kinds) : Infinity;
    const single_by_power = both_flow > 0 ? Math.floor(TOWER_TARGET / both_flow) : Infinity;
    const single_lines = single_slots_ok
        ? Math.max(0, Math.min(TOWER_LINES, single_by_port, single_by_power)) : 0;

    // ② 拆成「进料塔 + 出料塔」：两侧各 12 口、各 5 槽，1 条线每侧只占该侧种类数，
    //    线数比单塔翻倍。原料装不进 5 槽时，出料塔富余的槽还能代收 1~2 种微量原料。
    //    代收候选按速率升序挑（对出料塔运力影响最小），且必须给进料塔留至少 1 种。
    const spill_max = has_in
        ? Math.max(0, Math.min(TOWER_SPILLOVER,
            Math.max(0, TOWER_SLOTS - out_count), in_count - 1))
        : 0;
    const spill_pool = has_in
        ? [...cap.input.flows].sort((a, b) => a.rate - b.rate).slice(0, spill_max)
        : [];
    const spill_flow_of = n =>
        spill_pool.slice(0, n).reduce((s, f) => s + f.rate, 0) * cap.belt_limit;

    // 该侧没有这个约束时用 Infinity 表示，最后和 TOWER_LINES 一起收敛
    function tower_plan(spill) {
        const in_n = in_count - spill;
        const out_n = out_count + spill;
        const flow_in = line_flow_in - spill_flow_of(spill);
        const flow_out = line_flow_out + spill_flow_of(spill);
        const in_by_port = in_n > 0 ? Math.floor(TOWER_PORTS / in_n) : Infinity;
        const out_by_port = out_n > 0 ? Math.floor(TOWER_PORTS / out_n) : Infinity;
        const in_by_power = flow_in > 0 ? Math.floor(TOWER_TARGET / flow_in) : Infinity;
        const out_by_power = flow_out > 0 ? Math.floor(TOWER_TARGET / flow_out) : Infinity;
        const by_port = Math.min(in_by_port, out_by_port);
        const by_power = Math.min(in_by_power, out_by_power);
        // 0 是有效值（一条线就超 480），不能当成「没数据」被 || 吞掉
        const lines = Math.max(1, Math.min(TOWER_LINES, by_port, by_power));
        const towers_for = (n, flow) => n <= 0 ? 0
            : Math.max(1, Math.ceil(n / TOWER_SLOTS), Math.ceil(lines * flow / TOWER_LIMIT));
        const in_towers = towers_for(in_n, flow_in);
        const out_towers = towers_for(out_n, flow_out);
        return {spill, in_n, out_n, flow_in, flow_out, by_port, by_power,
            lines, in_towers, out_towers, towers: in_towers + out_towers};
    }

    const plans = [];
    for (let s = 0; s <= spill_pool.length; s++) plans.push(tower_plan(s));
    // 拆塔方案内部：先比塔数，塔数相同再比线数
    const split_best = plans.reduce((a, b) =>
        (b.towers < a.towers || (b.towers === a.towers && b.lines > a.lines)) ? b : a);

    // 选型：单塔带得够需要的线数就用它（省一个塔），带不够才拆
    const use_single = single_lines >= want_lines;
    const sel = use_single
        ? {single: true, spill: 0, in_n: in_count, out_n: out_count,
            flow_in: line_flow_in, flow_out: line_flow_out,
            by_port: single_by_port, by_power: single_by_power,
            lines: single_lines, in_towers: 0, out_towers: 0, towers: 1}
        : split_best;
    // 实际推荐线数：能力上限与需求取小（这行只要 1 条线，就别写 4 条）
    const lines = Math.max(1, Math.min(sel.lines, want_lines));

    const used_in = lines * sel.flow_in;
    const used_out = lines * sel.flow_out;
    const tower_share = sel.single
        ? (used_in + used_out) / TOWER_LIMIT
        : Math.max(sel.in_towers ? used_in / sel.in_towers : 0,
            sel.out_towers ? used_out / sel.out_towers : 0) / TOWER_LIMIT;

    const tower_head = [];
    if (sel.in_towers > 0) tower_head.push(`${sel.in_towers} 进料`);
    if (sel.out_towers > 0) tower_head.push(`${sel.out_towers} 出料`);
    const tower_name = sel.single
        ? `1 个（${has_in && has_out ? '进出共用' : has_in ? '仅进料' : '仅出料'}）`
        : tower_head.join(' + ');
    const tower_line = `星际物流塔 ${tower_name} + ${lines} 条产线`
        + `（${cap.belt_limit * lines} 台）· `
        + [has_in ? `进料 ${fmt(used_in)}` : null, has_out ? `出料 ${fmt(used_out)}` : null]
            .filter(Boolean).join(' / ')
        + ` 个/s（占单塔 ${(tower_share * 100).toFixed(0)}%）`;

    // 代收只属于拆塔方案：单塔方案里所有种类本来就挤在同一个塔的 5 格里
    const spill_names = spill_pool.slice(0, sel.spill).map(f => f.name);
    const slot_line = sel.spill > 0
        ? `  分摊 ${in_count} 种原料 → 出料塔代收 ${sel.spill} 种（${spill_names.join('、')}）`
            + `：进料塔 ${sel.in_n} 槽 + 出料塔 ${sel.out_n} 槽`
        : (!sel.single && in_count > TOWER_SLOTS
            ? `  ⚠ 出料塔坐满 ${out_count} 种产物，无富余槽位代收 → 进料要 ${sel.in_towers} 个塔`
            : null);

    // 三条约束写成一行：带口 / 运力 各自够几条，最后取几条并归因
    const port_per_line = sel.in_n > 0
        ? `${sel.in_n} 进 + ${sel.out_n} 出` : `${sel.out_n} 出`;
    const bound_text = v => Number.isFinite(v) ? String(v) : '不限';
    let tone;
    if (need_lines && sel.lines >= need_lines) {
        tone = `需求 ${need_lines} 条，够用`;
    } else if (sel.lines >= TOWER_LINES) {
        tone = `余量足，按上限取 ${TOWER_LINES} 条`;
    } else if (sel.by_port <= sel.by_power) {
        tone = `带口只够 ${sel.lines} 条`;
    } else {
        tone = `运力只够 ${sel.lines} 条`;
    }
    const edge_line = `  约束 ${sel.single ? '单塔' : '1 线'} ${port_per_line} 口/线`
        + ` → 带口 ${bound_text(sel.by_port)} 条`
        + ` · 运力 ${sel.by_power < 1 ? '1 线就超' : bound_text(sel.by_power) + ' 条'}`
        + ` → 取 ${lines} 条（${tone}）`;

    // 选型说明：为什么用/不用单塔（只有进出两侧的配方才谈得上拆不拆）
    const single_why = !single_slots_ok
        ? `${both_kinds} 种 > ${TOWER_SLOTS} 槽，单塔装不下`
        : single_by_port <= single_by_power
            ? `单塔 1 线占 ${both_kinds} 口，只够 ${single_lines} 条`
            : `单塔运力只够 ${single_lines} 条`;
    const alt_line = has_in && has_out
        ? (sel.single
            ? (split_best.lines > sel.lines
                ? `  对比 拆成进料塔 + 出料塔能到 ${split_best.lines} 条，但要多一个塔`
                : `  对比 拆成进料塔 + 出料塔也只有 ${split_best.lines} 条，多一个塔不划算`)
            : `  对比 ${single_why} → 拆开能到 ${sel.lines} 条`)
        : null;

    // 一侧超过 1 个塔时说清原因（槽位还是运力）
    const over = [];
    const why = (n, count, slots) =>
        slots >= n ? `${count} 种 > ${TOWER_SLOTS} 槽` : `运力超 ${TOWER_LIMIT} 个/s`;
    if (sel.in_towers > 1) over.push(`进料 ${sel.in_towers} 个（${why(sel.in_towers, sel.in_n, Math.ceil(sel.in_n / TOWER_SLOTS))}）`);
    if (sel.out_towers > 1) over.push(`出料 ${sel.out_towers} 个（${why(sel.out_towers, sel.out_n, Math.ceil(sel.out_n / TOWER_SLOTS))}）`);
    // 需求线数超出一套配置的能力 → 明确说要按配比复制几组
    const short_line = (need_lines && lines < need_lines)
        ? `  ⚠ 需求 ${need_lines} 条产线，一套只够 ${lines} 条 → 整套复制 ${Math.ceil(need_lines / lines)} 组`
        : null;
    const tower_more = [over.length ? `  ⚠ 塔不够：${over.join('、')}` : null, short_line]
        .filter(Boolean).join('\n') || null;

    const tower_edge = [
        in_count > 1 && has_in
            ? `  进料 ${in_count} 种合计 ${fmt(line_flow_in)} 个/s（1 线 × ${cap.belt_limit} 台）`
            : null,
        slot_line,
        edge_line,
        alt_line,
        tower_more,
    ].filter(Boolean).join('\n');

    const tooltip = [
        `传送带 ${belt.name} ${cap.belt_speed}/s → 一条带 ≤ ${cap.belt_limit} 台 ${cap.factory_name}`
            + (cap.output?.stack_limited
                ? `（出料爪不堆叠，实际只用到 ${fmt(cap.output.belt_capacity)}/s）` : ''),
        `瓶颈 ${cap.bottleneck_item} ${cap.bottleneck_kind}带 ${cap.max_rate.toFixed(3)} 个/s`,
        side_tooltip(cap.input),
        side_tooltip(cap.output),
        tower_line,
        tower_edge,
        `口径 混带 / 多带并联 / 2~3 格爪降速未计入；单塔约 ${TOWER_LIMIT} 个/s`
            + `（载重 1000 × 10 船、充能 300 MW、起送量 100%）`,
    ].filter(Boolean).join('\n');

    return <div className="text-nowrap" title={tooltip} style={{lineHeight: 1.3}}>
        <div>
            <strong className={cap.belt_limit === 0 ? 'text-danger' : ''}>{limit_text} 台</strong>
            <small className="ms-1">{cap.factory_name}</small>
        </div>
        <small className="text-muted d-block logistics-detail">
            {cap.bottleneck_item} {cap.bottleneck_kind}带 {cap.max_rate.toFixed(2)}/s · {belt.name} {cap.belt_speed}/s
        </small>
        {cap.input && <small className={`d-block logistics-detail ${cap.input.ok && !cap.input.stack_limited ? 'text-muted' : 'text-warning'}`}>
            进料带 {cap.input.belt_count} 条 → {side_text(cap.input)}
        </small>}
        {cap.output && <small className={`d-block logistics-detail ${cap.output.ok && !cap.output.stack_limited ? 'text-muted' : 'text-warning'}`}>
            出料带 {cap.output.belt_count} 条 → {side_text(cap.output)}
        </small>}
    </div>;
}

export function Result({needs_list, set_needs_list, show_ore_popup, set_show_ore_popup, show_building_popup, set_show_building_popup}) {
    const global_state = useContext(GlobalStateContext);
    const set_scheme_data = useContext(SchemeDataSetterContext);
    const set_settings = useContext(SettingsSetterContext);
    const compact_mode = useContext(CompactModeContext);
    const is_compact = compact_mode !== "full";
    const is_mobile = compact_mode === "mobile";
    const mob_icon = is_mobile ? 20 : undefined;   // 总结面板/主图标

    // Refs for Bootstrap Modal instances
    const ore_modal_ref = useRef(null);
    const ore_modal_instance = useRef(null);
    const building_modal_ref = useRef(null);
    const building_modal_instance = useRef(null);

    // Initialize Bootstrap Modal instances
    useEffect(() => {
        if (ore_modal_ref.current) {
            ore_modal_instance.current = new Modal(ore_modal_ref.current);
            ore_modal_ref.current.addEventListener('hidden.bs.modal', () => {
                set_show_ore_popup(false);
            });
        }
    }, [ore_modal_ref]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        if (building_modal_ref.current) {
            building_modal_instance.current = new Modal(building_modal_ref.current);
            building_modal_ref.current.addEventListener('hidden.bs.modal', () => {
                set_show_building_popup(false);
            });
        }
    }, [building_modal_ref]); // eslint-disable-line react-hooks/exhaustive-deps

    // Show/hide Modal A based on show_ore_popup prop
    useEffect(() => {
        if (!ore_modal_instance.current) return;
        if (show_ore_popup) {
            ore_modal_instance.current.show();
        } else {
            ore_modal_instance.current.hide();
        }
    }, [show_ore_popup]);

    // Show/hide Modal B based on show_building_popup prop
    useEffect(() => {
        if (!building_modal_instance.current) return;
        if (show_building_popup) {
            building_modal_instance.current.show();
        } else {
            building_modal_instance.current.hide();
        }
    }, [show_building_popup]);

    // Auto-close both modals when exiting narrow/mobile mode
    useEffect(() => {
        if (compact_mode !== "narrow" && compact_mode !== "mobile") {
            set_show_ore_popup(false);
            set_show_building_popup(false);
        }
    }, [compact_mode, set_show_ore_popup, set_show_building_popup]);
    const mob_btn_icon = is_mobile ? 18 : undefined; // 表格内按钮图标
    // const [result_dict, set_result_dict] = useState(global_state.calculate());
    let game_data = global_state.game_data;
    let scheme_data = global_state.scheme_data;
    let settings = global_state.settings;
    let item_data = global_state.item_data;
    let item_graph = global_state.item_graph;
    let time_tick = settings.is_time_unit_minute ? 60 : 1;

    // TODO refactor to a simple list
    let mineralize_list = settings.mineralize_list;
    let natural_production_line = settings.natural_production_line;
    console.log("result natural_production_line", natural_production_line);

    // 建筑数与耗电的累加器：声明提前到求解之前，燃料棒迭代会在 useMemo 内复用 collect_energy
    let fixed_num = settings.fixed_num;
    let energy_cost = 0, miner_energy_cost = 0;
    let building_list = {};

    const [result_dict, lp_surplus_list] = useMemo(() => {
        console.log("CALCULATING");
        // 燃料棒计入生产计划时，其需求由总电力折算而来，而生产燃料棒本身也要耗电，
        // 因此用同一份需求反复求解，直到燃料棒需求收敛（通常 2~3 轮）
        const fuel_rod = find_fuel_rod(settings.power_fuel);
        if (!fuel_rod) return global_state.calculate(needs_list);
        let fuel_need = needs_list[fuel_rod.item] || 0;
        let res = global_state.calculate({...needs_list, [fuel_rod.item]: fuel_need});
        for (let round = 0; round < 8; round++) {
            const energy = collect_energy(res[0]);
            const next = (energy.energy_cost + energy.miner_energy_cost) * time_tick / fuel_rod.energy;
            const converged = Math.abs(next - fuel_need) <= Math.max(next * 2e-4, 1e-6);
            fuel_need = next;
            if (converged) break;
            res = global_state.calculate({...needs_list, [fuel_rod.item]: fuel_need});
        }
        // 收敛判定会提前 break，此时 res 仍是上一轮的燃料需求，与右侧按电力折算的值会差一点点，
        // 因此用最终需求再解一次，保证表格里的燃料需求和实际参与计算的需求完全一致
        return global_state.calculate({...needs_list, [fuel_rod.item]: fuel_need});
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [global_state, needs_list, settings.power_fuel, time_tick]);

    // 逐条配方的增产模式建议（按当前权重与增产剂等级实时计算）
    const pro_recommendations = useMemo(
        () => global_state.proliferate_recommendations(),
        [global_state]
    );

    // 用于存储历史值的数组，最多保留两个版本
    const [historyValues, setHistoryValues] = useState([]);

    // 汇总建筑数与耗电：遍历求解结果 + 自然产线。燃料棒迭代时复用同一份逻辑，保证口径一致
    function collect_energy(rd) {
        building_list = {};
        energy_cost = 0;
        miner_energy_cost = 0;
        for (let i in rd) {
            if (!(rd[i] > 1e-6) || !item_data[i]) continue;
            const recipe_id = item_data[i][scheme_data.item_recipe_choices[i]];
            if (settings.hide_mines &&
                ((i in mineralize_list) || Object.keys(game_data.recipe_data[recipe_id]["原料"]).length < 1)) {
                continue;
            }
            get_factory_number(rd[i], i);
        }
        for (let NPId in natural_production_line) {
            let recipe = game_data.recipe_data[item_data[natural_production_line[NPId]["目标物品"]][natural_production_line[NPId]["配方id"]]];
            let factory_info = game_data.factory_data[recipe["设施"]][natural_production_line[NPId]["建筑"]];
            const factory_name = factory_info["名称"];
            if (factory_name in building_list) {
                building_list[factory_name] = Number(building_list[factory_name]) + Math.ceil(natural_production_line[NPId]["建筑数量"]);
            } else {
                building_list[factory_name] = Math.ceil(natural_production_line[NPId]["建筑数量"]);
            }
            if (factory_name !== "轨道采集器") {
                let e_cost = natural_production_line[NPId]["建筑数量"] * factory_info["耗能"];
                if (natural_production_line[NPId]["增产点数"] != 0 && natural_production_line[NPId]["增产模式"] != 0) {
                    e_cost *= game_data.proliferator_effect[natural_production_line[NPId]["增产点数"]]["耗电倍率"];
                }
                if (factory_name === "采矿机" || factory_name === "大型采矿机"
                    || factory_name === "抽水机" || factory_name === "聚束液体汲取设施" || factory_name === "原油萃取站") {
                    miner_energy_cost += e_cost;
                } else {
                    energy_cost += e_cost;
                }
            }
        }
        return {building_list, energy_cost, miner_energy_cost};
    }

    ({building_list, energy_cost, miner_energy_cost} = collect_energy(result_dict));

    function get_factory_number(amount, item, accumulate = true) {
        const recipe_id = item_data[item][scheme_data.item_recipe_choices[item]];
        const scheme_recipe = scheme_data.scheme_for_recipe[recipe_id];
        const factories_type = game_data.recipe_data[recipe_id]["设施"];
        const factory_info = game_data.factory_data[factories_type][scheme_recipe["建筑"]];
        const factory_name = factory_info["名称"];
        const factory_per_yield = 1 / item_graph[item]["产出倍率"] / factory_info["倍率"];
        const offset = 0.49994 * 0.1 ** fixed_num;//未显示的部分进一法取整
        const build_number = amount / time_tick * factory_per_yield + offset;
        if (!accumulate) return build_number;
        if (Math.ceil(build_number - 0.5 * 0.1 ** fixed_num) !== 0) {
            if (factory_name in building_list) {
                building_list[factory_name] = Number(building_list[factory_name]) + Math.ceil(build_number - 0.5 * 0.1 ** fixed_num);
            } else {
                building_list[factory_name] = Math.ceil(build_number - 0.5 * 0.1 ** fixed_num);
            }
        }
        if (factory_name !== "轨道采集器") {
            let e_cost = (build_number - offset) * factory_info["耗能"];
            if (factory_name === "大型采矿机") {
                e_cost = settings.mining_efficiency_large / 100.0 * settings.mining_efficiency_large / 100.0 * (2.94 - 0.168) + 0.168;
            } else if (factory_name.endsWith("分馏塔")) {
                if (game_data.mods.GenesisBookEnable) {
                    if (settings.fractionating_speed > 60) {
                        e_cost *= (settings.fractionating_speed * 0.036 - 0.72) / 1.44;
                    }
                } else {
                    if (settings.fractionating_speed > 30) {
                        e_cost *= (settings.fractionating_speed * 0.036 - 0.36) / 0.72;
                    }
                }
            }
            if (scheme_recipe["增产模式"] != 0 && scheme_recipe["增产点数"] != 0) {
                e_cost *= game_data.proliferator_effect[scheme_recipe["增产点数"]]["耗电倍率"];
            }
            if (factory_name === "采矿机" || factory_name === "大型采矿机"
                || factory_name === "抽水机" || factory_name === "聚束液体汲取设施" || factory_name === "原油萃取站") {
                miner_energy_cost += e_cost;
            } else {
                energy_cost += e_cost;
            }
        }
        return build_number;
    }

    function get_gross_output(amount, item) {
        var offset = 0;
        offset = 0.49994 * 0.1 ** fixed_num;//未显示的部分进一法取整
        if (item_graph[item]["自消耗"]) {
            return Number(amount * (1 + item_graph[item]["自消耗"])) + offset;
        }
        return Number(amount) + offset;
    }

    // Dict<item, Dict<from, quantity>>
    let side_products = {};
    Object.entries(result_dict).forEach(([item, item_count]) => {
        Object.entries(item_graph[item]["副产物"]).forEach(([side_product, amount]) => {
            side_products[side_product] = side_products[side_product] || {};
            side_products[side_product][item] = item_count * amount;
        });
    })

    function mineralize(item) {
        let new_mineralize_list = structuredClone(mineralize_list);
        new_mineralize_list[item] = structuredClone(item_graph[item]);
        // editing item_graph!
        item_graph[item]["原料"] = {};

        console.log("mineralize_list", new_mineralize_list);
        set_settings({"mineralize_list": new_mineralize_list});
    }

    function unmineralize(item) {
        let new_mineralize_list = structuredClone(mineralize_list);
        // editing item_graph!
        item_graph[item] = structuredClone(mineralize_list[item]);
        delete new_mineralize_list[item];
        set_settings({"mineralize_list": new_mineralize_list});
    }

    function clear_mineralize_list() {
        for (let item in mineralize_list) {
            // editing item_graph!
            item_graph[item] = structuredClone(mineralize_list[item]);
        }
        set_settings({"mineralize_list": {}});
    }

    let mineralize_doms = Object.keys(mineralize_list).map(item => (
        <a key={item} className="m-1 cursor-pointer" onClick={() => unmineralize(item)}><ItemIcon item={item} size={mob_icon}/></a>
    ));

    let result_table_rows = [];
    for (let i in result_dict) {
        side_products[i] = side_products[i] || {};
        let total = result_dict[i] + Object.values(side_products[i]).reduce((a, b) => a + b, 0);
        if (total < 1e-6) continue;
        let recipe_id = item_data[i][scheme_data.item_recipe_choices[i]];
        if (settings.hide_mines && ((i in mineralize_list) || Object.keys(game_data.recipe_data[recipe_id]["原料"]).length < 1)) {
            continue;
        }
        let factory_number = get_factory_number(result_dict[i], i, false);
        let from_side_products = Object.entries(side_products[i]).map(([from, amount]) =>
            <div key={from} className="text-nowrap">+{amount.toFixed(fixed_num)} (<ItemIcon item={from} size={is_mobile ? 18 : 26}/>)
            </div>
        );
        let factory_info = game_data.factory_data[game_data.recipe_data[recipe_id]["设施"]][scheme_data.scheme_for_recipe[recipe_id]["建筑"]];
        let factory_name = factory_info["名称"];
        let is_mineralized = i in mineralize_list;
        let row_class = is_mineralized ? "table-secondary" : "";

        const change_recipe = (value) => {
            set_scheme_data(old_scheme_data => {
                let scheme_data = structuredClone(old_scheme_data);
                scheme_data.item_recipe_choices[i] = value;
                return scheme_data;
            })
        };

        const change_pro_num = (value) => {
            set_scheme_data(old_scheme_data => {
                let scheme_data = structuredClone(old_scheme_data);
                scheme_data.scheme_for_recipe[recipe_id]["增产点数"] = value;
                return scheme_data;
            })
        };

        const change_pro_mode = (value) => {
            set_scheme_data(old_scheme_data => {
                let scheme_data = structuredClone(old_scheme_data);
                scheme_data.scheme_for_recipe[recipe_id]["增产模式"] = value;
                return scheme_data;
            })
        };

        const change_factory = (value) => {
            set_scheme_data(old_scheme_data => {
                let scheme_data = structuredClone(old_scheme_data);
                scheme_data.scheme_for_recipe[recipe_id]["建筑"] = value;
                return scheme_data;
            })
        };

        const RatioAdjustInput = ({value}) => {
            let disp_value = value.toFixed(fixed_num);
            let base_value = +disp_value;

            function set_needs_in_row() {
                return function (e_or_value) {
                    // Either an event [e] or a raw [value] is supported
                    if (base_value != 0) {
                        let new_value = e_or_value.target ? e_or_value.target.value : e_or_value;
                        let new_needs_list = {};
                        for (let i in needs_list) {
                            new_needs_list[i] = needs_list[i] * new_value / base_value;
                        }
                        set_needs_list(new_needs_list);
                    }
                }
            }

            return <span data-tooltip="等比例调整需求" className="fast-tooltip">
                <AutoSizedInput
                    delayed={true}
                    value={disp_value}
                    onChange={set_needs_in_row()}/>
            </span>;
        };

        result_table_rows.push(<tr className={row_class} key={i}>
            {/* 操作 */}
            <td>
                {is_mineralized ?
                    <button className="btn btn-sm btn-outline-primary ssmall text-nowrap mineralize-btn"
                            onClick={() => unmineralize(i)}>恢复</button> :
                    <button className="btn btn-sm btn-outline-primary ssmall text-nowrap mineralize-btn"
                            onClick={() => mineralize(i)}>
                        <div>视为</div>
                        <div>原矿</div>
                    </button>
                }
            </td>
            {/* 目标物品 */}
            <td>
                <div className="d-flex align-items-center text-nowrap">
                    <ItemIcon item={i} tooltip={is_compact} size={mob_icon}/>
                    <small className="ms-1 item-name-text">{i}</small>
                    {i === settings.power_fuel &&
                        <span className="fuel-row-tag" title="电力燃料：需求量按总电力折算，随用电自动变化">电力</span>}
                </div>
            </td>
            {/* 分钟毛产出 */}
            <td className="text-center">
                {i === settings.power_fuel
                    ? <span data-tooltip="按总电力折算，不可直接编辑" className="fast-tooltip">
                        {/* 与右侧燃料块同口径：不加进位偏移，小数位至少 3 位，避免两处数值看起来不一致 */}
                        {result_dict[i].toFixed(Math.max(fixed_num, 3))}
                    </span>
                    : <RatioAdjustInput value={get_gross_output(result_dict[i], i)}/>}
                {from_side_products}
            </td>
            {/* 所需工厂*数目 */}
            <td className="text-nowrap">
                {is_mineralized ||
                    <>
                        <div className="d-inline-flex align-items-center gap-1">
                            <ItemIcon item={factory_name} size={is_mobile ? 18 : 30}/>
                            {i === settings.power_fuel
                                ? <span data-tooltip="随燃料需求自动变化，不可直接编辑" className="fast-tooltip">
                                    {factory_number.toFixed(fixed_num)}
                                </span>
                                : <RatioAdjustInput value={factory_number}/>}
                        </div>
                    </>
                }
            </td>
            {/* 所选配方 */}
            <td><RecipeSelect item={i} onChange={change_recipe}
                              choice={scheme_data.item_recipe_choices[i]}
                              compact={compact_mode}/></td>
            {/* 所选增产模式 */}
            <td><ProModeSelect recipe_id={recipe_id} onChange={change_pro_mode}
                               recommend={pro_recommendations[i]}
                               choice={scheme_data.scheme_for_recipe[recipe_id]["增产模式"]}/></td>
            {/* 所选增产剂 */}
            <td><ProNumSelect onChange={change_pro_num}
                              choice={scheme_data.scheme_for_recipe[recipe_id]["增产点数"]}
                              icon_size={mob_btn_icon}/></td>
            {/* 所选工厂种类 */}
            <td><FactorySelect recipe_id={recipe_id} onChange={change_factory}
                               choice={scheme_data.scheme_for_recipe[recipe_id]["建筑"]}
                               icon_size={mob_btn_icon}/></td>
            {/* 物流上限：当前传送带一条最多能带多少台该工厂 */}
            <td className="text-center">
                {is_mineralized ? <span className="text-muted">—</span> :
                    <LogisticsCapacity recipe={game_data.recipe_data[recipe_id]}
                                       factory_info={factory_info}
                                       scheme_recipe={scheme_data.scheme_for_recipe[recipe_id]}
                                       game_data={game_data} settings={settings}
                                       need_count={Math.ceil(factory_number)}/>}
            </td>
        </tr>);
    }

    let building_rows = Object.entries(building_list).map(([building, count]) => (
        <tr key={building}>
            <td className="d-flex align-items-center text-nowrap">
                <span className="ms-auto me-1 compact-hide-text">{building}</span>
                <ItemIcon item={building} tooltip={false} size={mob_icon}/>
            </td>
            <td className="ps-2 text-nowrap">
              {'x '}
              <ValueWithDifference currentValue={count} previousValue={historyValues?.[1]?.buildingCounts?.[building]}/>
            </td>
        </tr>));

    function IncreaseCostWhenSurplus(item) {
        set_scheme_data(old_scheme_data => {
            let scheme_data = structuredClone(old_scheme_data);
            scheme_data.cost_weight["物品额外成本"][item]["溢出时处理成本"] += 5000;
            return scheme_data;
        })
    }

    let surplus_doms = Object.entries(lp_surplus_list).map(([item, quant]) =>
        (<div key={item} className="text-nowrap d-flex align-items-center">
            <ItemIcon item={item}/>
            <span className="ms-1">x{quant.toFixed(fixed_num)}</span>
            <button className="ms-2 btn btn-outline-primary ssmall text-nowrap mineralize-btn"
                    onClick={() => IncreaseCostWhenSurplus(item)}>
                <div>避免</div>
                <div>溢出</div>
            </button>
        </div>));

    const isRawMaterial = (item) => {
        // 判断物品是否为原矿：1. 在原矿化列表中，或 2. 配方没有输入需求且输出产物只有一种
        if (item in mineralize_list) return true;
        try {
            const recipe_id = item_data[item][scheme_data.item_recipe_choices[item]];
            const recipe = game_data.recipe_data[recipe_id];
            // 检查配方是否没有输入需求且输出产物只有一种
            const hasNoInputs = Object.keys(recipe["原料"]).length === 0;
            const hasSingleOutput = Object.keys(recipe["产物"]).length === 1;
            return hasNoInputs && hasSingleOutput;
        } catch {
            return false;
        }
    };

    // 计算数值变化的差值
    // 更新历史值
    useEffect(() => {
        // 构建新的值对象
        const currentValues = {
            energyCost: energy_cost,
            totalEnergyCost: energy_cost + miner_energy_cost,
            buildingCounts: { ...building_list },
            rawMaterials: {}
        };

        Object.entries(result_dict).forEach(([item, amount]) => {
            if (isRawMaterial(item)) {
                currentValues.rawMaterials[item] = amount;
            }
        });

        // 如果historyValues为空或者第一个元素与当前值不同，则更新
        if (historyValues.length === 0 || !isEqual(historyValues[0], currentValues)) {
            // 将当前值添加到数组开头，最多保留两个版本
            const newHistory = [currentValues, ...historyValues].slice(0, 2);
            setHistoryValues(newHistory);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [result_dict, energy_cost, miner_energy_cost, building_list]);

    return <div className="result-container">
        {/* 左侧：结果表格独立滚动区域 */}
        <div className="result-table-scroll">
        <table className="table table-sm align-middle w-auto result-table">
            <thead>
            <tr className="text-center text-nowrap">
                <th width={60}>操作</th>
                <th width={140}>物品</th>
                <th width={130}>产能</th>
                <th width={110}>工厂</th>
                <th width={300}>配方选取</th>
                <th width={180}>增产模式</th>
                <th width={160}>增产剂</th>
                <th width={170}>工厂类型</th>
                <th width={205} title="按当前传送带 / 分拣器等级，一条带最多能串联多少台该产线的工厂；进料与出料的分拣器分别计算">物流上限</th>
            </tr>
            </thead>
            <tbody className="table-group-divider">
            <NplRows/>
            {result_table_rows}
            </tbody>
        </table>
        </div>
        {/* 右侧：总结面板独立滚动区域 */}
        <div className="result-summary-scroll">
        {compact_mode !== "narrow" && compact_mode !== "mobile" &&
        <div className="d-flex flex-column gap-2 summary-panel-content">

            {/* 第一列：原矿化列表 + 多余产物（mobile 时还包含预估电力） */}
            <div className="d-flex flex-column gap-2 summary-col-1">
                {mineralize_doms.length > 0 &&
                    <fieldset className="w-fit">
                        <legend><small>原矿化列表</small></legend>
                        <div className="d-flex flex-wrap align-items-center">
                            {mineralize_doms}
                            <button className="ms-2 btn btn-sm btn-outline-danger text-nowrap"
                                    onClick={clear_mineralize_list}>清空
                            </button>
                        </div>
                    </fieldset>
                }

                {surplus_doms.length > 0 &&
                    <fieldset className="w-fit">
                        <legend><small>多余产物</small></legend>
                        {surplus_doms}
                    </fieldset>}

                {/* 预估电力：仅 mobile 布局时显示在第一列 */}
                {is_mobile && building_rows.length > 0 &&
                    <span className="d-inline-flex gap-1 text-nowrap energy-cost-display">
                        <span className="me-1">预估电力<span className="energy-cost-unit-inline"> (MW)</span></span>
                        <span className="fast-tooltip" data-tooltip="不包含采集设备">
                            <ValueWithDifference
                                currentValue={energy_cost}
                                previousValue={historyValues?.[1]?.energyCost}
                                key="energy-cost"
                            />
                        </span><span className="energy-cost-separator">/</span>
                        <span className="fast-tooltip" data-tooltip="包含采集设备">
                            <ValueWithDifference
                                currentValue={energy_cost + miner_energy_cost}
                                previousValue={historyValues?.[1]?.totalEnergyCost}
                                key="total-energy-cost"
                            />
                        </span>
                        <span className="energy-cost-unit-trailing">MW</span>
                    </span>}

                {/* 燃料棒消耗：仅 mobile 布局时跟随预估电力显示 */}
                {is_mobile && energy_cost + miner_energy_cost > 0 &&
                    <FuelRodCost totalEnergyCost={energy_cost + miner_energy_cost}
                                 previousTotalEnergyCost={historyValues?.[1]?.totalEnergyCost}
                                 timeTick={time_tick} iconSize={mob_icon}/>}
            </div>

            {/* 原矿输入总需求 */}
            {(() => {
                const rawMaterials = Object.entries(result_dict).filter(([item]) => isRawMaterial(item));
                return rawMaterials.length > 0 && (
                    <fieldset className="w-fit">
                        <legend><small>原矿输入总需求</small></legend>
                        <table>
                            <tbody>
                                {rawMaterials.map(([item, amount]) => (
                                    <tr key={item}>
                                        <td className="d-flex align-items-center text-nowrap">
                                            <span className="ms-auto me-1 compact-hide-text">{item}</span>
                                            <ItemIcon item={item} tooltip={false} size={mob_icon}/>
                                        </td>
                                        <td className="ps-2 text-nowrap">
                                            {'x '}
                                            <ValueWithDifference
                                                currentValue={amount}
                                                previousValue={historyValues?.[1]?.rawMaterials?.[item]}
                                                key={`raw-material-${item}`}
                                            />/{time_tick === 60 ? 'min' : 'sec'}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </fieldset>
                );
            })()}

            {/* 建筑统计 */}
            {building_rows.length > 0 &&
                <fieldset className="w-fit">
                    <legend><small>建筑统计</small></legend>
                    <table>
                        <tbody>{building_rows}</tbody>
                    </table>
                </fieldset>}

            {/* 预估电力：非 mobile 布局时显示在最下方 */}
            {!is_mobile && building_rows.length > 0 &&
                <span className="d-inline-flex gap-1 text-nowrap energy-cost-display">
                    <span className="me-1">预估电力<span className="energy-cost-unit-inline"> (MW)</span></span>
                    <span className="fast-tooltip" data-tooltip="不包含采集设备">
                        <ValueWithDifference
                            currentValue={energy_cost}
                            previousValue={historyValues?.[1]?.energyCost}
                            key="energy-cost"
                        />
                    </span><span className="energy-cost-separator">/</span>
                    <span className="fast-tooltip" data-tooltip="包含采集设备">
                        <ValueWithDifference
                            currentValue={energy_cost + miner_energy_cost}
                            previousValue={historyValues?.[1]?.totalEnergyCost}
                            key="total-energy-cost"
                        />
                    </span>
                    <span className="energy-cost-unit-trailing">MW</span>
                </span>}

            {/* 燃料棒消耗 */}
            {energy_cost + miner_energy_cost > 0 &&
                <FuelRodCost totalEnergyCost={energy_cost + miner_energy_cost}
                             previousTotalEnergyCost={historyValues?.[1]?.totalEnergyCost}
                             timeTick={time_tick} iconSize={mob_icon}/>}
        </div>}
        </div>

        {/* Modal A: 原矿化列表 + 多余产物 */}
        {createPortal(
            <div ref={ore_modal_ref} className="modal" tabIndex="-1">
                <div className="modal-dialog mw-fit">
                    <div className="modal-content bg-body flex-column" style={{"--bs-bg-opacity": 0.85}}>
                        <div className="modal-header border-secondary">
                            <h6 className="modal-title">原矿 &amp; 多余产物</h6>
                            <button type="button" className="btn-close" data-bs-dismiss="modal"/>
                        </div>
                        <div className="modal-body summary-modal-body">
                            {mineralize_doms.length > 0 &&
                                <fieldset className="w-fit">
                                    <legend><small>原矿化列表</small></legend>
                                    <div className="d-flex flex-wrap align-items-center">
                                        {mineralize_doms}
                                        <button className="ms-2 btn btn-sm btn-outline-danger text-nowrap"
                                                onClick={clear_mineralize_list}>清空
                                        </button>
                                    </div>
                                </fieldset>
                            }
                            {surplus_doms.length > 0 &&
                                <fieldset className="w-fit">
                                    <legend><small>多余产物</small></legend>
                                    {surplus_doms}
                                </fieldset>}
                        </div>
                    </div>
                </div>
            </div>
            , document.body)}

        {/* Modal B: 原矿输入总需求 + 建筑统计 + 预估电力 */}
        {createPortal(
            <div ref={building_modal_ref} className="modal" tabIndex="-1">
                <div className="modal-dialog mw-fit">
                    <div className="modal-content bg-body flex-column" style={{"--bs-bg-opacity": 0.85}}>
                        <div className="modal-header border-secondary">
                            <h6 className="modal-title">建筑 &amp; 需求</h6>
                            <button type="button" className="btn-close" data-bs-dismiss="modal"/>
                        </div>
                        <div className="modal-body summary-modal-body">
                            {/* 原矿输入总需求 */}
                            {(() => {
                                const rawMaterials = Object.entries(result_dict).filter(([item]) => isRawMaterial(item));
                                return rawMaterials.length > 0 && (
                                    <fieldset className="w-fit">
                                        <legend><small>原矿输入总需求</small></legend>
                                        <table>
                                            <tbody>
                                                {rawMaterials.map(([item, amount]) => (
                                                    <tr key={item}>
                                                        <td className="d-flex align-items-center text-nowrap">
                                                            <span className="ms-auto me-1 compact-hide-text">{item}</span>
                                                            <ItemIcon item={item} tooltip={false} size={mob_icon}/>
                                                        </td>
                                                        <td className="ps-2 text-nowrap">
                                                            {'x '}
                                                            <ValueWithDifference
                                                                currentValue={amount}
                                                                previousValue={historyValues?.[1]?.rawMaterials?.[item]}
                                                                key={`raw-material-${item}`}
                                                            />/{time_tick === 60 ? 'min' : 'sec'}
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </fieldset>
                                );
                            })()}
                            {/* 建筑统计 */}
                            {building_rows.length > 0 &&
                                <fieldset className="w-fit">
                                    <legend><small>建筑统计</small></legend>
                                    <table>
                                        <tbody>{building_rows}</tbody>
                                    </table>
                                </fieldset>}
                            {/* 燃料棒消耗 */}
                            {energy_cost + miner_energy_cost > 0 &&
                                <FuelRodCost totalEnergyCost={energy_cost + miner_energy_cost}
                                             previousTotalEnergyCost={historyValues?.[1]?.totalEnergyCost}
                                             timeTick={time_tick} iconSize={mob_icon}/>}
                        </div>
                        {/* 预估电力 — 固定在底部 */}
                        {building_rows.length > 0 &&
                            <div className="modal-footer border-secondary justify-content-start">
                                <span className="d-inline-flex gap-1 text-nowrap energy-cost-display">
                                    <span className="me-1">预估电力<span className="energy-cost-unit-inline"> (MW)</span></span>
                                    <span className="fast-tooltip" data-tooltip="不包含采集设备">
                                        <ValueWithDifference
                                            currentValue={energy_cost}
                                            previousValue={historyValues?.[1]?.energyCost}
                                            key="energy-cost"
                                        />
                                    </span><span className="energy-cost-separator">/</span>
                                    <span className="fast-tooltip" data-tooltip="包含采集设备">
                                        <ValueWithDifference
                                            currentValue={energy_cost + miner_energy_cost}
                                            previousValue={historyValues?.[1]?.totalEnergyCost}
                                            key="total-energy-cost"
                                        />
                                    </span>
                                    <span className="energy-cost-unit-trailing">MW</span>
                                </span>
                            </div>}
                    </div>
                </div>
            </div>
            , document.body)}
    </div>;
}
