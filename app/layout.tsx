import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';
import ServiceWorkerRegister from '@/components/ServiceWorkerRegister';
import SuggestionsButton from '@/components/SuggestionsButton';

/**
 * Tiempo maximo (segundos) que puede vivir una funcion de este segmento.
 *
 * POR QUE AQUI Y CON 60: la Server Action hace DOS llamadas a Gemini (vision +
 * recetas) y en la capa gratuita a veces hay que reintentar con el modelo de
 * respaldo. El limite por defecto depende del plan (en Hobby sin Fluid Compute
 * han llegado a ser 10 s), y cuando la funcion muere a media faena el navegador
 * no recibe respuesta: la UI se queda "pillada" esperando a que conteste el
 * modelo. 60 s da aire de sobra, encaja con el presupuesto interno del
 * servidor (45 s, ver app/actions.ts) y no dispara el coste de nada.
 *
 * Va en el layout porque es un Server Component: la configuracion de segmento
 * solo se puede exportar desde ahi (page.tsx es 'use client').
 */
export const maxDuration = 60;

/**
 * Metadata global (SEO + PWA).
 * En Next 15, `themeColor` y el resto de cosas del viewport van en el export
 * `viewport` para evitar warnings de deprecacion.
 */
export const metadata: Metadata = {
  title: 'QuéCocino — Recetas con lo que tienes',
  description: 'Sube una foto de tus ingredientes y descubre qué puedes cocinar hoy.',
  applicationName: 'QuéCocino',
  // El manifest vive en app/manifest.json (convencion de Next.js).
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    title: 'QuéCocino',
    statusBarStyle: 'default',
  },
  icons: {
    icon: [
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  // El MVP es anonimo: no queremos que las fotos de las cocinas acaben en Google
  // (ni que la app compita en buscadores antes de validar la idea).
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Permitimos zoom (accesibilidad) pero limitado para que no rompa el layout.
  maximumScale: 5,
  themeColor: '#1f8449',
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="es">
      <body className="min-h-dvh bg-stone-50">
        {children}
        {/* Boton flotante de sugerencias. Va en el layout y no en la pagina
            porque es global: si algun dia hay mas rutas, aparece en todas sin
            acordarse de nada. El unico dato que manda al servidor es el texto
            que escribe el usuario (ver lib/suggestions.ts). */}
        <SuggestionsButton />
        {/* Registra /sw.js en produccion para que la PWA sea instalable. */}
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
