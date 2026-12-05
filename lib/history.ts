import type { Recipe, Seasoning } from './types';

/**
 * ===========================================================================
 *  lib/history.ts - recordar la ultima tanda de recetas (solo TEXTO)
 * ===========================================================================
 * Problema que resuelve: el estado vive en React, asi que bloquear el movil,
 * cambiar de app o recargar borraba las recetas y obligaba a repetir la foto y
 * la espera. Con esto, al volver a abrir la app lo ultimo que te sugirio sigue
 * ahi.
 *
 * QUE SE GUARDA Y QUE NO:
 *  - Ingredientes detectados (strings) y recetas (texto). Nada mas.
 *  - La FOTO no se guarda ni aqui ni en ningun sitio: vive en memoria como
 *    object URL y se descarta al cerrar la pestana.
 *
 * DONDE: `localStorage` del propio navegador. Es comodidad, no historial: el
 * usuario puede borrarlo y nada mas se rompe. Por eso todas las funciones
 * tragan excepciones (Safari en modo privado, cuota llena, JSON corrupto de una
 * version anterior...): la app debe funcionar igual sin persistencia.
 */

/** Clave versionada: si cambia el contrato, se ignora lo viejo sin romper nada. */
const STORAGE_KEY = 'quecocino:last-result:v1';

/** Topes al LEER: el JSON puede venir de una version anterior de la app. */
const MAX_LIST_ITEMS = 30;
const MAX_STEPS = 8;
const MAX_TEXT = 400;

export type SavedResult = {
  /** Epoch ms del guardado (informativo). */
  savedAt: number;
  ingredients: string[];
  recipes: Recipe[];
};

function text(value: unknown, maxLength = MAX_TEXT): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, maxLength) : '';
}

function textList(value: unknown, maxItems = MAX_LIST_ITEMS): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => text(item, 60))
    .filter(Boolean)
    .slice(0, maxItems);
}

function parseSeasonings(value: unknown): Seasoning[] {
  if (!Array.isArray(value)) return [];

  const result: Seasoning[] = [];

  for (const item of value) {
    if (!item || typeof item !== 'object') continue;

    const candidate = item as Record<string, unknown>;
    const name = text(candidate.name, 40);
    if (!name) continue;

    result.push({
      name,
      amount: text(candidate.amount, 40) || undefined,
      when: text(candidate.when, 40) || undefined,
      why: text(candidate.why, 90) || undefined,
    });

    // Una tarjeta con 5 especias ya no es "un detalle": no deberia pasar, pero
    // el JSON viene de fuera y aqui no nos fiamos.
    if (result.length >= 5) break;
  }

  return result;
}

function parseRecipe(value: unknown): Recipe | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Record<string, unknown>;

  const title = text(candidate.title, 120);
  const steps = textList(candidate.steps, MAX_STEPS);
  if (!title || steps.length === 0) return null;

  return {
    title,
    summary: text(candidate.summary, 200),
    ingredientsUsed: textList(candidate.ingredientsUsed),
    optionalIngredients: textList(candidate.optionalIngredients, 6),
    seasonings: parseSeasonings(candidate.seasonings),
    steps,
  };
}

/** Guarda el ultimo resultado. Silencioso si el navegador no deja escribir. */
export function saveLastResult(data: { ingredients: string[]; recipes: Recipe[] }): void {
  try {
    const payload: SavedResult = {
      savedAt: Date.now(),
      ingredients: data.ingredients.slice(0, MAX_LIST_ITEMS),
      recipes: data.recipes.slice(0, 5),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Sin persistencia tambien se puede usar la app: no hacemos ruido.
  }
}

/** Devuelve el ultimo resultado valido, o `null` si no hay nada utilizable. */
export function loadLastResult(): SavedResult | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;

    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;

    const candidate = parsed as Record<string, unknown>;
    const ingredients = textList(candidate.ingredients);
    const recipes = Array.isArray(candidate.recipes)
      ? candidate.recipes
          .map(parseRecipe)
          .filter((recipe): recipe is Recipe => recipe !== null)
          .slice(0, 5)
      : [];

    if (ingredients.length === 0 || recipes.length === 0) return null;

    return {
      savedAt: typeof candidate.savedAt === 'number' ? candidate.savedAt : 0,
      ingredients,
      recipes,
    };
  } catch {
    return null;
  }
}

/** Borra el recuerdo (al empezar de cero o al elegir otra foto). */
export function clearLastResult(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nada que hacer.
  }
}
