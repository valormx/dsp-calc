// 需求列表的导入/导出：这里只放纯函数，方便单独测试，不依赖 React / DOM

export const NEEDS_FILE_TYPE = "dsp-calc-needs-list";
export const NEEDS_FILE_VERSION = 1;

const NEEDS_KEYS = ["需求", "needs", "needs_list"];
const UNIT_KEYS = ["速率单位", "unit", "time_unit"];
const GAME_KEYS = ["游戏版本", "game", "game_name"];
const TIME_KEYS = ["导出时间", "exported_at"];

function pick(obj, keys) {
    for (const key of keys) {
        if (obj[key] !== undefined) return obj[key];
    }
    return undefined;
}

function normalize_unit(value) {
    if (typeof value !== "string") return null;
    const unit = value.trim().toLowerCase().replace(/^\//, "");
    if (unit === "min" || unit === "minute" || unit === "分钟" || unit === "分") return "min";
    if (unit === "sec" || unit === "second" || unit === "秒") return "sec";
    return null;
}

const META_KEYS = new Set([
    ...NEEDS_KEYS, ...UNIT_KEYS, ...GAME_KEYS, ...TIME_KEYS, "类型", "版本",
]);

// 判断是否直接是一个「物品名 → 数量」的扁平对象（兼容手写的导入文件）
function looks_like_needs_map(obj) {
    const keys = Object.keys(obj);
    if (keys.length === 0) return false;
    if (keys.some(key => META_KEYS.has(key))) return false;
    return keys.every(key => obj[key] === null || typeof obj[key] !== "object");
}

function round6(value) {
    return Math.round(value * 1e6) / 1e6;
}

/** 生成导出用的数据结构 */
export function build_needs_export({needs, game_name, is_min, date = new Date()}) {
    return {
        "类型": NEEDS_FILE_TYPE,
        "版本": NEEDS_FILE_VERSION,
        "游戏版本": game_name,
        "速率单位": is_min ? "min" : "sec",
        "导出时间": date.toISOString(),
        "需求": {...needs},
    };
}

/** 导出文件名：dsp-calc-needs-<游戏版本>-<时间>.json */
export function needs_filename(game_name, date = new Date()) {
    const pad = n => String(n).padStart(2, "0");
    const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
        + `-${pad(date.getHours())}${pad(date.getMinutes())}`;
    const safe = String(game_name || "game").replace(/[^\w\u4e00-\u9fa5-]+/g, "_");
    return `dsp-calc-needs-${safe}-${stamp}.json`;
}

/**
 * 解析导入文本
 * @param {string} text 文件内容
 * @param {{valid_items?: Set<string>, is_min?: boolean}} options
 *        valid_items: 当前游戏版本可用的物品名集合，用于过滤不存在的物品
 *        is_min: 当前是否使用 /min 单位，用于把文件里的数值换算到当前单位
 * @returns {{
 *   ok: boolean, error?: string, needs: Object<string, number>,
 *   unknown: string[], invalid: string[], source_unit: string|null,
 *   converted: boolean, factor: number, game_name: string|null, exported_at: string|null
 * }}
 */
export function parse_needs_import(text, options = {}) {
    const {valid_items, is_min} = options;
    const fail = error => ({
        ok: false, error, needs: {}, unknown: [], invalid: [],
        source_unit: null, converted: false, factor: 1, game_name: null, exported_at: null,
    });

    if (typeof text !== "string" || text.trim() === "") return fail("文件内容为空");

    let data;
    try {
        data = JSON.parse(text);
    } catch {
        return fail("不是合法的 JSON 文件");
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
        return fail("文件格式不正确，应为 JSON 对象");
    }

    let raw = null;
    let source_unit = null;
    let game_name = null;
    let exported_at = null;

    const nested = pick(data, NEEDS_KEYS);
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
        raw = nested;
        source_unit = normalize_unit(pick(data, UNIT_KEYS));
        const game = pick(data, GAME_KEYS);
        game_name = typeof game === "string" ? game : null;
        const exported = pick(data, TIME_KEYS);
        exported_at = typeof exported === "string" ? exported : null;
    } else if (looks_like_needs_map(data)) {
        // 兼容直接手写的 {"铁板": 60} 形式
        raw = data;
    } else {
        return fail("未找到需求数据：应包含「需求」字段，或直接是「物品名 → 数量」的对象");
    }

    const target_unit = is_min === undefined ? null : (is_min ? "min" : "sec");
    let factor = 1;
    if (source_unit && target_unit && source_unit !== target_unit) {
        factor = source_unit === "min" ? 1 / 60 : 60;
    }

    const needs = {};
    const unknown = [];
    const invalid = [];
    for (const [item, count] of Object.entries(raw)) {
        if (valid_items && !valid_items.has(item)) {
            unknown.push(item);
            continue;
        }
        const value = Number(count);
        if (!isFinite(value) || value <= 0) {
            invalid.push(item);
            continue;
        }
        needs[item] = round6(value * factor);
    }

    return {
        ok: true,
        needs,
        unknown,
        invalid,
        source_unit,
        converted: factor !== 1,
        factor,
        game_name,
        exported_at,
    };
}
