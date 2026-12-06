// 按成本模型判断某条配方应该用加速还是增产，纯函数，便于单独测试

/**
 * 计算一条配方在“加速”与“增产”两种模式下的单位产出成本，给出建议
 * @param {object} params
 * @param {object} params.recipe  game_data.recipe_data[recipe_id]
 * @param {string} params.item    当前作为目标产物的物品名
 * @param {object} params.building game_data.factory_data[设施][建筑]
 * @param {number} [params.layers] 研究站叠层数，其余建筑为 1
 * @param {object} params.cost_weight scheme_data.cost_weight
 * @param {object} params.effect   proliferator_effect[增产点数]
 * @param {number} params.pro_num  增产点数，0 表示未喷涂
 * @param {Object<string, number>} params.material_costs 物品名 → 上游累计成本
 * @returns {null|{mode: number, K: number, S: number, ratio: number|null,
 *                threshold: number, cost_speedup: number, cost_extra: number}}
 *          mode: 1=加速 2=增产；无法比较（不支持该模式或未喷涂）时返回 null
 */
export function advise_proliferator_mode({
    recipe, item, building, layers = 1, cost_weight, effect, pro_num = 0, material_costs = {},
}) {
    const mode_flags = recipe["增产"] || 0;
    const output = recipe["产物"][item];
    // 未喷涂增产剂时模式不生效；配方需同时支持加速(bit0)与增产(bit1)才有可选项
    if (!output || !pro_num) return null;
    if (!(mode_flags & 1) || !(mode_flags & 2)) return null;
    // bit3 为增产分馏专有配方，只能选增产分馏
    if (mode_flags & 8) return null;

    const seconds = recipe["时间"] || 1;
    const building_multiplier = building["倍率"] || 1;
    // 单位产出（1 个/秒）需要的建筑数
    const buildings_per_unit = 1 / (output / seconds) / building_multiplier;

    const building_cost = (cost_weight["建筑成本"] && cost_weight["建筑成本"][building["名称"]]) || 0;
    const per_building_cost = cost_weight["占地"] * building["占地"] / layers
        + cost_weight["电力"] * building["耗能"] * effect["耗电倍率"]
        + building_cost;

    const K = buildings_per_unit * per_building_cost;
    let S = 0;
    for (const material in recipe["原料"]) {
        S += (recipe["原料"][material] / output) * (material_costs[material] || 0);
    }

    const speedup = effect["加速效果"];
    const extra = effect["增产效果"];
    if (speedup <= 0 || extra <= 0) return null;

    const cost_speedup = K / speedup + S;
    const cost_extra = (K + S) / extra;
    // 加速更优的上限：S/K < (1 - 增产效果/加速效果) / (增产效果 - 1)
    const threshold = extra > 1 ? (1 - extra / speedup) / (extra - 1) : 0;

    return {
        mode: cost_speedup <= cost_extra ? 1 : 2,
        K,
        S,
        ratio: K > 0 ? S / K : null,
        threshold,
        cost_speedup,
        cost_extra,
    };
}
