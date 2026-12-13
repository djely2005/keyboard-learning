import exData from './exercies.json' with { type: 'json' };
import keyboardLayoutData from './keyboard_layouts.json' with { type: 'json' };
import {
    initLeaderboard, onLeaderboardChange, addRecord, getRankings,
    getAllRecords, formatTime, wordsPerMinute
} from './leaderboard.js';

const EXERCISES = exData;
const KEYBOARD_LAYOUTS = keyboardLayoutData;

let currentLevel = 0;
let currentExerciseIndex = 0;
let targetText = '';
let currentIndex = 0;
let currentLayout = 'AZERTY';
let soundEnabled = true;
let totalErrors = 0;
let totalTyped = 0;
let shiftActive = false;

// Timer starts on the first key pressed and stops on the last character
let startTime = null;
let finalTime = null;
let timerInterval = null;
let finalAccuracy = 100;
let recordSaved = false;
let lastSavedId = null;

const PLAYER_NAME_KEY = 'cm_player_name';

const AudioCtx = window.AudioContext || window.webkitAudioContext;
let audioCtx = null;

const keyboardEl = document.getElementById('virtual-keyboard');
const typingArea = document.getElementById('typing-area');
const levelSelect = document.getElementById('level-select');
const partProgressSelect = document.getElementById('part-progress-select');
const lbModal = document.getElementById('leaderboard-modal');

let lbTab = 'sentence'; // 'sentence' | 'all'

function updateTimerDisplay() {
    const el = document.getElementById('stat-time');
    if (startTime === null) {
        el.innerText = '0.0 s';
        return;
    }
    const ms = finalTime !== null ? finalTime : performance.now() - startTime;
    el.innerText = `${(ms / 1000).toFixed(1)} s`;
}

function resetTimer() {
    clearInterval(timerInterval);
    timerInterval = null;
    startTime = null;
    finalTime = null;
    updateTimerDisplay();
}

function startTimerIfNeeded() {
    if (startTime !== null) return;
    startTime = performance.now();
    timerInterval = setInterval(updateTimerDisplay, 100);
}

function stopTimer() {
    if (startTime === null) return;
    finalTime = performance.now() - startTime;
    clearInterval(timerInterval);
    timerInterval = null;
    updateTimerDisplay();
}

function initAudio() {
    if (!audioCtx && AudioCtx) {
        audioCtx = new AudioCtx();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume();
    }
}

function playSound(type) {
    if (!soundEnabled) return;
    initAudio();
    if (!audioCtx) return;

    try {
        const now = audioCtx.currentTime;
        const playTone = (freqStart, freqEnd, duration, gainPeak, toneType, delay = 0) => {
            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.connect(gain);
            gain.connect(audioCtx.destination);

            osc.type = toneType;
            osc.frequency.setValueAtTime(freqStart, now + delay);
            if (freqEnd !== null) {
                osc.frequency.exponentialRampToValueAtTime(freqEnd, now + delay + duration);
            }
            gain.gain.setValueAtTime(gainPeak, now + delay);
            gain.gain.exponentialRampToValueAtTime(0.001, now + delay + duration);

            osc.start(now + delay);
            osc.stop(now + delay + duration);
        };

        if (type === 'correct') {
            playTone(587.33, 880, 0.08, 0.15, 'sine');
        } else if (type === 'error') {
            playTone(180, 110, 0.15, 0.2, 'triangle');
        } else if (type === 'victory') {
            [523.25, 659.25, 783.99, 1046.50].forEach((freq, i) => {
                playTone(freq, null, 0.3, 0.2, 'sine', i * 0.1);
            });
        }
    } catch {
        // Audio context blocked before gesture
    }
}

function speakCurrentText() {
    if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(targetText);
        utterance.lang = 'fr-FR';
        utterance.rate = 0.85;
        utterance.pitch = 1.1;
        window.speechSynthesis.speak(utterance);
    }
}

function toggleShift() {
    shiftActive = !shiftActive;
    renderVirtualKeyboard();
}

function resetShift() {
    if (shiftActive) {
        shiftActive = false;
        renderVirtualKeyboard();
    }
}

function normalizeKey(entry) {
    if (typeof entry === 'string') {
        if (/^[a-z]$/.test(entry)) {
            return { base: entry, shift: entry.toUpperCase() };
        }
        return { base: entry, shift: entry };
    }
    return entry;
}

function getVirtualKeyValue(entry) {
    const { base, shift } = normalizeKey(entry);
    return shiftActive ? shift : base;
}

