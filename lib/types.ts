/**
 * Tipos compartidos entre el cliente (navegador) y el servidor (Server Action).
 *
 * IMPORTANTE: este archivo solo debe contener TIPOS + constantes inocuas.
 * Nunca importes aqui el SDK de Gemini ni claves de entorno: el cliente
 * tambien importa este modulo y no queremos filtrar codigo de servidor.
 */

/** Una receta generada por Gemini. */
export type Recipe = {
  /** Nombre corto y apetecible, ej: "Tortilla de calabacin y queso". */
  title: string;
  /** Una frase que explica por que funciona / que se consigue. */
  summary: string;
  /** Subconjunto EXACTO de los ingredientes detectados en la foto. */
  ingredientsUsed: string[];
  /** Pasos muy breves (2-5), pensados para leer en el movil mientras cocinas. */
  steps: string[];
};

/** Respuesta correcta de la Server Action. */
export type AnalyzeSuccess = {
  ok: true;
  /** URL publica de la imagen en Supabase Storage. */
  imageUrl: string;
  /** Ingredientes que Gemini considero comestibles. */
  ingredients: string[];
  recipes: Recipe[];
};

/** Respuesta de error de la Server Action (siempre en lenguaje humano). */
export type AnalyzeFailure = {
  ok: false;
  error: string;
};

export type AnalyzeResult = AnalyzeSuccess | AnalyzeFailure;

/** Estados posibles del flujo de la UI. */
export type NeveraStatus = 'idle' | 'uploading' | 'analyzing' | 'done' | 'error';
