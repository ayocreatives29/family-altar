'use strict';
/* Family Altar: our family's prayers and scriptures.
   The prayers arrive encrypted in content.enc.json and are unlocked once with the family passcode.
   Everything written here (journal, prayer history) stays on this phone, in localStorage. */

const STORE = 'familyaltar.v1';
const BUILD = 18; // shown in Settings, so we can tell which version a phone has
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const dkey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const fmtDate = (iso, opts = { weekday: 'short', day: 'numeric', month: 'short' }) => new Date(iso).toLocaleDateString('en-GB', opts);
const fmtTime = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const hashParts = () => location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);

const ICON = {
  chev: '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>',
  gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg>',
  tick: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
};

/* ---------------- State ---------------- */
function loadState() { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } }
const S = loadState();
const DEFAULTS = {
  who: '', journal: [], log: {}, timer: null, drafts: {}, prayerEdits: {}, userPrayers: [], lockOnOpen: false, kingdomTab: 'today', scenes: 'daily', sceneSeen: {},
  theme: 'light', sceneSound: true,
  reminders: { morning: { on: true, time: '06:00' }, evening: { on: true, time: '21:00' } },
};
for (const [k, v] of Object.entries(DEFAULTS)) if (S[k] === undefined) S[k] = JSON.parse(JSON.stringify(v));
// Bright by default; "dark" and "auto" (match the phone) are choices in Settings.
function applyTheme() {
  document.documentElement.dataset.theme = ['light', 'dark', 'auto'].includes(S.theme) ? S.theme : 'light';
  const m = document.getElementById('themeColor');
  if (m) m.content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#EEF0F5';
}
applyTheme();
try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme); } catch {}
let saveTimer, wiped = false;
function save() {
  clearTimeout(saveTimer);
  if (wiped) return;
  try { localStorage.setItem(STORE, JSON.stringify(S)); }
  catch { toast('Family Altar couldn’t save. Free up some space on your phone, then try again.'); }
}
function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(save, 400); }

let C = S.content || null;   // unlocked content
let ENC = null;              // latest encrypted bundle from the server
let unlocked = false;
let timers = [];
const clearTimers = () => { timers.forEach((t) => { clearInterval(t); clearTimeout(t); }); timers = []; };

/* ---------------- Crypto ---------------- */
const ub64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function decrypt(enc, pass) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: ub64(enc.salt), iterations: enc.iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ub64(enc.iv) }, key, ub64(enc.data));
  return JSON.parse(new TextDecoder().decode(plain));
}

/* ---------------- Sky (time of day) ---------------- */
// Keyframes by hour: top, middle, horizon, water top, water bottom, lamp colour, ink.
const SKY = [
  // Night is a lifted indigo with stars, not black.
  [0,    '#1A2357', '#283476', '#3D4B8E', '#2B3770', '#1A2455', '#E6EAF8', '#fff'],
  [4.5,  '#1E2860', '#2E3A7C', '#4A5594', '#313D78', '#1D275A', '#E6EAF8', '#fff'],
  [6,    '#1C2248', '#6B5A80', '#EBA874', '#5B5872', '#1E2740', '#FFD28A', '#fff'],
  [8,    '#6F9FC6', '#B7CFE0', '#F2E6CF', '#7F9FB6', '#3F6480', '#FFEFC2', '#141B38'],
  [12,   '#5F97C2', '#A6C8DE', '#E6ECF0', '#789FB8', '#3A6384', '#FFF7DC', '#141B38'],
  [16.5, '#5F8CB9', '#B4C8D8', '#EEDFC4', '#7A98AE', '#3B5C7A', '#FFE2A8', '#141B38'],
  [18.5, '#2A2C5A', '#A1617E', '#F1A565', '#6A546C', '#242644', '#FFBE78', '#fff'],
  [20.5, '#1E2A62', '#32407E', '#4C5A92', '#33407A', '#1E295C', '#EBEEF8', '#fff'],
  [24,   '#1A2357', '#283476', '#3D4B8E', '#2B3770', '#1A2455', '#E6EAF8', '#fff'],
];
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => '#' + hex(a).map((v, i) => Math.round(v + (hex(b)[i] - v) * t).toString(16).padStart(2, '0')).join('');
function paintSky(el, d = new Date()) {
  const h = d.getHours() + d.getMinutes() / 60;
  let i = SKY.findIndex((k) => k[0] > h) - 1; if (i < 0) i = 0;
  const a = SKY[i], b = SKY[i + 1], t = (h - a[0]) / (b[0] - a[0]);
  const names = ['--sky-a', '--sky-b', '--sky-c', '--water-a', '--water-b', '--lamp-c'];
  names.forEach((n, j) => el.style.setProperty(n, mix(a[j + 1], b[j + 1], t)));
  el.style.setProperty('--sky-ink', t < .5 ? a[7] : b[7]);
  // Sun from 6:00 to 20:00, moon through the night; both arc over the water.
  const day = h >= 6 && h < 20;
  const p = day ? (h - 6) / 14 : ((h - 20 + 24) % 24) / 10;
  el.style.setProperty('--lamp-x', `${12 + 76 * p}%`);
  el.style.setProperty('--lamp-y', `${64 - Math.sin(Math.PI * p) * 14}%`);
  el.style.setProperty('--glint', day ? .75 : .45);
  // Stars fade in through dusk and out through dawn.
  const stars = h >= 20.5 || h < 4.5 ? 1 : h >= 18.5 ? (h - 18.5) / 2 : h < 6.5 ? (6.5 - h) / 2 : 0;
  el.style.setProperty('--stars', stars.toFixed(2));
}
function greeting(d = new Date()) {
  const h = d.getHours();
  const part = h < 5 ? 'Peace to you tonight' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : h < 21 ? 'Good evening' : 'Peace to you tonight';
  const say = isNewYear(d) ? 'Happy New Year' : part;
  return S.who ? `${say}, ${S.who}` : say;
}

/* ---------------- Helpers ---------------- */
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3200);
}
function bgUrl(ref, ver = 'NKJV') { return `https://www.biblegateway.com/passage/?search=${encodeURIComponent(ref.replace(/–/g, '-').replace(/ · /g, '; '))}&version=${ver}`; }
function addJournal(entry) { S.journal.unshift({ id: uid(), date: new Date().toISOString(), ...entry }); }
function pageTop(title, { back, backLabel = 'Back', lede, right = '' } = {}) {
  return `<header class="top"><div class="top-row">${back ? `<a class="back" href="${back}">${ICON.back}${esc(backLabel)}</a>` : '<span></span>'}${right}</div>
    ${title ? `<h1 class="title">${esc(title)}</h1>` : ''}${lede ? `<p class="lede">${lede}</p>` : ''}</header>`;
}
/* ---------------- Opening scenes ---------------- */
// Each tab opens with a living scene, drawn on the phone (scenes/). The words for Today come from the unlocked content.
const SCENES = {
  // For the first week of 2027 Today opens with the new year scene; after that, with our prophetic word.
  today: () => (isNewYear() ? SCENES.year() : SCENES.word()),
  year: () => ({ id: 'giants', title: 'Welcome to the Year of Revolution', verse: 'A year in which we rise as giants that will be a wonder to our world.', ref: 'Double Favour · Double Reward' }),
  word: () => (C.word ? { id: 'many', title: 'Our prophetic word', verse: C.word.text, ref: C.word.ref } : null),
  pray: () => ({ id: 'free', title: 'Every chain of delay is broken', verse: 'He brought them out of darkness and the shadow of death, And broke their chains in pieces.', ref: 'Psalm 107:14 · NKJV' }),
  kingdom: () => ({ id: 'kingdom', title: 'The Kingdom is advancing', verse: 'And from the days of John the Baptist until now the kingdom of heaven suffereth violence, and the violent take it by force.', ref: 'Matthew 11:12 · KJV' }),
  thanks: () => ({ id: 'thanks', title: 'Your thanksgiving rises to heaven', verse: '“Your prayers and your alms have come up for a memorial before God.”', ref: 'Acts 10:4 · NKJV' }),
};
const calm = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
function watchScene(tab) { const s = SCENES[tab]?.(); if (s && window.playScene) window.playScene({ ...s, still: calm(), sound: S.sceneSound !== false }); }
// Plays by itself once a day in each tab, never over a prayer that is being timed, and never for someone who has asked for less motion.
let lastTab = '';
function openingScene(tab, inside) {
  const came = tab !== lastTab; lastTab = tab;
  if (inside || !came || !SCENES[tab] || S.scenes === 'off' || S.timer || calm()) return;
  if (S.scenes !== 'always' && S.sceneSeen[tab] === dkey()) return;
  S.sceneSeen[tab] = dkey(); save(); watchScene(tab);
}
const sceneButton = (tab, label) => `<button class="scene-play" data-scene="${tab}" aria-label="${esc(label)}">${PLAY}<span>Watch</span></button>`;
$('#tabbar')?.addEventListener('click', () => window.unlockSceneAudio?.(), { passive: true });
const bindScenes = (v) => $$('[data-scene]', v).forEach((b) => b.onclick = () => {
  window.unlockSceneAudio?.();
  watchScene(b.dataset.scene);
});
function sceneTop(tab, title, lede) {
  const s = SCENES[tab]();
  return `<header class="hero"><img src="scenes/${s.id}.webp" alt="" width="1080" height="800"><div class="hero-text"><h1 class="title">${esc(title)}</h1>${lede ? `<p class="lede">${lede}</p>` : ''}</div>${sceneButton(tab, `Watch the opening scene: ${s.title}`)}</header>`;
}
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
// A prayer counts as recently added for 30 days, then joins the foundational prayers by itself.
// New prayers carry their own `added` date in the content; these are the dates of prayers 14 to 20, by position.
const RECENT_DAYS = 30;
const ADDED = { 14: '2026-12-02', 15: '2026-12-02', 16: '2026-12-17', 17: '2026-12-17', 18: '2026-12-17', 19: '2026-12-28', 20: '2026-12-28' };
const isRecent = (p) => !!p.added && Date.now() - new Date(p.added + 'T00:00') < RECENT_DAYS * 864e5;
function prayersAll() {
  const base = (C.prayers || []).map((p, i) => ({
    ...p, added: p.added || ADDED[i + 1], ref: p.ref || p.verses.map((x) => x.ref).join(' · '), nkjv: true,
    ...(S.prayerEdits[p.id] ? { text: S.prayerEdits[p.id].text, edited: true } : {}),
  }));
  const mine = S.userPrayers.map((p) => ({
    id: p.id, title: p.title || 'My prayer', ref: p.ref || '', text: p.text, mine: true, added: p.added,
    verses: p.ref || p.verse ? [{ ref: p.ref || '', text: p.verse || '' }] : [],
  }));
  return [...base, ...mine];
}
const prayedToday = () => new Set(S.log[dkey()] || []);
function lastPrayed(id) {
  return Object.keys(S.log).sort().reverse().find((d) => S.log[d].includes(id));
}
const updateReady = () => ENC && S.encVersion && ENC.version !== S.encVersion;
function updateBanner() {
  return updateReady() ? `<div class="banner"><p>Your prayers have been updated.</p><button class="btn lamp get-update">Unlock</button></div>` : '';
}
function bindUpdate(v) { $$('.get-update', v).forEach((b) => b.onclick = () => renderGate('update')); }

