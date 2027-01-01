/* Family Altar | plays an opening scene over the app. The art loads only when a scene is first played, and is let go afterwards.
   playScene({ id, title, verse, ref, still, sound }) settles when the scene has closed. */
window.playScene = (() => {
  const TEXT_AT = { many: 11.2, free: 6.7, kingdom: 6.2, thanks: 5.4, giants: 7.1 }, SKY = { many: '#A5669A, #F6A05C', free: '#2A2F6C, #7A5088', kingdom: '#3A3372, #A0658A', thanks: '#B98BA8, #FFB374', giants: '#1B2566, #A7739C' };
  const script = (src) => new Promise((ok, no) => { if (document.querySelector(`script[src="${src}"]`)) return ok(); const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => { s.remove(); no(Error(src)); }; document.head.append(s); });
  const picture = async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw Error(url);
    const b = await response.blob();
    try { return await createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }); }
    catch {
      const i = new Image(); i.src = URL.createObjectURL(b);
      try { await i.decode(); return i; } finally { URL.revokeObjectURL(i.src); }
    }
  };
  const load = async (canvas) => {
    const [, , pack, sheet, colorSheet] = await Promise.all([
      script('scenes/ci-gl.js'), script('scenes/altar-scenes.js'),
      fetch('scenes/altar.bin').then((r) => { if (!r.ok) throw Error('altar.bin'); return r.arrayBuffer(); }),
      picture('scenes/figures.webp'), picture('scenes/figures-col.webp').catch(() => null),
    ]);
    return window.createAltarScenes(canvas, new Uint8Array(pack), sheet, colorSheet);
  };

  // Safari grants playback to a particular element. Prime it on a real gesture
  // with 10 ms of silent PCM, then reuse it for both scenes and the timer.
  const silent = 'data:audio/wav;base64,UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==';
  let audio, unlocked = false, priming = false, muteScene = null;
  function player() {
    if (!audio) {
      audio = new Audio();
      audio.preload = 'auto';
      audio.playsInline = true;
      audio.setAttribute('playsinline', '');
    }
    return audio;
  }
  window.unlockSceneAudio = async () => {
    if (unlocked || priming || (audio && !audio.paused)) return;
    priming = true;
    try {
      player().src = silent;
      await audio.play();
      unlocked = true;
    } catch {} finally { priming = false; }
  };
  window.playPrayerEndingSound = async () => {
    if (document.hidden) return false;
    try {
      muteScene?.();
      const a = player();
      if (a.getAttribute('src') !== 'scenes/audio/prayer-ending.mp3' || a.error) a.src = 'scenes/audio/prayer-ending.mp3';
      try { a.currentTime = 0; } catch {}
      await a.play();
      unlocked = true;
      return true;
    } catch { return false; }
  };
  window.playRejoiceSound = window.playPrayerEndingSound;
  // Covers timer playback even when no scene is mounted.
  const pauseAudio = () => audio?.pause();
  addEventListener('pagehide', pauseAudio);
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseAudio(); });
  let open = null;
  return ({ id, title, verse, ref, still = false, sound = true }) => open || (open = new Promise((done) => {
    const box = document.createElement('div'), el = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text) e.textContent = text; return e; };
    box.className = 'scene'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', title); box.style.background = `linear-gradient(${SKY[id]})`;
    const canvas = el('canvas', 'scene-art'), count = el('div', 'scene-count'), words = el('div', 'scene-words'), skip = el('button', 'scene-skip', 'Skip'); canvas.setAttribute('aria-hidden', 'true'); count.setAttribute('aria-hidden', 'true');
    const controls = el('div', 'scene-controls'), speaker = el('button', 'scene-sound');
    controls.append(skip);
    words.append(el('h2', 'scene-title', title)); if (verse) words.append(el('p', 'scene-verse', verse)); if (ref) words.append(el('p', 'scene-ref', ref)); box.append(canvas, count, words, controls);
    const main = [...document.body.children].filter((e) => e.tagName !== 'SCRIPT'), before = document.activeElement; main.forEach((e) => { e.inert = true; }); document.body.append(box); document.body.classList.add('scene-on'); skip.focus({ preventScroll: true }); requestAnimationFrame(() => box.classList.add('in'));
    let live = null, t = 0, last = 0, raf = 0, shut = false, scale = 1, slow = 0, seen = 0, shown = '', wait;
    let attempt = 0, synced = false;
    const src = `scenes/audio/${id}.mp3`;
    function soundIcon(blocked = false) {
      const label = blocked ? 'Tap for sound' : sound ? 'Mute scene' : 'Unmute scene';
      speaker.setAttribute('aria-label', label);
      speaker.classList.toggle('needs-tap', blocked);
      speaker.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4 5.5 9H2.5v6h3L11 20Z"/>
        <path d="${sound ? 'M15 8a6 6 0 0 1 0 8M18 5a10 10 0 0 1 0 14' : 'm16 9 6 6m0-6-6 6'}"/></svg>`;
      if (blocked) speaker.append(label);
    }
    function stopSound(blocked = false) {
      attempt++;
      synced = false;
      if (muteScene === stopSound) {
        muteScene = null;
        pauseAudio();
      }
      sound = false;
      soundIcon(blocked);
    }
    function seek() {
      audio.currentTime = Math.max(0, Math.min(t, (audio.duration || t + 1) - .2));
    }
    async function startSound() {
      if (shut || still || document.hidden) return;
      const token = ++attempt;
      muteScene = stopSound;
      sound = true;
      soundIcon();
      try {
        if (player().getAttribute('src') !== src || audio.error) audio.src = src;
        if (t || audio.currentTime) seek();
        await audio.play();
        if (token !== attempt) return;
        unlocked = true;
        // A slow initial load must join the running picture, never rewind it.
        if (t - audio.currentTime > .045) seek();
        synced = true;
      } catch {
        if (token === attempt) { unlocked = false; stopSound(true); }
      }
    }
    function detachSound() {
      stopSound();
      speaker.onclick = null;
      speaker.remove();
    }
    const hidden = () => { if (document.hidden) close(); };
    const close = () => { if (shut) return; shut = true; cancelAnimationFrame(raf); clearTimeout(wait); removeEventListener('keydown', key);
      document.removeEventListener('visibilitychange', hidden);
      removeEventListener('pagehide', close);
      detachSound();
      box.classList.remove('in'); main.forEach((e) => { e.inert = false; }); document.body.classList.remove('scene-on'); if (before && before.isConnected && before !== document.body) before.focus({ preventScroll: true });
      setTimeout(() => { box.remove(); try { live && live.gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch {} live = null; open = null; done(); }, 480); };
    const key = (e) => { if (e.key === 'Escape') close(); }; addEventListener('keydown', key); skip.onclick = close;
    document.addEventListener('visibilitychange', hidden);
    addEventListener('pagehide', close);
    // If this phone can't draw the scene, show its picture and words instead.
    const plain = () => { if (shut) return; detachSound(); canvas.remove(); box.classList.add('plain'); box.style.background = `url("scenes/${id}.webp") center / cover no-repeat`; words.classList.add('in'); if (!still) wait = setTimeout(close, 6500); else skip.textContent = 'Close'; };
    const size = () => { const w = innerWidth, h = innerHeight, d = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(1.15e6 / (w * h))) * scale; return [w * d, h * d]; };
    const tell = () => { if (t >= TEXT_AT[id]) words.classList.add('in'); const s = live.scenes[id]; if (s.counts) { const c = s.counts.filter(([at]) => t >= at - .05).pop(), n = !c ? '' : typeof c[1] === 'number' ? c[1].toLocaleString('en-GB') : c[1] === 'stars' ? 'As the stars' : c[1]; if (n !== shown) { shown = n; count.textContent = n; count.classList.toggle('long', n.length > 6); count.classList.remove('pop'); void count.offsetWidth; count.classList.add('pop'); } } };
    const frame = (now) => { if (shut) return;
      const first = !last, gap = first ? 0 : now - last; last = now;
      if (synced && !audio.paused && !audio.ended && audio.currentTime > 0) t = Math.max(t, audio.currentTime);
      else t += Math.min(gap, 50) / 1000;
      // A phone that struggles gets a slightly softer picture rather than a jerky one.
      if (++seen > 12 && gap < 400) { slow = slow * .92 + (gap > 27 ? .08 : 0); if (slow > .55 && scale > .5) { scale *= .8; slow = 0; seen = 0; window.CI_SAMPLES = 2; } }
      try { live.draw(id, t, ...size()); } catch { plain(); return; }
      if (first) {
        controls.prepend(speaker);
        speaker.onclick = () => sound ? stopSound() : startSound();
        if (sound) startSound(); else soundIcon();
      }
      canvas.classList.add('in'); tell(); if (t > live.scenes[id].len + 1.6) return close(); raf = requestAnimationFrame(frame); };
    const late = setTimeout(() => { if (!live) { shut || plain(); live = false; } }, 9000);
    load(canvas).then((s) => { clearTimeout(late); if (live === false) return; if (shut) { s && s.gl.getExtension('WEBGL_lose_context')?.loseContext(); return; } if (!s) return plain(); live = s;
      if (still) { t = s.scenes[id].still; try { s.draw(id, t, ...size()); } catch { return plain(); } canvas.classList.add('in'); tell(); words.classList.add('in'); skip.textContent = 'Close'; return; } raf = requestAnimationFrame(frame); }).catch(() => { clearTimeout(late); if (live !== false) plain(); });
  }));
})();
