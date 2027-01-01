// Keeps Family Altar working offline. Bump VERSION whenever app files change.
const VERSION = 'altar-18';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'manifest.webmanifest', 'content.enc.json',
  'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'scenes/player.js', 'scenes/ci-gl.js', 'scenes/altar-scenes.js', 'scenes/altar.bin', 'scenes/figures.webp',
  'scenes/figures-col.webp', 'scenes/audio/many.mp3', 'scenes/audio/free.mp3',
  'scenes/audio/kingdom.mp3', 'scenes/audio/thanks.mp3', 'scenes/audio/prayer-ending.mp3',
  'scenes/many.webp', 'scenes/free.webp', 'scenes/kingdom.webp', 'scenes/thanks.webp',
  'scenes/giants.webp', 'scenes/audio/giants.mp3'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Safari probes and seeks with byte ranges. Always slice the complete, versioned MP3.
async function soundtrack(request) {
  const cached = await (await caches.open(VERSION)).match(request.url, { ignoreSearch: true });
  if (!cached) return fetch(request);
  const range = request.headers.get('Range');
  if (!range) return cached;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
  if (!match || (!match[1] && !match[2])) return cached;
  const blob = await cached.blob();
  const start = match[1] ? Number(match[1]) : Math.max(0, blob.size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), blob.size - 1) : blob.size - 1;
  if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${blob.size}` } });
  return new Response(blob.slice(start, end + 1), { status: 206, headers: {
    'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes', 'Content-Length': String(end - start + 1),
    'Content-Range': `bytes ${start}-${end}/${blob.size}`,
  } });
}
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.endsWith('.mp3')) return e.respondWith(soundtrack(e.request));
  // Network first, always asking for the newest file, so updates arrive when online; the cache covers offline use.
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then((res) => {
      if (res.status === 200) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html')))
  );
});