function findKeyElementForChar(charToType) {
    if (charToType === ' ') {
        return document.querySelector('[data-key="space"]');
    }

    const lower = charToType.toLowerCase();
    const direct = document.querySelector(`[data-key="${CSS.escape(lower)}"]`);
    if (direct) return direct;

    const layout = KEYBOARD_LAYOUTS[currentLayout] || [];
    for (const row of layout) {
        for (const item of row) {
            if (item === 'shift' || item === 'Space') continue;
            const { base, shift } = normalizeKey(item);
            if (
                base === charToType ||
                shift === charToType ||
                base.toLowerCase() === lower ||
                shift.toLowerCase() === lower
            ) {
                return document.querySelector(`[data-key="${CSS.escape(base.toLowerCase())}"]`);
            }
        }
    }
    return null;
}

function renderVirtualKeyboard() {
    keyboardEl.innerHTML = '';
    const layout = KEYBOARD_LAYOUTS[currentLayout] || [];

    layout.forEach(row => {
        const rowEl = document.createElement('div');
        rowEl.className = 'flex justify-center gap-1 md:gap-1.5 w-full';

        row.forEach(entry => {
            const keyBtn = document.createElement('div');
            const isSpace = entry === 'Space';
            const isShift = entry === 'shift';

            keyBtn.className = `
                flex items-center justify-center font-bold text-sm md:text-lg
                rounded-xl md:rounded-2xl
                border-b-4 border-slate-300 bg-slate-100 text-slate-700
                shadow-sm transition-all duration-75 cursor-pointer
                ${isSpace
                    ? 'w-1/2 max-w-xs py-2 md:py-3'
                    : 'flex-1 py-2 md:py-3 max-w-[50px]'}
                ${isShift && shiftActive
                    ? 'bg-amber-400 text-white border-amber-500'
                    : ''}
            `;

            if (isShift) {
                keyBtn.innerText = '⇧';
                keyBtn.dataset.key = 'shift';
            } else if (isSpace) {
                keyBtn.innerText = 'Espace';
                keyBtn.dataset.key = 'space';
            } else {
                const { base, shift } = normalizeKey(entry);
                keyBtn.innerText = shiftActive ? shift : base;
                keyBtn.dataset.key = base.toLowerCase();
            }

            rowEl.appendChild(keyBtn);
        });

        keyboardEl.appendChild(rowEl);
    });

    updateHighlightedKey();
}

function isShiftSymbol(char) {
    const shiftedSymbols = [
        '!', '@', '#', '$', '%', '^', '&', '*',
        '(', ')', '_', '+',
        '?', '>', '<', ':', '"', '|', '~',
        '¨', '£', 'µ', '§', '°'
    ];
    return shiftedSymbols.includes(char);
}

function updateHighlightedKey() {
    document
        .querySelectorAll('.key-target, .shift-required')
        .forEach(el => el.classList.remove('key-target', 'shift-required'));

    if (currentIndex >= targetText.length) return;

    const charToType = targetText[currentIndex];
    const keyEl = findKeyElementForChar(charToType);
    if (keyEl) {
        keyEl.classList.add('key-target');
    }

    const requiresShift =
        charToType !== charToType.toLowerCase() ||
        isShiftSymbol(charToType);

    if (requiresShift) {
        const shiftEl = document.querySelector('[data-key="shift"]');
        if (shiftEl) {
            shiftEl.classList.add('shift-required');
        }
    }
}

function loadTitles() {
    levelSelect.innerHTML = EXERCISES
        .map((item, index) => `<option value="${index}">${item.title}</option>`)
        .join('');
}

function loadPartProgressSelection() {
    const levelList = EXERCISES[currentLevel].task;
    partProgressSelect.innerHTML = levelList
        .map((_, index) => `<option value="${index}">${index + 1}/${levelList.length}</option>`)
        .join('');
}

function loadExercise() {
    const levelList = EXERCISES[currentLevel].task;
    targetText = levelList[currentExerciseIndex % levelList.length];
    currentIndex = 0;
    totalErrors = 0;
    totalTyped = 0;
    shiftActive = false;
    recordSaved = false;
    resetTimer();

    renderTextDisplay();
    updateStats();
    updateHighlightedKey();

    return levelList;
}

