// 电力燃料（燃料棒）：热值单位为 MJ/根，数值来自戴森球计划 BWIKI「燃料」条目
// 核能 = 氘核燃料棒（微型聚变发电站），黑棒 = 反物质燃料棒（人造恒星），黄棒 = 奇异湮灭燃料棒（人造恒星）
export const FUEL_RODS = [
    {item: "氘核燃料棒", label: "核能", energy: 600, power_plant: "微型聚变发电站"},
    {item: "反物质燃料棒", label: "黑棒", energy: 7200, power_plant: "人造恒星"},
    {item: "奇异湮灭燃料棒", label: "黄棒", energy: 72000, power_plant: "人造恒星"},
];

/** 按物品名查找燃料棒，找不到返回 null */
export function find_fuel_rod(item) {
    if (!item) return null;
    return FUEL_RODS.find(rod => rod.item === item) || null;
}
