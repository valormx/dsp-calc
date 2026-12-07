import {createContext, useEffect, useMemo, useState} from 'react';
import {GameInfo, GlobalState} from './global_state';
import {init_scheme_data} from './scheme_data';
import {default_game_data} from "./GameData.jsx";
import {DEFAULT_BELT_LEVEL, DEFAULT_SORTER_LEVEL} from "./logistics_data.js";
import {useSetState} from "ahooks";

/** set_game_name_and_data(game_name, game_data) */
export const GameInfoSetterContext = createContext(null);
export const SchemeDataSetterContext = createContext(null);
/** set_settings({prop: value}) */
export const SettingsSetterContext = createContext(null);
export const GlobalStateContext = createContext(null);
export const SettingsContext = createContext(null);
export const GameInfoContext = createContext(null);

const DEFAULT_SETTINGS = {
    mining_speed_oil: 3.0,
    mining_speed_hydrogen: 1.0,
    mining_speed_deuterium: 0.05,
    mining_speed_gas_hydrate: 0.8,
    mining_speed_helium: 0.02,
    mining_speed_ammonia: 0.3,
    mining_speed_nitrogen: 1.2,
    mining_speed_oxygen: 0.6,
    mining_speed_carbon_dioxide: 0.4,
    mining_speed_sulfur_dioxide: 0.6,

    hide_mines: false,
    covered_veins_small: 8,
    covered_veins_large: 16,
    mining_efficiency_large: 3.0,
    mining_speed_multiple: 1.0,
    enemy_drop_multiple: 1.0,
    icarus_manufacturing_speed: 1.0,
    fractionating_speed: 30,

    is_time_unit_minute: true,
    fixed_num: 2,
    // 全局物流等级（自动保存在 auto_settings，不随生产策略切换）
    // 分拣器分进料 / 出料两项：同一产线两侧速率不同，允许配不同等级
    belt_level: DEFAULT_BELT_LEVEL,
    sorter_level_in: DEFAULT_SORTER_LEVEL,
    sorter_level_out: DEFAULT_SORTER_LEVEL,
    stack_research_lab: 15,
    proliferate_itself: true,
    acc_rate: 1.0,
    inc_rate: 1.0,
    blue_buff: false,

    // 「视为原矿」：物品名 → item_graph 快照，按对象使用（不是数组）
    mineralize_list: {},
    natural_production_line: [],
    // 电力燃料：null=不计入生产计划，否则为燃料棒物品名（见 fuel_rods.js）
    power_fuel: null
};
export const DefaultSettingsContext = createContext(DEFAULT_SETTINGS);

// "full" >= 1400px | "compact" 1024-1399px | "narrow" 768-1023px | "mobile" < 768px
function get_compact_mode(width) {
    if (width >= 1400) return "full";
    if (width >= 1024) return "compact";
    if (width >= 768) return "narrow";
    return "mobile";
}

export const CompactModeContext = createContext("full");

function safe_parse_json(str) {
    try {
        return JSON.parse(str);
    } catch {
        return null;
    }
}

export function ContextProvider({children}) {
    const [game_info, set_game_info] = useState(new GameInfo(default_game_data));
    const [scheme_data, set_scheme_data] = useState(() => {
        const game_name = default_game_data.game_name;
        const all = safe_parse_json(localStorage.getItem("auto_scheme")) || {};
        const saved = all[game_name];
        if (saved && saved.scheme_for_recipe &&
            saved.scheme_for_recipe.length === default_game_data.recipe_data.length) {
            return saved;
        }
        return init_scheme_data(default_game_data);
    });
    const [settings, set_settings] = useSetState(() => {
        const saved = safe_parse_json(localStorage.getItem("auto_settings"));
        const merged = saved ? {...DEFAULT_SETTINGS, ...saved} : {...DEFAULT_SETTINGS};
        // 旧版本的单个 sorter_level 已拆成进料 / 出料两项，迁移为两侧初始值
        if (saved && saved.sorter_level !== undefined) {
            if (saved.sorter_level_in === undefined) merged.sorter_level_in = saved.sorter_level;
            if (saved.sorter_level_out === undefined) merged.sorter_level_out = saved.sorter_level;
        }
        delete merged.sorter_level;
        // 「每线台数」设置已移除，旧存档里的残留字段一并清掉
        delete merged.line_factory_limit;
        delete merged.line_limit_migrated;
        // 「视为原矿」已统一为对象格式（物品名 → item_graph 快照），
        // 数组形态承载不了快照，旧存档直接重置
        if (Array.isArray(merged.mineralize_list)) merged.mineralize_list = {};
        // 清理 delete arr[i] 导致的 null 空洞
        if (Array.isArray(merged.natural_production_line)) {
            merged.natural_production_line = merged.natural_production_line.filter(e => e != null);
        }
        return merged;
    });
    const [compact_mode, set_compact_mode] = useState(() => get_compact_mode(window.innerWidth));

    useEffect(() => {
        const mql_full = window.matchMedia("(min-width: 1400px)");
        const mql_compact = window.matchMedia("(min-width: 1024px)");
        const mql_narrow = window.matchMedia("(min-width: 768px)");

        function on_resize() {
            set_compact_mode(get_compact_mode(window.innerWidth));
        }

        mql_full.addEventListener("change", on_resize);
        mql_compact.addEventListener("change", on_resize);
        mql_narrow.addEventListener("change", on_resize);
        return () => {
            mql_full.removeEventListener("change", on_resize);
            mql_compact.removeEventListener("change", on_resize);
            mql_narrow.removeEventListener("change", on_resize);
        };
    }, []);

    // Auto-save scheme_data
    const game_name = game_info.game_data.game_name;
    useEffect(() => {
        let all = safe_parse_json(localStorage.getItem("auto_scheme")) || {};
        all[game_name] = scheme_data;
        localStorage.setItem("auto_scheme", JSON.stringify(all));
    }, [scheme_data, game_name]);

    // Auto-save settings
    useEffect(() => {
        localStorage.setItem("auto_settings", JSON.stringify(settings));
    }, [settings]);

    // 只在数据真正变化时重建求解器；否则每次渲染都新建，会使下游 useMemo 全部失效
    // （选燃料 / 切增产模式时每次渲染要跑 4 次线性规划）
    const global_state = useMemo(
        () => new GlobalState(game_info, scheme_data, settings),
        [game_info, scheme_data, settings]
    );

    function set_game_data(game_data) {
        set_game_info(new GameInfo(game_data));
    }

    return <CompactModeContext.Provider value={compact_mode}>
        <GameInfoContext.Provider value={game_info}>
            <GlobalStateContext.Provider value={global_state}>
                <GameInfoSetterContext.Provider value={set_game_data}>
                    <SchemeDataSetterContext.Provider value={set_scheme_data}>
                        <SettingsSetterContext.Provider value={set_settings}>
                            <SettingsContext.Provider value={settings}>
                                {children}
                            </SettingsContext.Provider>
                        </SettingsSetterContext.Provider>
                    </SchemeDataSetterContext.Provider>
                </GameInfoSetterContext.Provider>
            </GlobalStateContext.Provider>
        </GameInfoContext.Provider>
    </CompactModeContext.Provider>
}
