import { createClient } from '@supabase/supabase-js';

const supabaseUrl = 'https://ttpgmchyplcjefbbxfgw.supabase.co';
const supabaseKey = 'sb_publishable_O5uPWTzMF57PdRltxnpnYg_JO7xxtgB';
const supabaseClient = createClient(supabaseUrl, supabaseKey);

const TABLE = 'leaderboard';
const LS_KEY = 'cm_leaderboard_records';

let records = [];
const listeners = new Set();

export function onLeaderboardChange(fn) {
    listeners.add(fn);
}

function notify() {
    listeners.forEach(fn => {
        try { fn(); } catch (e) { console.error(e); }
    });
}

function makeId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

function normalize(r) {
    if (!r || typeof r !== 'object') return null;
    const timeMs = Number(r.timeMs);
    if (!Number.isFinite(timeMs) || timeMs <= 0) return null;
    if (typeof r.name !== 'string' || !r.name.trim()) return null;
    if (typeof r.exercise !== 'string' || typeof r.level !== 'string') return null;

    return {
        id: typeof r.id === 'string' && r.id ? r.id : makeId(),
        name: r.name.trim().slice(0, 20),
        timeMs: Math.round(timeMs),
        accuracy: Number.isFinite(Number(r.accuracy)) ? Number(r.accuracy) : 100,
        level: r.level,
        exercise: r.exercise,
        layout: typeof r.layout === 'string' ? r.layout : '',
        date: typeof r.date === 'string' ? r.date : new Date().toISOString()
    };
}

function fromRow(row) {
    return normalize({
        id: row.id,
        name: row.name,
        timeMs: row.time_ms,
        accuracy: row.accuracy,
        level: row.level,
        exercise: row.exercise,
        layout: row.layout,
        date: row.created_at || row.date
    });
}

function toRow(r) {
    return {
        id: r.id,
        name: r.name,
        time_ms: r.timeMs,
        accuracy: r.accuracy,
        level: r.level,
        exercise: r.exercise,
        layout: r.layout,
        created_at: r.date
    };
}

function saveLocal() {
    try {
        localStorage.setItem(LS_KEY, JSON.stringify(records));
    } catch {
        // Ignore storage quota / privacy mode errors
    }
}

function mergeRecords(list) {
    const byId = new Map(records.map(r => [r.id, r]));
    for (const raw of list) {
        const r = normalize(raw);
        if (r && !byId.has(r.id)) {
            byId.set(r.id, r);
        }
    }
    records = [...byId.values()];
    saveLocal();
}

async function fetchFromSupabase() {
    const { data, error } = await supabaseClient
        .from(TABLE)
        .select('*')
        .order('time_ms', { ascending: true })
        .limit(1000);
    if (error) {
        console.error('Supabase fetch failed:', error);
        return [];
    }
    return (data || []).map(fromRow).filter(Boolean);
}

async function pushToSupabase(record) {
    const { error } = await supabaseClient
        .from(TABLE)
        .upsert(toRow(record), { onConflict: 'id' });
    if (error) console.error('Supabase insert failed:', error);
}

function bestByPlayer(list) {
    const best = new Map();
    for (const r of list) {
        const key = r.name.toLowerCase();
        const prev = best.get(key);
        if (!prev || r.timeMs < prev.timeMs) {
            best.set(key, r);
        }
    }
    return [...best.values()].sort(
        (a, b) => a.timeMs - b.timeMs || a.date.localeCompare(b.date)
    );
}

export async function initLeaderboard() {
    try {
        mergeRecords(JSON.parse(localStorage.getItem(LS_KEY) || '[]'));
    } catch { /* ignore */ }

    try {
        mergeRecords(await fetchFromSupabase());
    } catch (e) {
        console.warn('Offline mode: Supabase unavailable', e);
    }

    notify();
}

export async function addRecord({ name, timeMs, accuracy, level, exercise, layout }) {
    const record = normalize({
        id: makeId(),
        name,
        timeMs,
        accuracy,
        level,
        exercise,
        layout,
        date: new Date().toISOString()
    });
    if (!record) return null;

    mergeRecords([record]);
    await pushToSupabase(record);

    try {
        mergeRecords(await fetchFromSupabase());
    } catch { /* offline */ }

    notify();
    return record;
}

export async function getRankings(level, exercise) {
    try {
        const { data, error } = await supabaseClient
            .from(TABLE)
            .select('*')
            .eq('level', level)
            .eq('exercise', exercise)
            .order('time_ms', { ascending: true });

        if (!error && Array.isArray(data)) {
            return bestByPlayer(data.map(fromRow).filter(Boolean));
        }
    } catch { /* fallback to local */ }

    return bestByPlayer(
        records.filter(r => r.level === level && r.exercise === exercise)
    );
}

export function getAllRecords() {
    return [...records].sort((a, b) => b.date.localeCompare(a.date));
}

export function formatTime(ms) {
    const total = ms / 1000;
    if (total < 60) return `${total.toFixed(2)} s`;
    const m = Math.floor(total / 60);
    const s = total - m * 60;
    return `${m} min ${s.toFixed(1)} s`;
}

export function wordsPerMinute(chars, ms) {
    if (!ms) return 0;
    return Math.round((chars / 5) / (ms / 60000));
}