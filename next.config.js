/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,

  // Las imagenes del MVP se muestran con <img> (mas simple), pero dejamos
  // preparado next/image para el futuro: solo hace falta permitir el host
  // de Supabase Storage como origen remoto.
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '*.supabase.co',
        pathname: '/storage/v1/object/public/**',
      },
    ],
  },

  // Por defecto las Server Actions aceptan payloads de 1 MB. En este MVP la
  // imagen NO viaja dentro de la Server Action (se sube a Supabase desde el
  // navegador y a la accion solo le pasamos la URL), pero subimos el limite
  // por si mas adelante se quiere enviar la imagen directamente.
  experimental: {
    serverActions: {
      bodySizeLimit: '4mb',
    },
  },
};

module.exports = nextConfig;
