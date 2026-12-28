/* Family Altar | plays an opening scene over the app. The art loads only when a scene is first played, and is let go afterwards.
   playScene({ id, title, verse, ref, label, still }) -> a promise that settles when the scene has closed. */
window.playScene = (() => {
  const TEXT_AT = { many: 11.2, free: 6.7, kingdom: 6.2, thanks: 5.4 }, SKY = { many: '#A5669A, #F6A05C', free: '#2A2F6C, #7A5088', kingdom: '#3A3372, #A0658A', thanks: '#B98BA8, #FFB374' };
  const script = (src) => new Promise((ok, no) => { if (document.querySelector(`script[src="${src}"]`)) return ok(); const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => { s.remove(); no(Error(src)); }; document.head.append(s); });
  const picture = async (url) => { const b = await (await fetch(url)).blob(); try { return await createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }); } catch { const i = new Image(); i.src = URL.createObjectURL(b); await i.decode(); return i; } };
  const load = async (canvas) => { const [, , pack, sheet] = await Promise.all([script('scenes/ci-gl.js'), script('scenes/altar-scenes.js'), fetch('scenes/altar.bin').then((r) => { if (!r.ok) throw Error('altar.bin'); return r.arrayBuffer(); }), picture('scenes/figures.webp')]); return window.createAltarScenes(canvas, new Uint8Array(pack), sheet); };
  let open = null;
  return ({ id, title, verse, ref, still = false }) => open || (open = new Promise((done) => {
    const box = document.createElement('div'), el = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text) e.textContent = text; return e; };
    box.className = 'scene'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', title); box.style.background = `linear-gradient(${SKY[id]})`;
    const canvas = el('canvas', 'scene-art'), count = el('div', 'scene-count'), words = el('div', 'scene-words'), skip = el('button', 'scene-skip', 'Skip'); canvas.setAttribute('aria-hidden', 'true'); count.setAttribute('aria-hidden', 'true');
    words.append(el('h2', 'scene-title', title)); if (verse) words.append(el('p', 'scene-verse', verse)); if (ref) words.append(el('p', 'scene-ref', ref)); box.append(canvas, count, words, skip);
    const main = [...document.body.children].filter((e) => e.tagName !== 'SCRIPT'), before = document.activeElement; main.forEach((e) => { e.inert = true; }); document.body.append(box); document.body.classList.add('scene-on'); skip.focus({ preventScroll: true }); requestAnimationFrame(() => box.classList.add('in'));
    let live = null, t = 0, last = 0, raf = 0, shut = false, scale = 1, slow = 0, seen = 0, shown = '', wait;
    const close = () => { if (shut) return; shut = true; cancelAnimationFrame(raf); clearTimeout(wait); removeEventListener('keydown', key); box.classList.remove('in'); main.forEach((e) => { e.inert = false; }); document.body.classList.remove('scene-on'); if (before && before.isConnected && before !== document.body) before.focus({ preventScroll: true });
      setTimeout(() => { box.remove(); try { live && live.gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch {} live = null; open = null; done(); }, 480); };
    const key = (e) => { if (e.key === 'Escape') close(); }; addEventListener('keydown', key); skip.onclick = close;
    // If this phone can't draw the scene, show its picture and words instead.
    const plain = () => { if (shut) return; canvas.remove(); box.classList.add('plain'); box.style.background = `url("scenes/${id}.webp") center / cover no-repeat`; words.classList.add('in'); if (!still) wait = setTimeout(close, 6500); else skip.textContent = 'Close'; };
    const size = () => { const w = innerWidth, h = innerHeight, d = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(1.15e6 / (w * h))) * scale; return [w * d, h * d]; };
    const tell = () => { if (t >= TEXT_AT[id]) words.classList.add('in'); const s = live.scenes[id]; if (s.counts) { const c = s.counts.filter(([at]) => t >= at - .05).pop(), n = !c ? '' : typeof c[1] === 'number' ? c[1].toLocaleString('en-GB') : 'As the stars'; if (n !== shown) { shown = n; count.textContent = n; count.classList.toggle('long', n.length > 6); count.classList.remove('pop'); void count.offsetWidth; count.classList.add('pop'); } } };
    const frame = (now) => { if (shut) return; const gap = last ? now - last : 16; last = now; t += Math.min(gap, 50) / 1000;
      // A phone that struggles gets a slightly softer picture rather than a jerky one.
      if (++seen > 12 && gap < 400) { slow = slow * .92 + (gap > 27 ? .08 : 0); if (slow > .55 && scale > .5) { scale *= .8; slow = 0; seen = 0; window.CI_SAMPLES = 2; } }
      try { live.draw(id, t, ...size()); } catch { plain(); return; } canvas.classList.add('in'); tell(); if (t > live.scenes[id].len + 1.6) return close(); raf = requestAnimationFrame(frame); };
    const late = setTimeout(() => { if (!live) { shut || plain(); live = false; } }, 9000);
    load(canvas).then((s) => { clearTimeout(late); if (live === false) return; if (shut) { s && s.gl.getExtension('WEBGL_lose_context')?.loseContext(); return; } if (!s) return plain(); live = s;
      if (still) { t = s.scenes[id].still; try { s.draw(id, t, ...size()); } catch { return plain(); } canvas.classList.add('in'); tell(); words.classList.add('in'); skip.textContent = 'Close'; return; } raf = requestAnimationFrame(frame); }).catch(() => { clearTimeout(late); if (live !== false) plain(); });
  }));
})();