function renderTextDisplay() {
    typingArea.innerHTML = '';

    const words = targetText.split(/(\s+)/);
    let globalIndex = 0;

    words.forEach(word => {
        const wordSpan = document.createElement('span');
        wordSpan.className = 'inline-flex flex-wrap items-center whitespace-nowrap';

        for (let i = 0; i < word.length; i++) {
            const char = word[i];
            const charSpan = document.createElement('span');
            const currentIndexRef = globalIndex;

            if (char === ' ') {
                charSpan.innerText = '\u00A0';
                charSpan.classList.add('inline-block', 'w-4', 'md:w-6');
            } else {
                charSpan.innerText = char;
                charSpan.classList.add('tracking-tighter');
            }

            charSpan.dataset.index = currentIndexRef;

            if (currentIndexRef < currentIndex) {
                charSpan.className += ' text-emerald-600 font-bold border-b-4 border-emerald-400';
            } else if (currentIndexRef === currentIndex) {
                charSpan.className += ' text-slate-800 bg-amber-200/80 rounded border-b-4 border-amber-500 font-bold relative animate-pulse';
            } else {
                charSpan.className += ' text-slate-300 font-semibold';
            }

            wordSpan.appendChild(charSpan);
            globalIndex++;
        }

        typingArea.appendChild(wordSpan);
    });

    const cursor = document.createElement('span');
    cursor.className = 'cursor';
    typingArea.appendChild(cursor);
}

function handleInput(pressedKey) {
    if (currentIndex >= targetText.length) return;

    startTimerIfNeeded();

    const expectedChar = targetText[currentIndex];
    totalTyped++;

    if (pressedKey === expectedChar) {
        playSound('correct');
        currentIndex++;
        renderTextDisplay();
        updateHighlightedKey();
        updateStats();

        if (currentIndex >= targetText.length) {
            stopTimer();
            setTimeout(handleVictory, 300);
        }
    } else {
        totalErrors++;
        playSound('error');
        updateStats();

        const card = document.getElementById('typing-card');
        card.classList.add('shake-error');
        setTimeout(() => card.classList.remove('shake-error'), 300);

        const errorKey = pressedKey === ' ' ? 'space' : pressedKey.toLowerCase();
        const pressedKeyEl = document.querySelector(`[data-key="${CSS.escape(errorKey)}"]`);
        if (pressedKeyEl) {
            pressedKeyEl.classList.add('bg-red-400', 'text-white');
            setTimeout(() => {
                pressedKeyEl.classList.remove('bg-red-400', 'text-white');
            }, 300);
        }
    }
}

function handleBackspace() {
    if (finalTime !== null || currentIndex <= 0) return;

    currentIndex--;
    if (totalTyped > 0) totalTyped--;

    renderTextDisplay();
    updateHighlightedKey();
    updateStats();
}

function updateStats() {
    const progressEl = document.getElementById('stat-progress');
    const accuracyEl = document.getElementById('stat-accuracy');
    const starsEl = document.getElementById('stat-stars');

    progressEl.innerText = `${currentIndex} / ${targetText.length}`;

    const accuracy = totalTyped > 0
        ? Math.max(0, Math.round(((totalTyped - totalErrors) / totalTyped) * 100))
        : 100;

    accuracyEl.innerText = `${accuracy}%`;

    if (accuracy >= 90) starsEl.innerText = '⭐ ⭐ ⭐';
    else if (accuracy >= 70) starsEl.innerText = '⭐ ⭐ ☆';
    else starsEl.innerText = '⭐ ☆ ☆';
}

function handleVictory() {
    playSound('victory');

    if (typeof confetti === 'function') {
        confetti({
            particleCount: 100,
            spread: 70,
            origin: { y: 0.6 }
        });
    }

    const accuracy = totalTyped > 0
        ? Math.max(0, Math.round(((totalTyped - totalErrors) / totalTyped) * 100))
        : 100;

    finalAccuracy = accuracy;
    document.getElementById('modal-accuracy').innerText = `Précision : ${accuracy}%`;
    document.getElementById('modal-time').innerText = `⏱️ ${formatTime(finalTime ?? 0)}`;

    const nameInput = document.getElementById('player-name');
    nameInput.value = localStorage.getItem(PLAYER_NAME_KEY) || '';
    document.getElementById('save-feedback').innerText = '';
    document.getElementById('btn-save-record').disabled = false;

    const starsEl = document.getElementById('modal-stars');
    const badgeEl = document.getElementById('modal-badge');

    if (accuracy >= 95) {
        starsEl.innerText = '⭐ ⭐ ⭐';
        badgeEl.innerText = '🏆 Expert de la Frappe !';
    } else if (accuracy >= 80) {
        starsEl.innerText = '⭐ ⭐ ☆';
        badgeEl.innerText = '🥇 Grand Champion !';
    } else {
        starsEl.innerText = '⭐ ☆ ☆';
        badgeEl.innerText = '👍 Bien joué, continue !';
    }

    document.getElementById('victory-modal').classList.remove('hidden');
    setTimeout(() => nameInput.focus(), 350);
}

