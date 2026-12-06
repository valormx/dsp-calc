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
 * 注明每种原料一条进料带、出料单独一条带时，产线最多能串联多少台当前工厂。
 * 每条流每台固定 1 个分拣器，分拣器不足时提示升级档位而不是增加分拣器数量。
 * 也供 natural_production_line.jsx 的「现有产线」行复用。
 */
export function LogisticsCapacity({recipe, factory_info, scheme_recipe, game_data, settings}) {
    const belt = get_belt_level(settings.belt_level);
    const sorter = get_sorter_level(settings.sorter_level);
    const cap = compute_line_capacity(recipe, factory_info, scheme_recipe, game_data, settings, belt, sorter);
    if (!cap) return <span className="text-muted">—</span>;

    const limit_text = cap.belt_limit > 9999 ? '≥9999' : `≤ ${cap.belt_limit}`;
    const sorter_label = `${cap.sorter_auto ? '自动 → ' : ''}${cap.sorter.name}`;
    const tooltip = [
        `传送带：${belt.name} ${cap.belt_speed} 个/s（每种原料各一条进料带，出料单独一条带）`,
        `瓶颈：${cap.bottleneck_item} ${cap.bottleneck_kind}带 ${cap.max_rate.toFixed(3)} 个/s`,
        `一条带最多串联 ${cap.belt_limit} 台 ${cap.factory_name}`,
        `共需 ${cap.input_belt_count} 条进料带 + ${cap.output_belt_count} 条出料带`,
        `分拣器：${sorter_label} ${cap.sorter_speed} 个/s（1 格距离，每条流每台固定 1 个）`,
        cap.sorter_ok
            ? (cap.sorter_auto ? '已按本行设备速率自动匹配，并留一档余量' : '当前分拣器可让设备满速')
            : `分拣器等级不足，设备无法满速；至少需 ${cap.required_sorter.name}，推荐 ${cap.suggested_sorter.name}`,
        '口径：各条流分别计算并取最小上限；混带、多带并联、2~3 格分拣器降速未计入。',
    ].join('\n');

    return <div className="text-nowrap" title={tooltip} style={{lineHeight: 1.3}}>
        <div>
            <strong className={cap.belt_limit === 0 ? 'text-danger' : ''}>{limit_text} 台</strong>
            <small className="ms-1">{cap.factory_name}</small>
        </div>
        <small className="text-muted d-block logistics-detail">
            {cap.bottleneck_item} {cap.bottleneck_kind}带 {cap.max_rate.toFixed(2)}/s · {belt.name} {cap.belt_speed}/s
        </small>
        <small className="text-muted d-block logistics-detail">
            进料带 {cap.input_belt_count} 条 · 出料带 {cap.output_belt_count} 条
        </small>
        <small className={`d-block logistics-detail ${cap.sorter_ok ? 'text-muted' : 'text-warning'}`}>
            {cap.sorter_ok
                ? `${sorter_label} ${cap.sorter_speed}/s ✓`
                : `⚠ 至少需 ${cap.required_sorter.name}，推荐 ${cap.suggested_sorter.name}`}
        </small>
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
                                       game_data={game_data} settings={settings}/>}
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
                <th width={190} title="按当前传送带 / 分拣器等级，一条带最多能串联多少台该产线的工厂">物流上限</th>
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
