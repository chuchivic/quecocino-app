import type { Config } from 'tailwindcss';

/**
 * Tailwind mobile-first: escribimos los estilos "base" para movil y usamos
 * los prefijos sm:/md: para pantallas mas grandes.
 */
const config: Config = {
  content: [
    './app/**/*.{ts,tsx}',
    './components/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        // Paleta "nevera": verde fresco (alimentos) sobre piedra calida.
        nevera: {
          50: '#f1fbf4',
          100: '#dcf6e3',
          200: '#bcebca',
          300: '#8bd9a6',
          400: '#55bf7b',
          500: '#2fa35c',
          600: '#1f8449',
          700: '#1a693d',
          800: '#185433',
          900: '#15452c',
        },
      },
      boxShadow: {
        card: '0 1px 2px rgba(24, 39, 27, 0.06), 0 8px 24px -12px rgba(24, 39, 27, 0.18)',
      },
      keyframes: {
        'fade-up': {
          '0%': { opacity: '0', transform: 'translateY(8px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        'fade-up': 'fade-up 0.35s ease-out both',
      },
    },
  },
  plugins: [],
};

export default config;