/* ---------------- Boot & unlock ---------------- */
async function boot() {
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  try { const r = await fetch('content.enc.json', { cache: 'no-cache' }); if (r.ok) ENC = await r.json(); } catch {}
  if (!C) return ENC ? renderGate('first') : renderOffline();
  if (S.lockOnOpen && !unlocked) return renderGate('lock');
  startApp();
}

function gateShell(inner) {
  $('#tabbar').hidden = true; document.body.classList.add('focus'); document.body.classList.remove('praying');
  $('#view').innerHTML = `<div class="gate" id="gate"><div class="sky-stars"></div><div class="sky-lamp"></div><div class="gate-inner">${inner}</div></div>`;
  paintSky($('#gate'));
}
function renderOffline() {
  gateShell(`<h1>Family Altar</h1><p>Connect to the internet once so Family Altar can open your prayers. After that it works offline.</p>
    <button class="btn lamp block" id="retry">Try again</button>`);
  $('#retry').onclick = () => location.reload();
}
function renderGate(mode) {
  const copy = {
    first: 'Enter the family passcode to open your prayers on this phone. You only need to do this once.',
    lock: 'Enter the family passcode to open Family Altar.',
    update: 'Your prayers have been updated. Enter the family passcode to get the new version.',
  }[mode];
  const showTip = mode === 'first' && navigator.standalone === false;
  gateShell(`<h1>Family Altar</h1><p>${copy}</p>
    ${showTip ? `<p class="tip"><strong>Add Family Altar to your Home Screen first.</strong> Tap the Share button in Safari, then <em>Add to Home Screen</em>. Open it from there and enter the passcode, so your prayers are saved in the app.</p>` : ''}
    <form id="unlock" autocomplete="off">
      <input type="password" id="pass" placeholder="Passcode" aria-label="Passcode" autocomplete="current-password" enterkeyhint="go" required>
      <button class="btn lamp block" id="go">Unlock</button>
      <p class="err" id="err" hidden></p>
    </form>
    ${mode === 'update' ? '<button class="btn ghost" id="later">Not now</button>' : ''}`);
  $('#pass').focus();
  if (mode === 'update') $('#later').onclick = () => { unlocked = true; startApp(); };
  $('#unlock').onsubmit = async (e) => {
    e.preventDefault();
    const go = $('#go'), err = $('#err');
    go.disabled = true; go.textContent = 'Unlocking…'; err.hidden = true;
    const enc = mode === 'lock' ? (S.enc || ENC) : ENC;
    try {
      const content = await decrypt(enc, $('#pass').value.trim());
      if (mode !== 'lock') { C = content; S.content = content; S.enc = ENC; S.encVersion = ENC.version; save(); }
      unlocked = true; startApp();
      if (mode === 'update') toast('Your prayers are up to date');
    } catch {
      err.textContent = 'That passcode didn’t open Family Altar. Check it and try again.';
      err.hidden = false; go.disabled = false; go.textContent = 'Unlock'; $('#pass').select();
    }
  };
}
function renderWho() {
  gateShell(`<h1>Who is praying?</h1><p>Choose your name. This phone will greet you by it.</p>
    ${(C.family || []).map((n) => `<button class="btn block who" data-n="${esc(n)}">${esc(n)}</button>`).join('')}`);
  $$('.who').forEach((b) => b.onclick = () => { S.who = b.dataset.n; save(); startApp(); });
}

let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); save(); return; }
  if (S.lockOnOpen && C && hiddenAt && Date.now() - hiddenAt > 2 * 60e3) { unlocked = false; renderGate('lock'); return; }
  tickTimer();
  if (S.timer?.end) keepAwake(true);
  if ($('#sky')) paintSky($('#sky'));
});

function startApp() {
  if (!S.who && C.family?.length) return renderWho();
  document.body.classList.remove('focus');
  $('#tabbar').hidden = false;
  window.onhashchange = route;
  if (!location.hash) location.replace('#/today');
  route();
}

