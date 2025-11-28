// sw.js - service worker simples para cache do app shell
const CACHE_NAME = 'string-art-pwa-v1';
const FILES = [
  '/',
  '/index.html',
  '/app.js',
  '/manifest.json',
  '/favicon.ico'
];

self.addEventListener('install', (evt)=>{
  evt.waitUntil(
    caches.open(CACHE_NAME).then(cache=>cache.addAll(FILES))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (evt)=>{
  evt.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (evt)=>{
  const url = new URL(evt.request.url);
  // try network first for /sync endpoint
  if(evt.request.method === 'POST' && url.pathname === '/sync'){
    // forward to network (don't try to intercept)
    evt.respondWith(fetch(evt.request).catch(()=> new Response(JSON.stringify({ok:false}), {status:503, headers:{'Content-Type':'application/json'}})));
    return;
  }
  evt.respondWith(
    caches.match(evt.request).then(cached=>{
      return cached || fetch(evt.request).then(resp=>{
        // optionally cache new requests (only GET)
        if(evt.request.method === 'GET'){
          caches.open(CACHE_NAME).then(cache=>cache.put(evt.request, resp.clone()));
        }
        return resp;
      }).catch(()=>{
        // fallback: empty Response
        return new Response('', {status: 404});
      });
    })
  );
});