/* ---------- Leaderboard ---------- */

async function saveRecord() {
    if (recordSaved || finalTime === null) return;

    const nameInput = document.getElementById('player-name');
    const name = nameInput.value.trim();
    const feedback = document.getElementById('save-feedback');

    if (!name) {
        feedback.className = 'text-sm font-bold text-red-500 mt-2 min-h-[1.25rem]';
        feedback.innerText = 'Écris ton prénom pour enregistrer ton temps !';
        nameInput.focus();
        return;
    }

    recordSaved = true;
    document.getElementById('btn-save-record').disabled = true;
    localStorage.setItem(PLAYER_NAME_KEY, name);

    const level = EXERCISES[currentLevel].title;
    const record = await addRecord({
        name,
        timeMs: finalTime,
        accuracy: finalAccuracy,
        level,
        exercise: targetText,
        layout: currentLayout
    });
    lastSavedId = record ? record.id : null;

    const rankings = await getRankings(level, targetText);
    const rank = rankings.findIndex(r => r.name.toLowerCase() === name.toLowerCase()) + 1;
    const isBest = rankings.some(r => r.id === lastSavedId);

    feedback.className = 'text-sm font-bold text-emerald-600 mt-2 min-h-[1.25rem]';
    feedback.innerText = isBest
        ? `✅ Enregistré ! Tu es n°${rank} sur ${rankings.length}.`
        : `✅ Enregistré ! (Ton meilleur temps reste n°${rank}.)`;
}

async function renderLeaderboard() {
    const level = EXERCISES[currentLevel].title;
    const sentenceMode = lbTab === 'sentence';
    const all = getAllRecords();

    const rankings = sentenceMode ? await getRankings(level, targetText) : [];
    const rows = sentenceMode ? rankings.slice(0, 10) : all.slice(0, 50);

    const list = document.getElementById('lb-list');

    document.getElementById('lb-tab-sentence').className =
        'px-3 py-1.5 rounded-xl text-sm font-bold transition ' +
        (sentenceMode ? 'bg-amber-400 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200');
    document.getElementById('lb-tab-all').className =
        'px-3 py-1.5 rounded-xl text-sm font-bold transition ' +
        (!sentenceMode ? 'bg-amber-400 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200');

    document.getElementById('lb-subtitle').textContent = sentenceMode
        ? `${level} — « ${targetText} »`
        : `${all.length} record(s) au total, du plus récent au plus ancien`;
    document.getElementById('lb-empty').textContent = sentenceMode
        ? "Personne n'a encore terminé cette phrase. Sois le premier ! 🚀"
        : "Aucun record pour l'instant. 🚀";
    document.getElementById('lb-empty').classList.toggle('hidden', rows.length > 0);
    list.innerHTML = '';

    const medals = ['🥇', '🥈', '🥉'];
    rows.forEach((r, i) => {
        const li = document.createElement('li');
        li.className = 'flex items-center gap-2 rounded-xl px-3 py-2 text-sm md:text-base ' +
            (r.id === lastSavedId ? 'bg-amber-100 border-2 border-amber-300' : 'bg-slate-50 border-2 border-transparent');

        const rank = document.createElement('span');
        rank.className = 'w-8 text-center font-bold text-slate-500';
        rank.textContent = sentenceMode ? (medals[i] || `${i + 1}`) : '•';

        const nameWrap = document.createElement('div');
        nameWrap.className = 'flex-1 min-w-0';
        const name = document.createElement('span');
        name.className = 'block truncate font-bold text-slate-700';
        name.textContent = r.name;
        nameWrap.appendChild(name);

        if (!sentenceMode) {
            const ex = document.createElement('span');
            ex.className = 'block truncate text-xs text-slate-400 font-semibold';
            ex.textContent = r.exercise;
            nameWrap.appendChild(ex);
        }

        const time = document.createElement('span');
        time.className = 'font-bold text-indigo-600 whitespace-nowrap';
        time.textContent = formatTime(r.timeMs);

        const extra = document.createElement('span');
        extra.className = 'hidden sm:inline text-xs text-slate-400 font-semibold whitespace-nowrap w-24 text-right';
        extra.textContent = `${r.accuracy}% · ${wordsPerMinute(r.exercise.length, r.timeMs)} mpm`;

        li.append(rank, nameWrap, time, extra);
        list.appendChild(li);
    });
}

async function openLeaderboard() {
    await renderLeaderboard();
    lbModal.classList.remove('hidden');
}

function closeLeaderboard() {
    lbModal.classList.add('hidden');
}