/* ---------------- Router ---------------- */
function route() {
  if (!C || (S.lockOnOpen && !unlocked) || (!S.who && C.family?.length)) return;
  clearTimers();
  const [tab = 'today', id, sub, from] = hashParts();
  const shown = shownPrayerId();
  if (justDone && justDone !== shown) justDone = null;
  const inPrayer = (tab === 'pray' && !!id) || (tab === 'kingdom' && id === 'p');
  document.body.classList.toggle('focus', inPrayer);
  document.body.classList.toggle('praying', !!shown && justDone !== shown);
  $$('#tabbar a').forEach((a) => {
    if (a.dataset.tab === (tab === 'settings' ? 'today' : tab)) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const v = $('#view');
  const views = {
    today: viewToday, settings: viewSettings,
    pray: id === 'new' ? (el) => viewPrayerForm(el, null) : id && sub === 'edit' ? (el) => viewPrayerForm(el, id) : id ? (el) => viewPrayer(el, id) : viewPrayers,
    journal: id === 'new' ? viewNewEntry : id ? (el) => viewEntry(el, id) : viewJournal,
    kingdom: id === 'p' && sub ? (el) => viewKingdomPoint(el, sub, from) : id === 'c' && sub ? (el) => viewKingdomCategory(el, sub) : viewKingdom,
    thanks: viewThanks,
  };
  v.innerHTML = '';
  (views[tab] || viewToday)(v);
  bindScenes(v);
  window.scrollTo(0, 0);
  openingScene(views[tab] ? tab : 'today', !!id);
}
// The prayer or kingdom point whose own screen (with the timer) is showing, if any.
function shownPrayerId() {
  const [tab, id, sub] = hashParts();
  if (tab === 'pray' && id && id !== 'new' && !sub) return id;
  if (tab === 'kingdom' && id === 'p' && sub) return sub;
  return null;
}

/* ---------------- The 5-minute prayer timer ---------------- */
// One timer at a time. A running timer is kept as an end time, so it stays right if the phone sleeps.
const PRAY_MIN = 5, PRAY_MS = PRAY_MIN * 60e3, RING = 150.8;
let audioCtx, wake, justDone = null;
const timerFor = (id) => (S.timer && S.timer.id === id ? S.timer : null);
const leftOf = (t) => Math.min(PRAY_MS, !t ? PRAY_MS : t.end ? Math.max(0, t.end - Date.now()) : t.left);
const fmtLeft = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${pad(s % 60)}`; };
function chime() {
  try {
    audioCtx.resume();
    const t = audioCtx.currentTime;
    [523.25, 783.99, 1046.5].forEach((f, i) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain(), at = t + i * .45;
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(.22, at + .02); g.gain.exponentialRampToValueAtTime(.001, at + 2.4);
      o.connect(g).connect(audioCtx.destination); o.start(at); o.stop(at + 2.5);
    });
  } catch {}
}
async function keepAwake(on) {
  try { if (on) wake = await navigator.wakeLock?.request('screen'); else { await wake?.release(); wake = null; } } catch {}
}
function startTimer(id) {
  const t = timerFor(id);
  if (t && t.end) return;
  window.unlockSceneAudio?.();
  S.timer = { id, end: Date.now() + (t ? leftOf(t) : PRAY_MS) };
  save();
  // Start the sound system on this tap, so the chime is allowed to play later. Sound and
  // keeping the screen on are extras: the timer must run even where a phone refuses them.
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const r = audioCtx.resume(); if (r && r.catch) r.catch(() => {});
  } catch (e) {}
  keepAwake(true);
}
function pauseTimer() {
  const t = S.timer; if (!t?.end) return;
  S.timer = { id: t.id, left: Math.max(0, t.end - Date.now()) }; keepAwake(false); save();
}
function resetTimer() { S.timer = null; keepAwake(false); save(); }
function paintTimer() {
  $$('.t-left').forEach((el) => { el.textContent = fmtLeft(leftOf(timerFor(el.dataset.id))); });
  const pr = $('.ring .prog');
  if (pr) pr.style.strokeDashoffset = RING * leftOf(timerFor(pr.dataset.id)) / PRAY_MS;
}
function tickTimer() {
  const t = S.timer; if (!t || !C) return;
  if (t.end && Date.now() >= t.end) return completeTimer(t.id);
  paintTimer();
}
function completeTimer(id) {
  const day = dkey(); if (!S.log[day]) S.log[day] = [];
  S.log[day].push(id);
  S.timer = null; save(); keepAwake(false);
  if (!document.hidden) {
    if (S.sceneSound !== false) {
      const playEnd = window.playPrayerEndingSound || window.playRejoiceSound;
      if (playEnd) playEnd().then((played) => {
        if (!played && !document.hidden && S.sceneSound !== false) chime();
      });
      else chime();
    }
    celebrate();
  }
  if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  if (shownPrayerId() === id) { justDone = id; route(); return; }
  const [tab, cur, sub] = hashParts();
  if (tab === 'today' || (tab === 'pray' && !cur) || (tab === 'kingdom' && cur !== 'p')) route();
}

/* ---------------- The celebration when a prayer time ends ----------------
   Like an iMessage screen effect: gold sparks burst out, confetti falls through the screen,
   and the declaration rises in the middle. Tap anywhere to close it early. */
function celebrate(big = 'So shall it be', small = 'in Jesus’ name') {
  $('.splash')?.remove();
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const el = document.createElement('div');
  el.className = 'splash'; el.setAttribute('role', 'status');
  el.innerHTML = `<canvas aria-hidden="true"></canvas><div class="splash-text">
    <p class="splash-big">${esc(big)}</p><p class="splash-small">${esc(small)}</p></div>`;
  document.body.append(el);
  const close = () => { if (!el.isConnected || el.classList.contains('out')) return; el.classList.add('out'); setTimeout(() => el.remove(), 550); };
  el.onclick = close;
  setTimeout(close, reduce ? 3200 : 7400);
  if (reduce) return;

  const cv = $('canvas', el), ctx = cv.getContext('2d');
  const dpr = Math.min(2, window.devicePixelRatio || 1), W = innerWidth, H = innerHeight;
  cv.width = W * dpr; cv.height = H * dpr; ctx.scale(dpr, dpr);
  const PAPER = ['#EBC064', '#F5D78A', '#FFFFFF', '#A9B6FF', '#5B6AD0', '#F2A7B8'];
  const parts = [];
  const burst = (x, y, n, power) => {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = power * (0.35 + Math.random() * 0.65);
      parts.push({ k: 'spark', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 1.5, r: 1.2 + Math.random() * 2.4,
        c: i % 4 ? '#F5D78A' : '#FFFFFF', life: 1, fade: 0.007 + Math.random() * 0.009 });
    }
  };
  burst(W / 2, H * 0.42, 110, 11);
  for (let i = 0; i < 150; i++) {
    parts.push({ k: 'paper', x: Math.random() * W, y: -20 - Math.random() * H * 0.9, vx: (Math.random() - 0.5) * 1.6, vy: 2.2 + Math.random() * 2.8,
      w: 6 + Math.random() * 6, h: 9 + Math.random() * 8, rot: Math.random() * 6.3, vr: (Math.random() - 0.5) * 0.28,
      sway: Math.random() * 6.3, c: PAPER[i % PAPER.length], life: 1 });
  }
  setTimeout(() => el.isConnected && burst(W * 0.24, H * 0.26, 60, 8), 650);
  setTimeout(() => el.isConnected && burst(W * 0.78, H * 0.3, 60, 8), 1100);
  const t0 = performance.now();
  const frame = (now) => {
    if (!el.isConnected) return;
    const t = (now - t0) / 1000;
    ctx.clearRect(0, 0, W, H);
    for (const p of parts) {
      if (p.life <= 0) continue;
      if (p.k === 'spark') {
        p.vx *= 0.965; p.vy = p.vy * 0.965 + 0.11; p.x += p.vx; p.y += p.vy; p.life -= p.fade;
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.fillStyle = p.c; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
      } else {
        p.x += p.vx + Math.sin(t * 3 + p.sway) * 0.7; p.y += p.vy; p.rot += p.vr;
        if (t > 3.2) p.life -= 0.03;
        const flip = Math.abs(Math.cos(p.rot * 1.7));   // paper turning over as it falls
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, (-p.h / 2) * flip, p.w, p.h * flip + 0.8);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
setInterval(tickTimer, 500);

/* ---------------- Today ---------------- */
/* ---------------- December: Christmas and our month of laughter ---------------- */
const isFestive = (d = new Date()) => d.getMonth() === 11;
// A string of fairy lights hung in two swags across the top of the sky.
function festiveLights() {
  const N = 17, COLS = ['gold', 'red', 'green', 'white'];
  let bulbs = '';
  for (let i = 0; i < N; i++) {
    const x = 2 + (i / (N - 1)) * 96, swag = ((x - 2) / 96 * 2) % 1;
    const y = 6 + Math.sin(Math.PI * swag) * 16;
    bulbs += `<i class="${COLS[i % 4]}" style="left:${x.toFixed(2)}%;top:${y.toFixed(1)}px;--d:${((i * 0.37) % 2.4).toFixed(2)}s"></i>`;
  }
  return `<div class="sky-lights" aria-hidden="true"><svg viewBox="0 0 100 30" preserveAspectRatio="none">
    <path d="M0 4 Q25 28 50 4 T100 4" /></svg>${bulbs}</div>`;
}
function christmasCard(d = new Date()) {
  const day25 = d.getDate() === 25;
  return `<section class="card xmas" aria-label="Merry Christmas">
    <svg class="xmas-star" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.8l2.9 6.5 7.1.7-5.4 4.7 1.6 7-6.2-3.7-6.2 3.7 1.6-7L2 9l7.1-.7z"/></svg>
    <p class="xmas-title">Merry Christmas</p>
    <p class="xmas-sub">${day25 ? 'Today we celebrate the birth of Jesus' : 'and Season’s Greetings'}</p>
    <svg class="xmas-holly" viewBox="0 0 60 16" aria-hidden="true"><path class="leaf" d="M30 8c-5-6-13-6-19-3 3 1 3 4 1 5 6 2 13 1 18-2zM30 8c5-6 13-6 19-3-3 1-3 4-1 5-6 2-13 1-18-2z"/>
      <circle cx="27" cy="9.5" r="2.4"/><circle cx="33" cy="9.5" r="2.4"/><circle cx="30" cy="5.6" r="2.4"/></svg>
    <p class="xmas-laugh">December is our month of laughter</p>
    <p class="xmas-verse">“Then our mouth was filled with laughter, And our tongue with singing.”</p>
    <p class="xmas-ref">Psalm 126:2 · NKJV</p>
  </section>`;
}

/* ---------------- 2027: the Year of Revolution ----------------
   At the top of Today through January, then further down the page for the rest of the year. */
const isYear = (d = new Date()) => d.getFullYear() === 2027;
const isNewYear = (d = new Date()) => isYear(d) && d.getMonth() === 0 && d.getDate() <= 7;
const yearOnTop = (d = new Date()) => isYear(d) && d.getMonth() === 0;
function yearCard() {
  return `<section class="card year" aria-label="2027, the Year of Revolution">
    <div class="word-img"><img src="scenes/giants.webp" alt="" width="1080" height="800">${sceneButton('year', 'Watch the scene: 2027, the Year of Revolution')}</div>
    <p class="eyebrow">${yearOnTop() ? 'Happy New Year' : 'Our year'}</p>
    <h2 class="year-title">2027, the Year of Revolution</h2>
    <div class="say"><p class="say-who">Caller</p><p>“Praise God! Revolution 2027 is here. My year of things never heard or seen in the name of Jesus Christ.”</p></div>
    <div class="say reply"><p class="say-who">Response</p><p>“A supernatural turnaround is the portion of everyone as we continue to walk in the covenant of Scriptures all through the year and beyond. Amen.”</p></div>
    <button class="btn primary block" id="yearAmen">Amen!</button>
    <p class="year-rise">A year in which we rise as giants that will be a wonder to our world.</p>
    <p class="year-double"><span>Double Favour</span><span>Double Reward</span></p>
  </section>`;
}

// Today's kingdom points: the next one to pray, and how many are done.
function kingdomTodayCard(done) {
  if (!K()) return '';
  const day = kDayToday(), pts = kDayPoints(day);
  const active = S.timer && pts.find((p) => p.id === S.timer.id);
  const next = active || pts.find((p) => !done.has(p.id));
  const n = pts.filter((p) => done.has(p.id)).length;
  return `<section class="card next kcard"><p class="eyebrow">Kingdom advancement · Day ${day} · ${n} of ${pts.length} prayed</p>
    <div class="dots" aria-hidden="true">${pts.map((p) => `<i${done.has(p.id) ? ' class="on"' : ''}></i>`).join('')}</div>
    ${next ? `<span class="pref">${esc(next.cat.short)} · point ${next.n}</span>
      <p class="snip">${esc(next.prayer)}</p>
      <a class="btn primary block" href="#/kingdom/p/${encodeURIComponent(next.id)}/today">${active
        ? `${S.timer.end ? 'Continue praying' : 'Paused'} · <span class="t-left" data-id="${esc(next.id)}">${fmtLeft(leftOf(S.timer))}</span>`
        : `Pray for ${PRAY_MIN} minutes`}</a>`
    : `<h2 class="h3">All of today’s kingdom points prayed</h2>`}
    <a class="link" href="#/kingdom" onclick="S.kingdomTab='today'">See all of today’s points</a>
  </section>`;
}

function viewToday(v) {
  const festive = isFestive();
  const all = prayersAll(), done = prayedToday();
  const active = S.timer && all.find((p) => p.id === S.timer.id);
  const next = active || all.find((p) => !done.has(p.id));
  const n = all.filter((p) => done.has(p.id)).length;
  const days = Object.values(S.log).filter((a) => a.length).length;
  const total = Object.values(S.log).reduce((s, a) => s + a.length, 0);
  v.innerHTML = `
    <header class="sky${festive ? ' festive' : ''}" id="sky">
      <div class="sky-stars"></div><div class="sky-lamp"></div><div class="sky-water"><div class="sky-glint"></div></div>
      ${festive ? festiveLights() : ''}
      <div class="sky-text"><p class="sky-date">${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      <h1 class="sky-greet">${esc(greeting())}</h1></div>
      <a class="icon-btn sky-gear" href="#/settings" aria-label="Settings">${ICON.gear}</a>
    </header>
    <div class="page">
      ${updateBanner()}
      ${festive ? christmasCard() : ''}
      ${yearOnTop() ? yearCard() : ''}
      ${C.word ? `<section class="card word word-pic"><div class="word-img"><img src="scenes/many.webp" alt="" width="1080" height="800">${sceneButton('word', 'Watch the opening scene: Our prophetic word')}</div><p class="eyebrow">Our prophetic word</p>
        <p class="word-text">“${esc(C.word.text)}”</p><p class="ref">${esc(C.word.ref)}</p></section>` : ''}
      ${C.statement?.text ? `<section class="card word"><p class="eyebrow">Our declaration</p>
        <p class="word-text">${esc(C.statement.text)}</p></section>` : ''}
      ${isYear() && !yearOnTop() ? yearCard() : ''}
      <section class="card next"><p class="eyebrow">Today · ${n} of ${all.length} prayed</p>
        <div class="dots" aria-hidden="true">${all.map((p) => `<i${done.has(p.id) ? ' class="on"' : ''}></i>`).join('')}</div>
        ${next ? `<span class="pref">${esc(next.tag || next.ref || 'My prayer')}</span><h2 class="h2">${esc(next.title)}</h2>
          <p class="snip">${esc(next.text)}</p>
          <a class="btn lamp block" href="#/pray/${encodeURIComponent(next.id)}">${active
            ? `${S.timer.end ? 'Continue praying' : 'Paused'} · <span class="t-left" data-id="${esc(next.id)}">${fmtLeft(leftOf(S.timer))}</span>`
            : `Pray for ${PRAY_MIN} minutes`}</a>`
        : `<h2 class="h2">All ${all.length} prayers prayed today</h2>
          <p class="muted">Thank God for today. You can pray any of them again.</p>
          <a class="btn block" href="#/pray">Open prayers</a>`}
      </section>
      ${kingdomTodayCard(done)}
      <a class="btn block" href="#/journal/new">Write in the journal</a>
      <p class="tally">${total ? `On this phone you have prayed ${total} ${total === 1 ? 'time' : 'times'} over ${days} ${days === 1 ? 'day' : 'days'}.` : `Each ${PRAY_MIN} minutes you pray will be counted here.`}</p>
    </div>`;
  if ($('#yearAmen')) $('#yearAmen').onclick = () => { celebrate('Amen!', 'Revolution 2027 is here'); if (S.sceneSound !== false) chime(); };
  paintSky($('#sky'));
  timers.push(setInterval(() => $('#sky') && paintSky($('#sky')), 60e3));
  bindUpdate(v);
}

/* ---------------- Prayers ---------------- */
function viewPrayers(v) {
  const all = prayersAll(), done = prayedToday();
  const n = all.filter((p) => done.has(p.id)).length;
  const numbered = all.map((p, i) => ({ ...p, n: i + 1 }));
  const recent = numbered.filter(isRecent).sort((a, b) => b.added.localeCompare(a.added) || b.n - a.n);
  const foundational = numbered.filter((p) => !isRecent(p));
  const row = (p) => {
      const t = timerFor(p.id), last = lastPrayed(p.id);
      const status = t ? `<div class="meta status live">${t.end ? 'Praying now' : 'Paused'} · <span class="t-left" data-id="${esc(p.id)}">${fmtLeft(leftOf(t))}</span> left</div>`
        : done.has(p.id) ? '<div class="meta status">Prayed today</div>'
        : last ? `<div class="meta">Last prayed ${fmtDate(last + 'T12:00')}</div>`
        : isRecent(p) ? `<div class="meta">Added ${fmtDate(p.added + 'T12:00')}</div>` : '';
      return `<a class="row-link" href="#/pray/${encodeURIComponent(p.id)}"><div class="card">
        <span class="pnum${done.has(p.id) ? ' on' : ''}">${done.has(p.id) ? ICON.tick : p.n}</span>
        <div class="grow"><span class="pref">${esc(p.tag || p.ref || 'My prayer')}</span><h3 class="h3" style="margin:0 0 4px">${esc(p.title)}</h3>
          <p class="snip">${esc(p.text)}</p>${status}</div>${ICON.chev}</div></a>`;
  };
  const section = (title, ps) => (ps.length ? `<h2 class="section-h pgroup"><span>${title}</span><span class="pgroup-n">${ps.length}</span></h2>
    <div class="list">${ps.map(row).join('')}</div>` : '');
  v.innerHTML = sceneTop('pray', 'Prayers', `Open a prayer and pray it for ${PRAY_MIN} minutes. ${n} of ${all.length} prayed today.`) + `<div class="page">
    ${updateBanner()}
    ${section('Recently added', recent)}
    ${section('Foundational prayers', foundational)}
    <a class="btn block" href="#/pray/new" style="margin-top:14px">Add a prayer</a>
  </div>`;
  bindUpdate(v);
}

function ovalHtml(x, ver) {
  const cap = x.ref ? `<figcaption>${ver
    ? `<a href="${bgUrl(x.ref, ver)}" target="_blank" rel="noopener">${esc(x.ref)}</a> <span class="ver">· ${ver}</span>` : esc(x.ref)}</figcaption>` : '';
  return `<figure class="oval${x.text ? '' : ' bare'}">${x.text ? `<blockquote>${esc(x.text)}</blockquote>` : ''}${cap}</figure>`;
}
// A longer verse needs a taller oval, or its first and last lines would touch the curve.
function fitOvals(root) {
  $$('.oval', root).forEach((o) => {
    const h = [...o.children].reduce((s, c) => s + c.getBoundingClientRect().height, 0) + 10;
    const need = Math.ceil(h * 0.23), cur = parseFloat(getComputedStyle(o).paddingTop) || 0;
    if (need > cur) { o.style.paddingTop = need + 'px'; o.style.paddingBottom = need + 'px'; }
  });
}
function dockHtml(id) {
  const t = timerFor(id), state = !t ? 'idle' : t.end ? 'running' : 'paused';
  return `<svg class="ring" viewBox="0 0 56 56" aria-hidden="true"><circle class="track" cx="28" cy="28" r="24"/>
      <circle class="prog" data-id="${esc(id)}" cx="28" cy="28" r="24" transform="rotate(-90 28 28)" stroke-dasharray="${RING}" stroke-dashoffset="${RING * leftOf(t) / PRAY_MS}"/></svg>
    <div class="dock-time"><span class="time t-left" data-id="${esc(id)}" role="timer">${fmtLeft(leftOf(t))}</span>
      <span class="lbl">${state === 'idle' ? `${PRAY_MIN} minutes of prayer` : `${state === 'running' ? 'Praying' : 'Paused'} · <button data-act="reset">Reset</button>`}</span></div>
    <button class="btn${state === 'running' ? '' : ' lamp'}" data-act="${state === 'running' ? 'pause' : 'start'}">${state === 'idle' ? 'Start' : state === 'running' ? 'Pause' : 'Resume'}</button>`;
}
function viewPrayer(v, id) {
  const all = prayersAll(), i = all.findIndex((p) => p.id === id), p = all[i];
  if (!p) { location.hash = '#/pray'; return; }
  if (justDone === id) return viewDone(v, p, all[i + 1]);
  const done = prayedToday().has(id);
  v.innerHTML = `<header class="top"><div class="top-row"><a class="back" href="#/pray">${ICON.back}Prayers</a><span class="count">${i + 1} of ${all.length}</span></div></header>
    <div class="page">
      ${p.verses.map((x) => ovalHtml(x, p.nkjv ? 'NKJV' : null)).join('')}
      ${p.readAll ? `<a class="link read-all" href="${bgUrl(p.readAll)}" target="_blank" rel="noopener">Read all of ${esc(p.readAll)} (NKJV)</a>` : ''}
      <h1 class="pray-title">${esc(p.title)}</h1>
      ${p.tag ? `<p class="pref">${esc(p.tag)}</p>` : ''}
      ${p.note ? `<p class="pray-note">${esc(p.note)}</p>` : ''}
      <p class="pray-text">${esc(p.text)}</p>
      <div class="pray-meta">${done ? `<span class="done-chip">${ICON.tick}Prayed today</span>` : '<span></span>'}
        <a class="link" href="#/pray/${encodeURIComponent(id)}/edit">Edit prayer</a></div>
      <div class="dock" id="dock">${dockHtml(id)}</div>
    </div>`;
  fitOvals(v);
  bindDock(id);
}
function bindDock(id) {
  let lastTap = 0;
  $('#dock').onclick = (e) => {
    const btn = e.target.closest('[data-act]'); if (!btn) return;
    // A double tap must not start and then pause straight away: Pause appears where Start was.
    if (Date.now() - lastTap < 900) return;
    lastTap = Date.now();
    const act = btn.dataset.act;
    try {
      if (act === 'start') startTimer(id);
      if (act === 'pause') pauseTimer();
      if (act === 'reset') resetTimer();
    } catch (err) { toast(`The timer hit a problem: ${err && err.message ? err.message : err}`); }
    $('#dock').innerHTML = dockHtml(id);
  };
}
// After the timer: write a note, then go back, to Today, or on to the next prayer.
function viewDone(v, p, next, o = {}) {
  const back = o.back || '#/pray', backLabel = o.backLabel || 'Back to prayers';
  const nextHref = o.nextHref || (next && `#/pray/${encodeURIComponent(next.id)}`);
  const nextLabel = o.nextLabel || (next && `Next prayer: ${next.ref || next.title}`);
  const journalTitle = o.journalTitle || (p.ref ? `${p.title} · ${p.ref}` : p.title);
  v.innerHTML = `<div class="flow done"><div class="glow"></div>
    <h2>Amen.</h2>
    <p class="lede">You prayed for ${PRAY_MIN} minutes${o.over ? ` over ${esc(o.over)}` : p.ref ? ` over ${esc(p.ref)}` : ''}.</p>
    <label class="field"><span>Anything you prayed or sensed? (optional)</span>
      <textarea id="note" class="short" placeholder="It will be kept in your journal."></textarea></label>
    <div class="flow-nav"><button class="btn primary" data-go="${back}">${esc(backLabel)}</button><button class="btn" data-go="#/today">Go to Today</button></div>
    ${nextHref ? `<button class="btn ghost block" data-go="${nextHref}" style="margin-top:8px">${esc(nextLabel)}</button>` : ''}
  </div>`;
  $$('[data-go]', v).forEach((b) => b.onclick = () => {
    const note = $('#note').value.trim();
    if (note) { addJournal({ type: 'prayer', title: journalTitle, fields: [{ label: 'What I prayed or sensed', text: note }] }); save(); toast('Saved to your journal'); }
    justDone = null; location.hash = b.dataset.go;
  });
}

/* ---------------- Thanksgiving ----------------
   The official Shiloh 2026 recordings from Living Faith Church Worldwide (youtube.com/@lfcww).
   `praise` lists where the singing and dancing is, as [seconds into the video, label]. The times
   come from YouTube's own section headings for each recording and the stretches its transcript
   marks as music. Victory Celebration Night has no transcript, so it has no markers. */
const SHILOH = {
  title: 'Shiloh 2026: Far Above', where: 'Faith Tabernacle, Canaanland, Ota',
  days: [
    { day: 1, date: 'Tuesday 8 December', sessions: [{ name: 'Opening Night Session', id: '9Pq2UjWVQ2k', len: '2 hr 53 min',
      praise: [[339, 'Praise & worship'], [1602, 'Shiloh hymn'], [2313, 'Musical ministrations'], [4310, 'Offering & praise']] }] },
    { day: 2, date: 'Wednesday 9 December', sessions: [
      { name: 'Shiloh Prayer Hour', id: 'GE1hJr8mm28', len: '1 hr 8 min',
        praise: [[326, 'Praise & worship'], [1740, 'Singing'], [2160, 'Singing'], [3025, 'Thanksgiving & celebration']] },
      { name: 'Hour of Visitation', id: 'FuxQdHup0hA', len: '4 hr 6 min',
        praise: [[360, 'Praise & worship'], [1438, 'Congregational hymn'], [4260, 'Singing'], [8520, 'Singing']] },
      { name: 'Encounter Night', id: 'mTx-TunVqKE', len: '2 hr 37 min',
        praise: [[457, 'Choir'], [676, 'Extended worship'], [1730, 'Hymn'], [2392, 'Choir & high praise'], [4384, 'High praise']] }] },
    { day: 3, date: 'Thursday 10 December', sessions: [
      { name: 'Shiloh Prayer Hour', id: '_xwS1cKdtSw', len: '1 hr 2 min',
        praise: [[351, 'Praise & worship'], [1680, 'Singing'], [2640, 'Singing'], [3337, 'Closing worship']] },
      { name: 'Hour of Visitation', id: 'aCwU--CmQ7s', len: '3 hr 39 min',
        praise: [[209, 'Choir'], [426, 'Thanksgiving & worship'], [1380, 'Hymn'], [4140, 'Singing'], [8156, 'Choir']] },
      { name: 'Encounter Night', id: 'j07tkaBVUSc', len: '2 hr 44 min',
        praise: [[456, 'Choir & praise'], [1763, 'Hymns'], [2470, 'Worship'], [4360, 'Special music']] }] },
    { day: 4, date: 'Friday 11 December', sessions: [
      { name: 'Early morning session', id: 'sQYW1cdmQu8', len: '1 hr 4 min',
        praise: [[295, 'Worship & choir'], [1500, 'Singing'], [2340, 'Singing'], [3240, 'Singing']] },
      { name: 'Hour of Visitation', id: 'YEEg_thSRnU', len: '3 hr 28 min',
        praise: [[402, 'Praise & worship'], [1582, 'Hymn'], [4347, 'Praise'], [5644, 'Praise & worship']] },
      { name: 'Victory Celebration Night', id: 'T7wAkg4aTjE', len: '2 hr 46 min', note: 'The whole night is praise and celebration' }] },
    { day: 5, date: 'Saturday 12 December', sessions: [{ name: 'Impartation Service', id: 'XytSMvo4Kak', len: '5 hr 24 min',
      praise: [[60, 'Opening worship'], [1628, 'Hymn'], [2293, 'Choir'], [4062, 'Praise']] }] },
    { day: 6, date: 'Sunday 13 December', sessions: [{ name: 'Thanksgiving Service', id: 'QjQY33X_AN0', len: '6 hr 43 min',
      praise: [[420, 'Opening praise'], [1038, 'Hymn'], [2385, 'Thanksgiving offering'], [2620, 'Choir & praise'], [6720, '2nd service praise'],
        [10231, '3rd service choir & praise'], [13500, 'Praise & dance'], [16020, 'Praise & dance'], [18300, 'Praise & dance'], [21300, 'Final celebration']] }] },
  ],
};
const ytUrl = (id, at) => `https://www.youtube.com/watch?v=${encodeURIComponent(id)}${at ? `&t=${at}s` : ''}`;
const clock = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}` : `${Math.floor(s / 60)}`) + `:${pad(s % 60)}`;
// One tap on a chip opens the recording straight at that song.
function praiseChips(s) {
  if (!s.praise?.length) return s.note ? `<p class="tnote">${esc(s.note)}</p>` : '';
  return `<div class="tchips" role="list" aria-label="Singing and dancing in ${esc(s.name)}">${s.praise.map(([at, label]) =>
    `<a class="tchip" role="listitem" href="${ytUrl(s.id, at)}" target="_blank" rel="noopener">${PLAY}<b>${clock(at)}</b> ${esc(label)}</a>`).join('')}</div>`;
}
const ytThumb = (id, size = 'mqdefault') => `https://i.ytimg.com/vi/${encodeURIComponent(id)}/${size}.jpg`;
const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>';
function viewThanks(v) {
  const sunday = SHILOH.days[SHILOH.days.length - 1], final = sunday.sessions[0];
  const earlier = SHILOH.days.slice(0, -1);
  v.innerHTML = sceneTop('thanks', 'Thanksgiving') + `<div class="page">
    <figure class="kbasis"><blockquote>Enter into His gates with thanksgiving, And into His courts with praise. Be thankful to Him, and bless His name.</blockquote>
      <figcaption>Psalm 100:4 · NKJV</figcaption></figure>

    <div class="tfeature">
      <a class="tfeature-link" href="${ytUrl(final.id)}" target="_blank" rel="noopener">
        <span class="tthumb big"><img src="${ytThumb(final.id, 'hqdefault')}" alt="" loading="lazy"><span class="tplay">${PLAY}</span></span>
        <span class="tbody"><span class="pref">Final day · Day ${sunday.day} · ${esc(sunday.date)}</span>
          <span class="h2">Sunday ${esc(final.name)}</span>
          <span class="meta">${esc(SHILOH.title)} · ${esc(final.len)} · Watch on YouTube</span></span>
      </a>
      <p class="tchips-h">Go straight to the singing and dancing</p>
      ${praiseChips(final)}
    </div>

    <h2 class="section-h">${esc(SHILOH.title)} · worship sessions</h2>
    <p class="lede tlede">Tap a time to open that session right where the singing starts.</p>
    ${earlier.map((d) => `<div class="tday"><p class="tday-h"><span>Day ${d.day}</span> ${esc(d.date)}</p>
      ${d.sessions.map((s) => `<div class="tsession"><a class="trow" href="${ytUrl(s.id)}" target="_blank" rel="noopener">
        <span class="tthumb"><img src="${ytThumb(s.id)}" alt="" loading="lazy"><span class="tplay">${PLAY}</span></span>
        <span class="tbody"><span class="h3">${esc(s.name)}</span><span class="meta">${esc(s.len)} · from the start</span></span></a>
        ${praiseChips(s)}</div>`).join('')}</div>`).join('')}

    <a class="btn block" href="#/journal/new" style="margin-top:18px">Write what I’m thankful for</a>
    <p class="tally">Official recordings from Living Faith Church Worldwide on YouTube · ${esc(SHILOH.where)}</p>
  </div>`;
}

/* ---------------- Kingdom Advancement Prayers ----------------
   230 points in 8 categories from the church's intercessory guide (KJV). On day N of the month
   the family prays point N of every category; the 31st starts the rotation again at day 1. */
const K = () => C.kingdom || null;
const kPoints = () => (K() ? K().categories.flatMap((c) => c.points.map((p) => ({ ...p, cat: c }))) : []);
const kPoint = (id) => kPoints().find((p) => p.id === id);
const kDayToday = () => ((new Date().getDate() - 1) % 30) + 1;
const kDayPoints = (day) => (K() ? (K().days[day - 1] || []).map(kPoint).filter(Boolean) : []);
const LONG_VERSE = 420;   // longer passages read better in a panel than squeezed into an oval
function kVerseHtml(x) {
  if (!x?.text) return '';
  if (x.text.length <= LONG_VERSE) return ovalHtml(x, 'KJV');
  return `<figure class="kpanel"><blockquote>${esc(x.text)}</blockquote>
    <figcaption><a href="${bgUrl(x.ref, 'KJV')}" target="_blank" rel="noopener">${esc(x.ref)}</a> <span class="ver">· KJV</span></figcaption></figure>`;
}
function kRow(p, href, label, done) {
  const t = timerFor(p.id);
  const status = t ? `<div class="meta status live">${t.end ? 'Praying now' : 'Paused'} · <span class="t-left" data-id="${esc(p.id)}">${fmtLeft(leftOf(t))}</span> left</div>`
    : done ? '<div class="meta status">Prayed today</div>' : '';
  return `<a class="row-link" href="${href}"><div class="card">
    <span class="pnum${done ? ' on' : ''}">${done ? ICON.tick : p.n}</span>
    <div class="grow"><span class="pref">${esc(label)}</span><p class="snip ksnip">${esc(p.prayer)}</p>${status}</div>${ICON.chev}</div></a>`;
}
function kNeedsUpdate(v, title) {
  v.innerHTML = pageTop(title) + `<div class="page">${updateBanner() || '<div class="empty"><h2 class="h3">The Kingdom prayers aren’t on this phone yet</h2><p>Close Family Altar, open it again while online, then unlock the update.</p></div>'}</div>`;
  bindUpdate(v);
}
function viewKingdom(v) {
  if (!K()) return kNeedsUpdate(v, 'Kingdom');
  const tab = S.kingdomTab === 'categories' ? 'categories' : 'today';
  const done = prayedToday();
  let body;
  if (tab === 'today') {
    // The day being viewed is remembered only for today, so tomorrow opens on tomorrow's points.
    let saved = null; try { saved = (sessionStorage.getItem('kDay') || '').split('|'); } catch {}
    const today = kDayToday(), day = saved && saved[0] === dkey() ? Math.min(30, Math.max(1, +saved[1] || today)) : today;
    const pts = kDayPoints(day), n = pts.filter((p) => done.has(p.id)).length;
    body = `<div class="kday"><button class="icon-btn" data-day="${day - 1}" aria-label="Previous day"${day <= 1 ? ' disabled' : ''}>${ICON.back}</button>
        <div class="kday-mid"><span class="kday-n">Day ${day}</span><span class="meta">${day === today ? `Today · ${n} of ${pts.length} prayed` : `${pts.length} points`}</span></div>
        <button class="icon-btn kday-next" data-day="${day + 1}" aria-label="Next day"${day >= 30 ? ' disabled' : ''}>${ICON.back}</button></div>
      ${day !== today ? `<button class="link kday-today" data-day="${today}">Back to today, day ${today}</button>` : ''}
      <div class="list">${pts.map((p) => kRow(p, `#/kingdom/p/${encodeURIComponent(p.id)}/today`, p.cat.short, done.has(p.id))).join('')}</div>`;
  } else {
    body = `<div class="list">${K().categories.map((c) => {
      const prayed = c.points.filter((p) => done.has(p.id)).length;
      return `<a class="row-link" href="#/kingdom/c/${encodeURIComponent(c.id)}"><div class="card"><div class="grow">
        <span class="pref">${c.points.length} points${c.epigraph ? ` · ${esc(c.epigraph.ref)}` : ''}</span>
        <h2 class="h3" style="margin:0">${esc(c.title)}</h2>${prayed ? `<div class="meta status">${prayed} prayed today</div>` : ''}</div>${ICON.chev}</div></a>`;
    }).join('')}</div>`;
  }
  v.innerHTML = sceneTop('kingdom', 'Kingdom') + `<div class="page">
    ${updateBanner()}
    <figure class="kbasis"><blockquote>${esc(K().basis.text)}</blockquote><figcaption>${esc(K().basis.ref)} · KJV</figcaption></figure>
    <div class="seg kseg" role="group" aria-label="View"><button data-t="today" aria-pressed="${tab === 'today'}">Day by day</button><button data-t="categories" aria-pressed="${tab === 'categories'}">All categories</button></div>
    ${body}
    <p class="tally">${esc(K().title)} · ${esc(K().source)}</p>
  </div>`;
  $$('.kseg button', v).forEach((b) => b.onclick = () => { S.kingdomTab = b.dataset.t; save(); route(); });
  $$('[data-day]', v).forEach((b) => b.onclick = () => { try { sessionStorage.setItem('kDay', `${dkey()}|${b.dataset.day}`); } catch {} route(); });
  bindUpdate(v);
}
function viewKingdomCategory(v, cid) {
  if (!K()) return kNeedsUpdate(v, 'Kingdom');
  const c = K().categories.find((x) => x.id === cid);
  if (!c) { location.hash = '#/kingdom'; return; }
  const done = prayedToday(), today = kDayToday();
  v.innerHTML = pageTop(c.title, { back: '#/kingdom', backLabel: 'Kingdom' }) + `<div class="page">
    ${c.epigraph ? kVerseHtml(c.epigraph) : ''}
    <p class="lede">Today is day ${today}: point ${today} of each category is today’s.</p>
    <div class="list">${c.points.map((p) => kRow(p, `#/kingdom/p/${encodeURIComponent(p.id)}`, p.n === today ? `Point ${p.n} · today` : `Point ${p.n}`, done.has(p.id))).join('')}</div>
  </div>`;
  fitOvals(v);
}
function viewKingdomPoint(v, pid, from) {
  if (!K()) return kNeedsUpdate(v, 'Kingdom');
  const p = kPoint(pid);
  if (!p) { location.hash = '#/kingdom'; return; }
  const fromToday = from === 'today';
  const back = fromToday ? '#/kingdom' : `#/kingdom/c/${encodeURIComponent(p.cat.id)}`;
  const dayList = kDayPoints(p.n > 30 ? 30 : p.n);
  const next = fromToday ? dayList[dayList.findIndex((x) => x.id === pid) + 1] : p.cat.points.find((x) => x.n === p.n + 1);
  if (justDone === pid) {
    return viewDone(v, { title: p.cat.title, ref: p.scripture?.ref }, null, {
      back, backLabel: fromToday ? 'Back to Kingdom' : `Back to ${p.cat.short}`, over: `${p.cat.short}, point ${p.n}`,
      journalTitle: `${p.cat.title} · point ${p.n}`,
      nextHref: next && `#/kingdom/p/${encodeURIComponent(next.id)}${fromToday ? '/today' : ''}`,
      nextLabel: next && (fromToday ? `Next for today: ${next.cat.short}` : `Next: point ${next.n}`),
    });
  }
  const done = prayedToday().has(pid);
  v.innerHTML = `<header class="top"><div class="top-row"><a class="back" href="${back}">${ICON.back}${fromToday ? 'Kingdom' : esc(p.cat.short)}</a>
      <span class="count">Point ${p.n} of ${p.cat.points.length}</span></div></header>
    <div class="page">
      ${kVerseHtml(p.scripture)}
      ${p.scripture?.added ? '<p class="small muted kadded">The guide gives no scripture for this point. This verse was added.</p>' : ''}
      <p class="pref">${esc(p.cat.title)}</p>
      <p class="pray-text">${esc(p.prayer)}</p>
      ${p.supporting?.length ? `<h2 class="section-h">Supporting scriptures</h2>
        ${p.supporting.map((s) => `<div class="ksup"><p>${esc(s.text)}</p><a class="ref" href="${bgUrl(s.ref, 'KJV')}" target="_blank" rel="noopener">${esc(s.ref)} · KJV</a></div>`).join('')}` : ''}
      <div class="pray-meta">${done ? `<span class="done-chip">${ICON.tick}Prayed today</span>` : '<span></span>'}</div>
      <div class="dock" id="dock">${dockHtml(pid)}</div>
    </div>`;
  fitOvals(v);
  bindDock(pid);
}
function viewPrayerForm(v, id) {
  const p = id ? prayersAll().find((x) => x.id === id) : null;
  if (id && !p) { location.hash = '#/pray'; return; }
  const builtIn = p && !p.mine, own = p?.mine ? S.userPrayers.find((x) => x.id === id) : null;
  v.innerHTML = pageTop(p ? 'Edit prayer' : 'Add a prayer', { back: p ? `#/pray/${encodeURIComponent(id)}` : '#/pray', lede: builtIn ? esc(`${p.title} · ${p.ref}`) : '' }) + `<div class="page">
    ${builtIn ? '' : `<label class="field"><span>Title (optional)</span><input type="text" id="fTitle" value="${esc(own?.title || '')}" placeholder="For example, Thanksgiving"></label>
    <label class="field"><span>Scripture (optional)</span><input type="text" id="fRef" value="${esc(own?.ref || '')}" placeholder="For example, Isaiah 43:19"></label>
    <label class="field"><span>Words of the scripture (optional)</span><textarea id="fVerse" class="short" placeholder="Type or paste the verse to show it in the oval">${esc(own?.verse || '')}</textarea></label>`}
    <label class="field"><span>Prayer</span><textarea id="fText" placeholder="Father in the name of Jesus…">${esc(p?.text || '')}</textarea></label>
    <button class="btn primary block" id="fSave">Save prayer</button>
    ${builtIn && p.edited ? '<button class="btn ghost block" id="fRestore" style="margin-top:8px">Restore the original prayer</button>' : ''}
    ${own ? '<button class="btn ember block" id="fDel" style="margin-top:10px">Delete prayer</button>' : ''}
  </div>`;
  $('#fSave').onclick = () => {
    const text = $('#fText').value.trim();
    if (!text) { toast('Write the prayer first, then save.'); return; }
    let goId = id;
    if (builtIn) S.prayerEdits[id] = { text };
    else {
      const data = { title: $('#fTitle').value.trim(), ref: $('#fRef').value.trim(), verse: $('#fVerse').value.trim(), text };
      if (own) Object.assign(own, data); else { goId = 'u-' + uid(); S.userPrayers.push({ id: goId, added: dkey(), ...data }); }
    }
    save(); location.hash = `#/pray/${encodeURIComponent(goId)}`; toast('Prayer saved');
  };
  if ($('#fRestore')) $('#fRestore').onclick = () => { delete S.prayerEdits[id]; save(); location.hash = `#/pray/${encodeURIComponent(id)}`; toast('Original prayer restored'); };
  if ($('#fDel')) $('#fDel').onclick = () => {
    if (!confirm('Delete this prayer? This can’t be undone.')) return;
    S.userPrayers = S.userPrayers.filter((x) => x.id !== id); if (S.timer?.id === id) S.timer = null;
    save(); location.hash = '#/pray'; toast('Prayer deleted');
  };
}

/* ---------------- Journal ---------------- */
const typeLabel = (e) => (e.type === 'prayer' ? 'Prayer' : 'Journal');
function viewJournal(v) {
  const groups = {};
  for (const e of S.journal) { const m = fmtDate(e.date, { month: 'long', year: 'numeric' }); (groups[m] = groups[m] || []).push(e); }
  v.innerHTML = pageTop('Journal', { right: '<a class="btn primary" href="#/journal/new" style="min-height:38px;padding:0 14px">New entry</a>' }) + `<div class="page">
    ${S.journal.length ? Object.entries(groups).map(([m, es]) => `<h2 class="section-h">${esc(m)}</h2><div class="list">${es.map((e) => {
      const snip = e.fields?.map((f) => f.text).join(' · ') || '';
      return `<a class="row-link" href="#/journal/${e.id}"><div class="card entry"><div class="grow">
        <span class="type">${esc(typeLabel(e))}</span><h3 class="h3" style="margin:2px 0 0">${esc(e.title || 'Untitled')}</h3>
        ${snip ? `<p class="snip">${esc(snip)}</p>` : ''}<div class="meta">${fmtDate(e.date)} · ${fmtTime(e.date)}</div></div>${ICON.chev}</div></a>`;
    }).join('')}</div>`).join('')
    : `<div class="empty"><h2 class="h3">Your journal is empty</h2><p>Write what God is saying, testimonies and answers to prayer. It is kept on this phone only.</p>
       <a class="btn primary" href="#/journal/new">Write your first entry</a></div>`}
  </div>`;
}
function viewNewEntry(v) {
  const dr = S.drafts.note || { title: '', text: '' };
  v.innerHTML = pageTop('New entry', { back: '#/journal' }) + `<div class="page">
    <label class="field"><span>Title (optional)</span><input type="text" id="nt" value="${esc(dr.title)}" placeholder="For example, A testimony"></label>
    <label class="field"><span>Entry</span><textarea id="nx" class="tall" placeholder="Write freely…">${esc(dr.text)}</textarea></label>
    <button class="btn primary block" id="ns">Save entry</button></div>`;
  const keep = () => { S.drafts.note = { title: $('#nt').value, text: $('#nx').value }; saveSoon(); };
  $('#nt').oninput = keep; $('#nx').oninput = keep;
  $('#ns').onclick = () => {
    const text = $('#nx').value.trim();
    if (!text) { toast('Write something first, then save.'); return; }
    addJournal({ type: 'note', title: $('#nt').value.trim() || fmtDate(new Date().toISOString(), { weekday: 'long', day: 'numeric', month: 'long' }), fields: [{ label: '', text }] });
    delete S.drafts.note; save(); location.hash = '#/journal'; toast('Entry saved');
  };
}
function viewEntry(v, id) {
  const e = S.journal.find((x) => x.id === id);
  if (!e) { location.hash = '#/journal'; return; }
  v.innerHTML = pageTop('', { back: '#/journal' }) + `<div class="page entry">
    <span class="type">${esc(typeLabel(e))}</span><h1 class="title">${esc(e.title || 'Untitled')}</h1>
    <p class="muted" style="margin:0 0 22px">${fmtDate(e.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · ${fmtTime(e.date)}</p>
    ${(e.fields || []).map((f) => `<div class="entry-field">${f.label ? `<h3>${esc(f.label)}</h3>` : ''}<p>${esc(f.text)}</p></div>`).join('') || '<p class="muted">Nothing was written for this entry.</p>'}
    <button class="btn ember block" id="del" style="margin-top:20px">Delete entry</button></div>`;
  $('#del').onclick = () => {
    if (!confirm('Delete this journal entry? This can’t be undone.')) return;
    S.journal = S.journal.filter((x) => x.id !== id); save(); location.hash = '#/journal'; toast('Entry deleted');
  };
}

/* ---------------- Settings ---------------- */
function ics() {
  const now = new Date();
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const ymd = `${tomorrow.getFullYear()}${pad(tomorrow.getMonth() + 1)}${pad(tomorrow.getDate())}`;
  const app = location.href.split('#')[0];
  const icsText = (s) => s.replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1');
  const ev = (key, label, line) => {
    const r = S.reminders[key]; if (!r.on) return '';
    label = icsText(label); line = icsText(line);
    return ['BEGIN:VEVENT', `UID:familyaltar-${key}-${stamp}@familyaltar`, `DTSTAMP:${stamp}`,
      `DTSTART:${ymd}T${r.time.replace(':', '')}00`, 'DURATION:PT10M', 'RRULE:FREQ=DAILY',
      `SUMMARY:${label}`, `DESCRIPTION:${line} Open Family Altar: ${app}`, `URL:${app}`,
      'BEGIN:VALARM', 'TRIGGER:PT0M', 'ACTION:DISPLAY', `DESCRIPTION:${label}`, 'END:VALARM', 'END:VEVENT'].join('\r\n') + '\r\n';
  };
  return 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Family Altar//EN\r\nCALSCALE:GREGORIAN\r\n'
    + ev('morning', 'Family Altar: morning prayer', 'Time to pray.')
    + ev('evening', 'Family Altar: evening prayer', 'Time to pray.')
    + 'END:VCALENDAR\r\n';
}
function viewSettings(v) {
  const r = S.reminders;
  v.innerHTML = pageTop('Settings', { back: '#/today' }) + `<div class="page">
    ${C.family?.length ? `<h2 class="section-h">Who is praying on this phone</h2>
    <div class="seg" id="whoSeg" role="group" aria-label="Who is praying">${C.family.map((n) => `<button data-n="${esc(n)}" aria-pressed="${S.who === n}">${esc(n)}</button>`).join('')}</div>` : ''}

    <h2 class="section-h">Appearance</h2>
    <div class="seg" id="themeSeg" role="group" aria-label="Appearance">${[['light', 'Bright'], ['dark', 'Dark'], ['auto', 'Match my phone']].map(([k, label]) =>
      `<button data-theme="${k}" aria-pressed="${(S.theme || 'light') === k}">${label}</button>`).join('')}</div>

    <h2 class="section-h">Opening scenes</h2>
    <div class="seg" id="sceneSeg" role="group" aria-label="Opening scenes">${[['daily', 'Once a day'], ['always', 'Every time'], ['off', 'Off']].map(([k, label]) =>
      `<button data-k="${k}" aria-pressed="${S.scenes === k}">${label}</button>`).join('')}</div>
    <p class="small muted" style="margin:8px 4px 0">You can always tap Watch on a picture to see its scene again.</p>

    <h2 class="section-h">Scene &amp; celebration sound</h2>
    <div class="seg" id="soundSeg" role="group" aria-label="Scene &amp; celebration sound">
      <button data-sound="on" aria-pressed="${S.sceneSound !== false}">On</button>
      <button data-sound="off" aria-pressed="${S.sceneSound === false}">Muted</button>
    </div>

    <h2 class="section-h">Daily reminders to pray</h2>
    <div class="card">
      ${['morning', 'evening'].map((k) => `<div class="switch" style="margin-bottom:10px"><label for="on-${k}" style="flex:1">${k === 'morning' ? 'Morning prayer' : 'Evening prayer'}</label>
        <input type="time" id="t-${k}" value="${r[k].time}" style="width:auto;padding:8px 10px" aria-label="${k} time">
        <input type="checkbox" id="on-${k}"${r[k].on ? ' checked' : ''}></div>`).join('')}
      <button class="btn primary block" id="ics" style="margin-top:6px">Add reminders to Calendar</button>
      <p class="small muted" style="margin:10px 0 0">Open the file and tap <strong>Add All</strong>. Your iPhone Calendar will then remind you every day. If you change the times, delete the old Family Altar events in Calendar and add the new ones.</p>
    </div>

    <h2 class="section-h">Privacy</h2>
    <div class="card">
      <label class="switch"><span>Ask for the passcode when I open Family Altar</span><input type="checkbox" id="lock"${S.lockOnOpen ? ' checked' : ''}></label>
      <p class="small muted" style="margin:8px 0 0">Your journal and prayer history are stored only on this phone. Nothing you write is sent anywhere, so each phone keeps its own.</p>
    </div>

    <h2 class="section-h">Backup</h2>
    <div class="card">
      <p class="small muted">Save a copy of your journal, prayer history and the prayers you added. Keep it somewhere private, like your iCloud Drive.</p>
      <div class="btn-row" style="margin-top:0"><button class="btn" id="exp">Save a backup</button><label class="btn" for="imp">Restore a backup</label></div>
      <input type="file" id="imp" accept="application/json,.json" hidden>
    </div>

    <h2 class="section-h">About the scripture</h2>
    <div class="card"><p class="small">The Kingdom Advancement Prayers come from the Winners’ Chapel Intercessory Prayer Guidelines. Their scriptures are from the King James Version, which is in the public domain.</p><p class="small" style="margin:0">Scripture in the family prayers is taken from the New King James Version®. Copyright © 1982 by Thomas Nelson. Used by permission. All rights reserved.</p></div>

    <h2 class="section-h">Start again</h2>
    <div class="card"><button class="btn ember block" id="wipe">Remove everything from this phone</button></div>
    <p class="tally">Family Altar version ${BUILD}</p>
  </div>`;

  $$('#whoSeg button', v).forEach((b) => b.onclick = () => { S.who = b.dataset.n; save(); route(); toast(`This phone now greets ${S.who}`); });
  $$('#themeSeg button', v).forEach((b) => b.onclick = () => { S.theme = b.dataset.theme; save(); applyTheme(); route(); });
  $$('#sceneSeg button', v).forEach((b) => b.onclick = () => { S.scenes = b.dataset.k; save(); route(); });
  $$('#soundSeg button', v).forEach((b) => b.onclick = () => {
    S.sceneSound = b.dataset.sound === 'on';
    if (S.sceneSound) window.unlockSceneAudio?.();
    save();
    $$('#soundSeg button', v).forEach((item) => item.setAttribute('aria-pressed', String(item === b)));
  });
  for (const k of ['morning', 'evening']) {
    $('#t-' + k).onchange = (e) => { r[k].time = e.target.value || r[k].time; save(); };
    $('#on-' + k).onchange = (e) => { r[k].on = e.target.checked; save(); };
  }
  $('#ics').onclick = () => {
    if (!r.morning.on && !r.evening.on) { toast('Turn on at least one reminder first.'); return; }
    download('Family Altar reminders.ics', ics(), 'text/calendar');
  };
  $('#lock').onchange = (e) => { S.lockOnOpen = e.target.checked; unlocked = true; save(); toast(e.target.checked ? 'Family Altar will ask for the passcode' : 'Passcode lock turned off'); };
  $('#exp').onclick = () => {
    const { content, enc, ...mine } = S;
    download(`Family Altar backup ${dkey()}.json`, JSON.stringify({ altarBackup: 1, saved: new Date().toISOString(), data: mine }, null, 1), 'application/json');
  };
  $('#imp').onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const b = JSON.parse(await file.text());
      if (!b.altarBackup || !b.data) throw new Error();
      if (!confirm(`Restore the backup from ${fmtDate(b.saved)}? It will replace the journal and prayer history on this phone.`)) return;
      Object.assign(S, b.data); save(); toast('Backup restored'); location.hash = '#/today';
    } catch { toast('That file isn’t a Family Altar backup. Choose a file saved from Family Altar.'); }
  };
  $('#wipe').onclick = () => {
    if (!confirm('Remove all Family Altar data from this phone, including the journal? This can’t be undone. Save a backup first if you want to keep it.')) return;
    wiped = true; localStorage.removeItem(STORE); location.replace(location.pathname);
  };
}

boot();
