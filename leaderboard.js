// Leaderboard storage — no server needed.
//
// Records live in three places, merged together by record id:
//   1. leaderboard.json next to index.html (read-only on load, via fetch)
//   2. a leaderboard.json file the player connects once (read + write, via the
//      File System Access API: Chrome / Edge). The handle is remembered in IndexedDB.
//   3. localStorage, as a fallback cache (Firefox / Safari / not connected yet)
//
// Export / Import buttons let any browser move records in and out as JSON.

const LS_KEY = 'cm_leaderboard_records';
const DB_NAME = 'cm_leaderboard';
const STORE = 'handles';
const HANDLE_KEY = 'file';

export const FILE_API_SUPPORTED =
    typeof window !== 'undefined' && 'showSaveFilePicker' in window;

let records = [];
let fileHandle = null;
// 'none' | 'needs-permission' | 'connected' | 'error'
let fileStatus = 'none';
const listeners = new Set();

export function onLeaderboardChange(fn) {
    listeners.add(fn);
}

function notify() {
    listeners.forEach(fn => {
        try { fn(); } catch (e) { console.error(e); }
    });
}

/* ---------- IndexedDB (to remember the chosen file) ---------- */

function openDb() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function idbGet(key) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const req = db.transaction(STORE).objectStore(STORE).get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function idbSet(key, value) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

/* ---------- Records ---------- */

function makeId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

// Validate a record coming from a file so a bad/hand-edited JSON can't break the UI.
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

function mergeRecords(list) {
    const byId = new Map(records.map(r => [r.id, r]));
    let added = 0;
    for (const raw of list) {
        const r = normalize(raw);
        if (r && !byId.has(r.id)) {
            byId.set(r.id, r);
            added++;
        }
    }
    records = [...byId.values()];
    saveLocal();
    return added;
}

function parseFileText(text) {
    try {
        const data = JSON.parse(text);
        const list = Array.isArray(data) ? data : data.records;
        return Array.isArray(list) ? list : [];
    } catch {
        return [];
    }
}

function saveLocal() {
    try {
        localStorage.setItem(LS_KEY, JSON.stringify(records));
    } catch { /* storage full or blocked: ignore */ }
}

function serialize() {
    return JSON.stringify({ version: 1, records }, null, 2);
}

/* ---------- File handling ---------- */

async function writeFile() {
    if (!fileHandle || fileStatus !== 'connected') return;
    try {
        // Re-read first so edits made outside the app are never overwritten.
        const current = await fileHandle.getFile();
        mergeRecords(parseFileText(await current.text()));

        const writable = await fileHandle.createWritable();
        await writable.write(serialize());
        await writable.close();
    } catch (e) {
        console.error('Écriture du fichier impossible', e);
        fileStatus = 'error';
    }
}

export async function connectFile() {
    const handle = await window.showSaveFilePicker({
        suggestedName: 'leaderboard.json',
        types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }]
    });
    fileHandle = handle;
    fileStatus = 'connected';
    try { await idbSet(HANDLE_KEY, handle); } catch { /* not critical */ }
    await writeFile();
    notify();
}

export async function reconnectFile() {
    if (!fileHandle) return;
    const perm = await fileHandle.requestPermission({ mode: 'readwrite' });
    if (perm === 'granted') {
        fileStatus = 'connected';
        await writeFile();
    }
    notify();
}

export function getStorageInfo() {
    return {
        supported: FILE_API_SUPPORTED,
        status: fileStatus,
        fileName: fileHandle ? fileHandle.name : ''
    };
}

/* ---------- Public API ---------- */

export async function initLeaderboard() {
    try {
        mergeRecords(JSON.parse(localStorage.getItem(LS_KEY) || '[]'));
    } catch { /* ignore */ }

    // leaderboard.json shipped next to index.html (e.g. committed in the repo)
    try {
        const res = await fetch('leaderboard.json', { cache: 'no-store' });
        if (res.ok) mergeRecords(parseFileText(await res.text()));
    } catch { /* not found / opened without a web server: ignore */ }

    if (FILE_API_SUPPORTED) {
        try {
            const handle = await idbGet(HANDLE_KEY);
            if (handle) {
                fileHandle = handle;
                const perm = await handle.queryPermission({ mode: 'readwrite' });
                if (perm === 'granted') {
                    fileStatus = 'connected';
                    await writeFile();
                } else {
                    fileStatus = 'needs-permission';
                }
            }
        } catch { /* ignore */ }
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
    await writeFile();
    notify();
    return record;
}

// Best time per player for one exercise, fastest first.
export function getRankings(level, exercise) {
    const best = new Map();
    for (const r of records) {
        if (r.level !== level || r.exercise !== exercise) continue;
        const key = r.name.toLowerCase();
        const prev = best.get(key);
        if (!prev || r.timeMs < prev.timeMs) best.set(key, r);
    }
    return [...best.values()].sort(
        (a, b) => a.timeMs - b.timeMs || a.date.localeCompare(b.date)
    );
}

// Every record ever saved, newest first.
export function getAllRecords() {
    return [...records].sort((a, b) => b.date.localeCompare(a.date));
}

export function exportRecords() {
    const blob = new Blob([serialize()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'leaderboard.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function importRecords(file) {
    const added = mergeRecords(parseFileText(await file.text()));
    await writeFile();
    notify();
    return added;
}

export function formatTime(ms) {
    const total = ms / 1000;
    if (total < 60) return `${total.toFixed(2)} s`;
    const m = Math.floor(total / 60);
    const s = total - m * 60;
    return `${m} min ${s.toFixed(1)} s`;
}

// Words per minute, using the usual "5 characters = 1 word" convention.
export function wordsPerMinute(chars, ms) {
    if (!ms) return 0;
    return Math.round((chars / 5) / (ms / 60000));
}