async function saveIfNamed() {
    if (!recordSaved && document.getElementById('player-name').value.trim()) {
        await saveRecord();
    }
}

function advanceExercise() {
    currentExerciseIndex++;
    const levelList = loadExercise();
    partProgressSelect.value = currentExerciseIndex % levelList.length;
}

/* ---------- Events ---------- */

document.getElementById('lb-tab-sentence').addEventListener('click', async () => {
    lbTab = 'sentence';
    await renderLeaderboard();
});

document.getElementById('lb-tab-all').addEventListener('click', async () => {
    lbTab = 'all';
    await renderLeaderboard();
});

document.getElementById('btn-leaderboard').addEventListener('click', openLeaderboard);
document.getElementById('modal-show-leaderboard').addEventListener('click', openLeaderboard);
document.getElementById('lb-close').addEventListener('click', closeLeaderboard);
lbModal.addEventListener('click', (e) => {
    if (e.target === lbModal) closeLeaderboard();
});

document.getElementById('btn-save-record').addEventListener('click', saveRecord);
document.getElementById('player-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveRecord();
});

onLeaderboardChange(() => {
    if (!lbModal.classList.contains('hidden')) {
        renderLeaderboard().catch(err => console.error(err));
    }
});

window.addEventListener('keyup', (e) => {
    if (e.key === 'Shift') {
        shiftActive = false;
        renderVirtualKeyboard();
    }
});

window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
    }

    if (!lbModal.classList.contains('hidden')) {
        if (e.key === 'Escape') closeLeaderboard();
        return;
    }

    if (e.key === ' ') {
        e.preventDefault();
    }

    if (e.key === 'Shift') {
        shiftActive = true;
        renderVirtualKeyboard();
        return;
    }

    if (e.ctrlKey || e.altKey || e.metaKey) {
        return;
    }

    if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
        return;
    }

    if (e.key.length > 1) {
        return;
    }

    const pressedKey = e.key;
    const lookupKey = pressedKey === ' ' ? 'space' : pressedKey.toLowerCase();
    const keyEl = document.querySelector(`[data-key="${CSS.escape(lookupKey)}"]`);

    if (keyEl) {
        keyEl.classList.add('key-pressed');
        setTimeout(() => {
            keyEl.classList.remove('key-pressed');
        }, 120);
    }

    handleInput(pressedKey);
});

keyboardEl.addEventListener('click', (e) => {
    const target = e.target.closest('[data-key]');
    if (!target) return;

    const key = target.dataset.key;
    if (key === 'shift') {
        toggleShift();
        return;
    }

    if (key === 'space') {
        handleInput(' ');
        return;
    }

    handleInput(target.innerText);

    if (shiftActive) {
        shiftActive = false;
        renderVirtualKeyboard();
    }
});

typingArea.addEventListener('click', () => {
    typingArea.focus();
});

levelSelect.addEventListener('change', (e) => {
    currentLevel = parseInt(e.target.value, 10);
    currentExerciseIndex = 0;
    loadExercise();
    loadPartProgressSelection();
});

document.getElementById('btn-layout').addEventListener('click', () => {
    currentLayout = currentLayout === 'AZERTY' ? 'QWERTY' : 'AZERTY';
    document.getElementById('label-layout').innerText = currentLayout;
    resetShift();
    renderVirtualKeyboard();
});

document.getElementById('btn-sound').addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    const icon = document.getElementById('icon-sound');
    const label = document.getElementById('label-sound');

    if (soundEnabled) {
        icon.className = 'fa-solid fa-music text-lg';
        label.innerText = 'Sons ON';
    } else {
        icon.className = 'fa-solid fa-volume-xmark text-lg';
        label.innerText = 'Sons OFF';
    }
});

document.getElementById('btn-speech').addEventListener('click', speakCurrentText);
document.getElementById('btn-next').addEventListener('click', advanceExercise);

partProgressSelect.addEventListener('change', (e) => {
    currentExerciseIndex = parseInt(e.target.value, 10);
    loadExercise();
});

document.getElementById('modal-next').addEventListener('click', async () => {
    await saveIfNamed();
    document.getElementById('victory-modal').classList.add('hidden');
    advanceExercise();
});

document.getElementById('modal-replay').addEventListener('click', async () => {
    await saveIfNamed();
    document.getElementById('victory-modal').classList.add('hidden');
    const levelList = loadExercise();
    partProgressSelect.value = currentExerciseIndex % levelList.length;
});

window.addEventListener('DOMContentLoaded', async () => {
    await initLeaderboard();
    renderVirtualKeyboard();
    loadTitles();
    loadPartProgressSelection();
    loadExercise();
});