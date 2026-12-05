// Service worker minimo de QueCocino (MVP).
//
// OBJETIVO: que la app sea INSTALABLE. Chrome/Safari exigen, entre otras
// cosas, un service worker con un listener 'fetch'. No cacheamos nada
// todavia: preferimos que la app siempre muestre datos frescos y que el
// service worker no se convierta en una fuente de bugs durante la validacion
// del MVP.
//
// SIGUIENTE ITERACION (cuando haya que funcionar offline):
//   - Precachear el shell (HTML + CSS + JS) en 'install'.
//   - Estrategia network-first para navegaciones y cache-first para assets.
//   - Versionar la cache (quecocino-v2, ...) y limpiar las antiguas en 'activate'.

self.addEventListener('install', () => {
  // Toma el control sin esperar a que se cierren las pestanas antiguas.
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  // No llamamos a respondWith(): el navegador hace su peticion normal.
  // El listener existe para cumplir el criterio de instalabilidad de la PWA.
  if (event.request.method !== 'GET') return;
});
