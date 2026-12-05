/** @type {import('next').NextConfig} */

/** En desarrollo Next usa `eval` para el hot reload; en produccion no. */
const isDev = process.env.NODE_ENV !== 'production';

/**
 * POLITICA DE CONTENIDO (CSP).
 *
 * Se sirve como `Content-Security-Policy-Report-Only` a proposito: NO bloquea,
 * solo avisa en la consola del navegador. Es el paso previo obligatorio antes de
 * activarla de verdad, porque un CSP mal puesto en una app que usa `<img src=
 * "blob:">`, canvas y service worker puede dejar la pantalla en blanco sin que
 * se note en las pruebas.
 *
 * PLAN: unos dias en Report-Only, revisar los avisos y, cuando este limpio,
 * renombrar la cabecera a `Content-Security-Policy`.
 *
 * `'unsafe-inline'` es obligatorio porque Next inyecta el script de hidratacion
 * en linea; quitarlo exigiria nonces por peticion (fuera del alcance del MVP).
 */
const csp = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  // Nadie puede meter la app en un iframe (clickjacking). Refuerza X-Frame-Options.
  "frame-ancestors 'none'",
  "object-src 'none'",
  // La vista previa de la foto es un blob local y los iconos son data: URI.
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  // La app no llama a ningun dominio externo: Gemini se llama desde el servidor.
  "connect-src 'self'",
  // Permite que se registre /sw.js (PWA instalable).
  "worker-src 'self'",
  "manifest-src 'self'",
].join('; ');

const nextConfig = {
  reactStrictMode: true,

  // Por defecto las Server Actions aceptan payloads de 1 MB. Aqui la foto SI
  // viaja dentro de la Server Action (en base64, ya reducida por el navegador),
  // y base64 infla un 33 %: con 4 MB de cuerpo caben imagenes de hasta ~2,8 MB
  // (ver MAX_IMAGE_BYTES en lib/types.ts). Ojo: Vercel limita el cuerpo de una
  // funcion a 4,5 MB, asi que subir mas este valor no serviria en produccion.
  experimental: {
    serverActions: {
      bodySizeLimit: '4mb',
    },
  },

  /**
   * CABECERAS DE SEGURIDAD.
   *
   * POR QUE AQUI Y NO EN UN `middleware.ts`: son cabeceras estaticas iguales
   * para todas las rutas. Un middleware añadiria una funcion en el borde (y su
   * latencia) solo para copiar strings. Aqui las sirve el CDN sin coste.
   *
   * Se aplican a `/:path*`, que incluye la pagina, los assets y /sw.js.
   */
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          // Impide que el navegador "adivine" el tipo de un archivo: si pedimos
          // un .js, es un .js o nada (evita ejecutar un .txt como script).
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          // No filtrar la URL de origen (que podria llevar IDs) a terceros.
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // Cinturon extra contra clickjacking en navegadores viejos.
          { key: 'X-Frame-Options', value: 'DENY' },
          // La camara se usa via <input capture>, no via getUserMedia, pero se
          // deja abierta para la propia app por si se añade escaner en el futuro.
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
          // Solo HTTPS durante un año (Vercel ya sirve HTTPS; esto lo blinda).
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
          // Ver el comentario de `csp`: primero avisar, luego bloquear.
          { key: 'Content-Security-Policy-Report-Only', value: csp },
        ],
      },
    ];
  },
};

module.exports = nextConfig;
