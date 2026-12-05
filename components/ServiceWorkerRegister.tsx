'use client';

import { useEffect } from 'react';

/**
 * Registra el service worker de la PWA.
 *
 * Es un componente de cliente "invisible" (devuelve null): solo existe para
 * ejecutar el registro en el navegador. Se monta en app/layout.tsx.
 *
 * Detalles:
 *  - Solo en produccion: en `next dev` un SW cacheando cosas es una fuente
 *    clasica de "cambios que no se reflejan".
 *  - Se registra en el evento `load` para no competir con la descarga de la
 *    primera pantalla (importante en 3G/4G lento).
 *  - Si el navegador no lo soporta, no pasa nada: la app funciona igual, solo
 *    pierde la instalabilidad en algunos navegadores.
 */
export default function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

    const register = () => {
      navigator.serviceWorker.register('/sw.js').catch((error) => {
        // No es fatal: la app es perfectamente usable sin service worker.
        console.warn('[PWA] No se pudo registrar el service worker:', error);
      });
    };

    if (document.readyState === 'complete') {
      register();
      return;
    }

    window.addEventListener('load', register);
    return () => window.removeEventListener('load', register);
  }, []);

  return null;
}
