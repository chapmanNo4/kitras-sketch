const CACHE = 'kitras-sketch-1b71abfacccefe';
const shell = [
  './index.html', './style.css', './app.mjs', './model.mjs', './canvas.mjs', './storage.mjs',
  './sample.mjs', './icons.mjs', './precision.mjs', './hatch.mjs', './editing.mjs', './png.mjs',
  './manifest.webmanifest', './icon-192.png', './icon-512.png',
];
const shellUrls = new Set(shell.map((path) => new URL(path, self.registration.scope).href));
const entry = new URL('./index.html', self.registration.scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([...shellUrls].map((url) => new Request(url,{ cache:'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((name) => name.startsWith('kitras-sketch-') && name !== CACHE).map((name) => caches.delete(name)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate') {
    const url = new URL(request.url);
    const scope = new URL(self.registration.scope);
    if (url.origin !== scope.origin || ![scope.pathname, `${scope.pathname}index.html`].includes(url.pathname)) return;
    event.respondWith(caches.open(CACHE).then((cache) => cache.match(entry)).then((response) => response ?? fetch(request)));
  } else if (shellUrls.has(request.url)) {
    event.respondWith(caches.open(CACHE).then((cache) => cache.match(request)).then((response) => response ?? fetch(request)));
  }
});
