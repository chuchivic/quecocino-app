import { dirname } from 'path';
import { fileURLToPath } from 'url';
import { FlatCompat } from '@eslint/eslintrc';

/**
 * Configuracion ESLint en formato "flat" (el que usa ESLint 9, el que trae
 * Next.js 15). FlatCompat nos permite reutilizar los presets clasicos
 * "next/core-web-vitals" y "next/typescript" sin duplicar reglas.
 */
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({ baseDirectory: __dirname });

const eslintConfig = [
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    ignores: ['.next/**', 'node_modules/**', 'next-env.d.ts'],
  },
  {
    // Scripts de Node (limpieza de Storage, generacion de iconos...): corren en
    // el terminal, no en el navegador, asi que declaramos sus globals.
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        Buffer: 'readonly',
      },
    },
  },
];

export default eslintConfig;
