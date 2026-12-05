/** @type {import('next').NextConfig} */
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
};

module.exports = nextConfig;
