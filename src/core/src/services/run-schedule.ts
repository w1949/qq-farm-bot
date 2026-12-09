export {};
/**
 * 账号定时启停。
 *
 * 目标：给每个账号配置一个「运行时段」（例如 08:00 ~ 23:00），
 * 时段内自动启动账号、时段外自动停止账号，避免整夜挂机。
 *
 * 存储与账号设置分开：data/run-schedule.json，避免改动既有 account-config 结构，
 * 老数据升级时不会因为缺少字段而被重置。
 */

const path = require('node:path');
const { getDataFile } = require('../config/runtime-paths');
const { readJsonFile, writeJsonFileAtomic } = require('./json-db');

const STORE_FILE = () => getDataFile('run-schedule.json');

interface RunSchedule {
    enabled: boolean;
    /** 每日启动时间 HH:mm */
    start: string;
    /** 每日停止时间 HH:mm，可跨零点（如 23:00 ~ 07:00） */
    stop: string;
}

const DEFAULT_SCHEDULE: RunSchedule = { enabled: false, start: '08:00', stop: '23:00' };

function normalizeTime(value: unknown, fallback: string): string {
    const text = String(value || '').trim();
    const match = text.match(/^(\d{1,2}):(\d{1,2})$/);
    if (!match) return fallback;
    const hh = Math.max(0, Math.min(23, Number.parseInt(match[1], 10)));
    const mm = Math.max(0, Math.min(59, Number.parseInt(match[2], 10)));
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function normalizeSchedule(input: any): RunSchedule {
    const source = input && typeof input === 'object' ? input : {};
    return {
        enabled: source.enabled === true,
        start: normalizeTime(source.start, DEFAULT_SCHEDULE.start),
        stop: normalizeTime(source.stop, DEFAULT_SCHEDULE.stop),
    };
}

function toMinutes(text: string): number {
    const [hh, mm] = String(text || '0:0').split(':');
    return (Number(hh) || 0) * 60 + (Number(mm) || 0);
}

/** 当前时间是否落在运行时段内；起止相同视为全天运行。 */
function isWithinWindow(now: Date, schedule: RunSchedule): boolean {
    const start = toMinutes(schedule.start);
    const stop = toMinutes(schedule.stop);
    if (start === stop) return true;
    const current = now.getHours() * 60 + now.getMinutes();
    // 跨零点时段（如 23:00 ~ 07:00）判断的是「晚段或早段」。
    return start < stop
        ? current >= start && current < stop
        : current >= start || current < stop;
}

/** 距离下一次窗口状态翻转还有多少分钟，用于界面提示。 */
function minutesUntilNextSwitch(now: Date, schedule: RunSchedule): number {
    const start = toMinutes(schedule.start);
    const stop = toMinutes(schedule.stop);
    if (start === stop) return -1;
    const current = now.getHours() * 60 + now.getMinutes();
    const inWindow = isWithinWindow(now, schedule);
    const target = inWindow ? stop : start;
    let diff = target - current;
    if (diff <= 0) diff += 24 * 60;
    return diff;
}

let cache: Record<string, RunSchedule> | null = null;
let cacheStamp = -1;

function loadAll(): Record<string, RunSchedule> {
    let stamp = -1;
    try {
        const fs = require('node:fs');
        stamp = fs.statSync(STORE_FILE()).mtimeMs;
    } catch {
        stamp = -1;
    }
    if (cache && stamp === cacheStamp) return cache;
    const raw = readJsonFile(STORE_FILE(), () => ({}));
    const result: Record<string, RunSchedule> = {};
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        for (const [accountId, value] of Object.entries(raw)) {
            result[String(accountId)] = normalizeSchedule(value);
        }
    }
    cache = result;
    cacheStamp = stamp;
    return cache;
}

function persistAll(data: Record<string, RunSchedule>): void {
    writeJsonFileAtomic(STORE_FILE(), data);
    cache = data;
    try {
        cacheStamp = require('node:fs').statSync(STORE_FILE()).mtimeMs;
    } catch {
        cacheStamp = -1;
    }
}

function getRunSchedule(accountId: unknown): RunSchedule {
    const id = String(accountId || '').trim();
    if (!id) return { ...DEFAULT_SCHEDULE };
    return { ...(loadAll()[id] || DEFAULT_SCHEDULE) };
}

function setRunSchedule(accountId: unknown, input: any): RunSchedule {
    const id = String(accountId || '').trim();
    if (!id) throw new Error('缺少账号 ID');
    const next = normalizeSchedule(input);
    const data = { ...loadAll(), [id]: next };
    persistAll(data);
    return { ...next };
}

function removeRunSchedule(accountId: unknown): void {
    const id = String(accountId || '').trim();
    if (!id) return;
    const data = { ...loadAll() };
    if (!data[id]) return;
    delete data[id];
    persistAll(data);
}

/** 读取所有账号的时段配置，供运行时调度遍历。 */
function listRunSchedules(): Array<{ accountId: string; schedule: RunSchedule }> {
    return Object.entries(loadAll()).map(([accountId, schedule]) => ({ accountId, schedule: { ...schedule } }));
}

function describeSchedule(schedule: RunSchedule): string {
    if (!schedule.enabled) return '未启用定时启停';
    if (schedule.start === schedule.stop) return `全天运行（${schedule.start} 起不限时段）`;
    return `每天 ${schedule.start} 启动，${schedule.stop} 停止`;
}

/**
 * 手动停止标记：用户在时段内手动关掉账号后，本次时段不再自动把它拉起来，
 * 到下一次「启动」时间点才恢复自动启动。
 */
const manualStops = new Map<string, number>();

function markManualStop(accountId: unknown): void {
    const id = String(accountId || '').trim();
    if (id) manualStops.set(id, Date.now());
}

function clearManualStop(accountId: unknown): void {
    manualStops.delete(String(accountId || '').trim());
}

/** 距离 after 之后最近一次「启动」时间点（毫秒时间戳）。 */
function nextStartTimestamp(afterMs: number, schedule: RunSchedule): number {
    const start = toMinutes(schedule.start);
    const base = new Date(afterMs);
    const candidate = new Date(base.getFullYear(), base.getMonth(), base.getDate(), Math.floor(start / 60), start % 60, 0, 0);
    if (candidate.getTime() <= afterMs) candidate.setDate(candidate.getDate() + 1);
    return candidate.getTime();
}

/** 手动停止后，是否还在“本次时段内”（未到下一次启动时间）。 */
function isManualStopActive(accountId: unknown, schedule: RunSchedule, now: Date = new Date()): boolean {
    const id = String(accountId || '').trim();
    const at = manualStops.get(id);
    if (!at) return false;
    return now.getTime() < nextStartTimestamp(at, schedule);
}

module.exports = {
    DEFAULT_SCHEDULE,
    normalizeSchedule,
    isWithinWindow,
    minutesUntilNextSwitch,
    getRunSchedule,
    setRunSchedule,
    removeRunSchedule,
    listRunSchedules,
    describeSchedule,
    markManualStop,
    clearManualStop,
    isManualStopActive,
    storeFile: STORE_FILE,
    __resetCache: () => { cache = null; cacheStamp = -1; },
};
