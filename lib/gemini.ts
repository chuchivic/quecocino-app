import {
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type GenerateContentConfig,
  type GenerateContentParameters,
  type Schema,
} from '@google/genai';
import type { Recipe } from './types';

/**
 * ===========================================================================
 *  lib/gemini.ts - capa de IA de QueCocino
 * ===========================================================================
 * Este archivo SOLO se importa desde el servidor (app/actions.ts).
 * La API key vive en GEMINI_API_KEY (sin prefijo NEXT_PUBLIC_), asi que si
 * alguien intenta importarlo desde un componente de cliente la variable no
 * existira en el bundle y fallara de forma segura.
 *
 * Hacemos DOS llamadas al modelo en lugar de una sola peticion "todo en uno":
 *
 *   Imagen --(1) extraer ingredientes--> ["tomate", "huevos", ...]
 *              |
 *              +--(2) sugerir recetas--> [{ title, ingredientsUsed, steps }, ...]
 *
 * POR QUE DOS LLAMADAS:
 *  - Cada prompt tiene UNA sola responsabilidad -> menos alucinaciones.
 *  - El paso (1) es "percepcion" (temperatura baja, vocabulario cerrado).
 *    El paso (2) es "creatividad" (temperatura mas alta, ya no mira la imagen).
 *  - Nos deja mostrar al usuario "estos son los ingredientes que he visto",
 *    que es justo la promesa del producto (trazabilidad).
 *  - El coste extra es minimo (la segunda llamada no lleva imagen).
 * ===========================================================================
 */

/**
 * MODELO PRINCIPAL.
 *
 * `gemini-4-hydrogen` es el relevo oficial de `gemini-3.8-flash` / `gemini-2.5-flash`
 * (Google retira esas generaciones): rapido, multimodal (texto, imagen, video,
 * audio, PDF), 1M de contexto y, sobre todo, **incluido en la capa gratuita**.
 * La tabla de precios de Google marca "Free Tier: Free of charge" tanto en
 * entrada como en salida; los 1,50 / 7,50 USD por millon solo aplican si el
 * proyecto pasa a un tier de pago.
 *
 * Alternativas, cambiando solo `GEMINI_MODEL` en Vercel (sin tocar codigo):
 *  - `gemini-3.5-flash-lite` -> TAMBIEN GRATIS, y ademas el mas barato
 *    (0,30 / 2,50 USD por millon) y el mas rapido. Lo usamos como respaldo
 *    automatico, ver `DEFAULT_FALLBACK_GEMINI_MODEL`.
 *  - `gemini-4-neon` / `gemini-4-carbon` -> mas razonamiento, pero NO estan en
 *    la capa gratuita (solo de pago) y son 2-13x mas caros. No los necesitamos.
 *  - `gemini-2.0-flash` -> APAGADO. No volver a ponerlo: la API devuelve 404.
 *
 * Ojo: los nombres "con punto" (2.5, 3.5, 3.8...) son anteriores a la
 * convencion nueva; los Gemini 4 se llaman por nombre clave (carbon/neon/
 * hydrogen) y no llevan la palabra "flash".
 *
 * COSTE REAL DEL MVP: dos llamadas por analisis y salidas de ~1k tokens dejan
 * el consumo muy por debajo de la cuota gratuita. Mientras el proyecto siga en
 * Free tier no hay factura; y si algun dia se agota, lo que llega es un 429
 * ("RESOURCE_EXHAUSTED"), nunca un cargo sorpresa.
 */
const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';

/**
 * MODELO DE RESPALDO (gratuito tambien).
 *
 * La cuota del plan gratuito es POR MODELO y POR PROYECTO. Eso permite un
 * truco muy util en un MVP sin presupuesto: si el modelo principal devuelve
 * 429 porque se ha agotado su cupo, reintentar la misma peticion con otro
 * modelo gratuito suele funcionar porque gasta otro contador.
 *
 * Cubre los tres fallos que de verdad hemos visto en este proyecto:
 *  - 429 RESOURCE_EXHAUSTED -> cuota gratuita agotada (por minuto o por dia).
 *  - 404 NOT_FOUND -> el modelo desaparece del catalogo. Es exactamente lo que
 *    paso con `gemini-2.0-flash`: Google lo apago y la app empezo a fallar en
 *    produccion sin que hubieramos tocado nada.
 *  - 503 UNAVAILABLE / overloaded -> el modelo esta saturado.
 *
 * No cubre errores del prompt (JSON invalido, safety, imagen corrupta): para
 * esos, reintentar con otro modelo daria el mismo resultado y solo gastaria
 * cuota. Ver `isFallbackWorthy`.
 *
 * Se puede desactivar con `GEMINI_FALLBACK_MODEL=off`.
 */
const DEFAULT_FALLBACK_GEMINI_MODEL = 'gemini-3.5-flash-lite';

/**
 * Modelo efectivo. Se puede sobreescribir con la variable de entorno
 * GEMINI_MODEL (util para bajar coste a `gemini-3.5-flash-lite` sin desplegar
 * codigo nuevo). Se lee en cada peticion, no al importar el modulo, para que un
 * cambio de variable en Vercel no exija reiniciar nada raro.
 */
function getModelName(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

/**
 * Respaldo efectivo, o `null` si no hay que reintentar.
 * Devuelve `null` en dos casos: respaldo desactivado a proposito, o respaldo
 * igual al principal (reintentar con el mismo modelo repetiria el mismo error).
 */
function getFallbackModelName(): string | null {
  const configured = process.env.GEMINI_FALLBACK_MODEL?.trim();
  if (configured && /^(off|none|disabled|no)$/i.test(configured)) return null;

  const candidate = configured || DEFAULT_FALLBACK_GEMINI_MODEL;
  return candidate === getModelName() ? null : candidate;
}

/** Exportados para que la UI / los logs puedan mostrar que modelos se usan. */
export const GEMINI_MODEL = DEFAULT_GEMINI_MODEL;
export const GEMINI_FALLBACK_MODEL = DEFAULT_FALLBACK_GEMINI_MODEL;

/** Limites de seguridad para no gastar tokens con respuestas desbocadas. */
const MAX_INGREDIENTS = 30;
const MAX_RECIPES = 5;
const MIN_RECIPES = 3;

/**
 * PRESUPUESTO DE TIEMPO (esto es lo que evita que la app "se quede pillada").
 *
 * Una funcion serverless de Vercel se corta al llegar a su limite (`maxDuration`,
 * ver app/layout.tsx). Si Gemini tarda mas que eso, el navegador se queda con la
 * ruleta girando y sin respuesta: ese es justo el sintoma de "se ha quedado
 * pillado esperando a Gemini". Y en la capa gratuita eso pasa: con el
 * modelo saturado llega un 503, se reintenta con el respaldo y entre una cosa y
 * otra el tiempo se agota.
 *
 * Como un analisis son DOS llamadas seguidas, el tiempo se reparte asi:
 *  - `PER_CALL_TIMEOUT_MS`: tope por intento, pasado al SDK (`httpOptions.timeout`)
 *    para que corte la conexion de verdad en vez de dejarla colgada.
 *  - `MIN_ATTEMPT_MS`: si queda menos que esto, ni empezamos el intento (fallaria
 *    igual y solo gastaria cuota). Preferimos un error claro y rapido.
 *  - El presupuesto total de las dos llamadas lo decide quien orquesta
 *    (app/actions.ts) y nos lo pasa como `deadline` (epoch en milisegundos), de
 *    modo que el paso 2 solo gasta el tiempo que el paso 1 no se ha comido.
 */
const PER_CALL_TIMEOUT_MS = 20_000;
const MIN_ATTEMPT_MS = 6_000;
const TIMEOUT_MESSAGE = 'Gemini esta tardando demasiado. Vuelve a intentarlo en un momento.';

/**
 * Milisegundos que podemos dejar correr un intento, o `null` si ya no queda
 * presupuesto para uno que valga la pena.
 */
function attemptTimeout(deadline?: number): number | null {
  const remaining = deadline ? deadline - Date.now() : PER_CALL_TIMEOUT_MS;
  if (remaining < MIN_ATTEMPT_MS) return null;
  return Math.min(PER_CALL_TIMEOUT_MS, remaining);
}

/**
 * Cliente singleton (mismo razonamiento que en supabaseClient.ts):
 * lo creamos la primera vez que se usa para poder dar un error claro si falta
 * la clave, sin romper el build de Next.js cuando todavia no hay .env.local.
 *
 * SDK: `@google/genai` (Google GenAI SDK, GA). El antiguo
 * `@google/generative-ai` esta deprecado desde el 30/11/2025 y no recibe
 * novedades; por eso se migro. La diferencia practica es que ahora hay UN
 * cliente (`ai`) y se llama a `ai.models.generateContent(...)` en vez de
 * instanciar un `GenerativeModel`.
 */
let cachedClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI {
  if (cachedClient) return cachedClient;

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'Falta GEMINI_API_KEY. Anade la clave de Google AI Studio en .env.local y reinicia el servidor.',
    );
  }

  cachedClient = new GoogleGenAI({ apiKey });
  return cachedClient;
}

/* ------------------------------------------------------------------------- *
 * ESQUEMAS DE SALIDA (structured output)
 * ------------------------------------------------------------------------- *
 * Los modelos Gemini soportan "controlled generation": le pasamos el esquema
 * OpenAPI-subset de la respuesta esperada y el modelo esta OBLIGADO a
 * producir algo que lo cumpla. Es la forma mas fiable de obtener JSON valido.
 *
 * Detalle importante: el nodo raiz del esquema es siempre un OBJETO (no un
 * array). Es la restriccion que impone la API y ademas nos deja anadir campos
 * de diagnostico en el futuro (ej. "confidence") sin romper al cliente.
 * ------------------------------------------------------------------------- */

const INGREDIENTS_SCHEMA: Schema = {
  type: Type.OBJECT,
  description:
    'Inventario de ingredientes comestibles detectados en una foto (nevera, encimera, despensa, mesa o mercado).',
  properties: {
    ingredients: {
      type: Type.ARRAY,
      description:
        'Ingredientes comestibles visibles, en espanol, en singular, en minusculas y sin marcas. ' +
        'Vacio si no se ve ningun alimento.',
      items: { type: Type.STRING },
    },
  },
  // 'required' hace que la clave exista siempre: si no hay comida queremos un
  // array vacio, no un JSON sin la clave (eso romperia el parseo).
  required: ['ingredients'],
};

const RECIPES_SCHEMA: Schema = {
  type: Type.OBJECT,
  description: 'Lista de recetas sencillas que usan un inventario de ingredientes dado.',
  properties: {
    recipes: {
      type: Type.ARRAY,
      description: `Entre ${MIN_RECIPES} y ${MAX_RECIPES} recetas realistas y rapidas.`,
      items: {
        type: Type.OBJECT,
        properties: {
          name: {
            type: Type.STRING,
            description: 'Nombre corto y apetecible de la receta, en espanol.',
          },
          usedIngredients: {
            type: Type.ARRAY,
            description:
              'Subconjunto EXACTO del inventario recibido (copia los mismos strings). ' +
              'No inventes ingredientes nuevos.',
            items: { type: Type.STRING },
          },
          optionalIngredients: {
            type: Type.ARRAY,
            description:
              'Ingredientes extra que NO estan en el inventario y que mejorarian la receta. ' +
              'Manten la lista minima (0-4). Vacia si no hace falta nada mas.',
            items: { type: Type.STRING },
          },
          summary: {
            type: Type.STRING,
            description: 'Una sola frase (max. 20 palabras) explicando que se consigue.',
          },
          steps: {
            type: Type.ARRAY,
            description: 'De 2 a 6 pasos muy breves, en orden, max. 25 palabras por paso.',
            items: { type: Type.STRING },
          },
        },
        required: ['name', 'usedIngredients', 'optionalIngredients', 'steps'],
      },
    },
  },
  required: ['recipes'],
};

/* ------------------------------------------------------------------------- *
 * PROMPTS  (la pieza mas delicada del MVP)
 * ------------------------------------------------------------------------- */

/**
 * PROMPT 1 - VISION / EXTRACCION DE INGREDIENTES
 *
 * ALCANCE DEL PRODUCTO: "QueCocino" no asume nevera. Una foto puede ser la
 * encimera, la despensa, la mesa del mercado o una bolsa de la compra, asi que
 * el prompt habla de ingredientes "esten donde esten" en lugar de pedir una
 * nevera.
 *
 * El riesgo no cambia: un modelo multimodal, si le das manga ancha, describe
 * la foto entera ("una encimera con un mando de television y un tarro"). Eso
 * envenena el paso 2 (recetas con "mando"), asi que el prompt delimita lo que
 * SI es comida, prohibe inventar y exige JSON estricto.
 *
 * Lo que el prompt YA NO hace es normalizar la salida (singular, minusculas,
 * sin marcas, deduplicado, tope de ingredientes): de eso se encarga
 * `normalizeIngredients` en codigo, que es determinista y no depende de que el
 * modelo obedezca. El prompt solo pide la forma JSON, y `responseSchema` la
 * impone de todas formas (ver `generationConfig`).
 *
 * MEJORAS POSIBLES (documentadas a proposito para la siguiente iteracion):
 *  - Se podria pedir tambien "confidence" por ingrediente y filtrar < 0.5
 *    antes de generar recetas (evita que un objeto dudoso acabe en un plato).
 *  - Con fotos muy llenas, mandar la imagen por regiones (crop) mejora el
 *    recall, igual que subir la resolucion (mediaResolution: HIGH).
 *  - Un "few-shot" con 2-3 ejemplos de fotos dificiles suele bajar mucho la
 *    tasa de falsos positivos en objetos de cocina.
 */
const INGREDIENTS_PROMPT = `Analiza esta imagen. Identifica ÚNICAMENTE los ingredientes comestibles que aparecen, ya estén crudos, envasados o preparados, y sin importar dónde estén colocados (nevera, encimera, mesa, despensa, mercado, etc.). Incluye frutas, verduras, carnes, pescados, lácteos, huevos, legumbres, cereales, condimentos y especias visibles. Ignora cualquier objeto no comestible (electrodomésticos, utensilios, envases vacíos, mandos, personas, etc.). Si no detectas ningún ingrediente comestible, devuelve una lista vacía. Devuelve la respuesta en JSON estricto con este formato: { "ingredients": ["ingrediente1", "ingrediente2", ...] }. No añadas texto fuera del JSON.`;

/**
 * PROMPT 2 - GENERACION DE RECETAS
 *
 * Aqui ya no hay imagen: el modelo solo ve el inventario. Lo importante es
 * evitar dos alucinaciones tipicas:
 *   a) Recetas que necesitan media despensa ("paella" con 3 ingredientes).
 *   b) Ingredientes inventados en "usedIngredients", que romperian la promesa
 *      del producto: "esto se hace con lo que hay en la foto".
 *
 * El prompt es deliberadamente CORTO y generico (chef creativo y practico,
 * maximo 6 pasos) para que valga con cualquier inventario: nevera, despensa,
 * compra del mercado... La separacion entre lo que hay y lo que falta vive en
 * el contrato JSON:
 *  - "usedIngredients": subconjunto LITERAL del inventario (lo que ya tienes).
 *  - "optionalIngredients": extras minimos que mejorarian la receta (lo que
 *    faltaria comprar). Antes esto se mencionaba en prosa dentro de "summary";
 *    ahora es un campo propio y por tanto se puede pintar sin parsear texto.
 *
 * OJO (para quien edite esto): el ejemplo JSON del prompt lista 4 campos, pero
 * el esquema real anade `summary` como campo OPCIONAL (una frase de gancho que
 * ya pinta RecipeCard). `responseSchema` manda sobre el ejemplo, asi que el
 * modelo puede devolverlo; si no lo devuelve, la tarjeta simplemente no muestra
 * esa linea. El contrato se mantiene tolerante en `normalizeRecipes`.
 *
 * MEJORAS POSIBLES:
 *  - Pasar tambien los "utensilios disponibles" para filtrar recetas de horno.
 *  - Usar streaming para mostrar la primera receta antes de terminar.
 */
function buildRecipesPrompt(ingredients: string[]): string {
  const inventory = ingredients.join(', ');

  return `Actúa como un chef creativo y práctico. Usando esta lista de ingredientes: ${inventory}. Sugiere ${MIN_RECIPES} recetas sencillas que se puedan preparar principalmente con ellos. Para cada receta indica: nombre, ingredientes de la lista que utiliza, ingredientes extra opcionales (mínimos), y pasos muy breves (máximo 6). Devuelve la respuesta en JSON estricto con este formato: { "recipes": [ { "name": "...", "usedIngredients": ["..."], "optionalIngredients": ["..."], "steps": ["..."] } ] }. No añadas texto fuera del JSON.`;
}

/* ------------------------------------------------------------------------- *
 * UTILIDADES DE PARSEO Y NORMALIZACION
 * ------------------------------------------------------------------------- *
 * Aunque responseMimeType + responseSchema deberian garantizar JSON valido,
 * nunca nos fiamos al 100% de una respuesta de red: validamos la forma en
 * tiempo de ejecucion. Es mucho mas barato que un crash en produccion.
 * ------------------------------------------------------------------------- */

/** Extrae JSON de un texto, tolerando ```json ... ``` por si acaso. */
function parseJsonLoosely(raw: string): unknown {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    // Ultimo recurso: recortar desde el primer { o [ hasta el ultimo } o ].
    const start = cleaned.search(/[{[]/);
    const end = Math.max(cleaned.lastIndexOf('}'), cleaned.lastIndexOf(']'));
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('Gemini devolvio una respuesta que no es JSON valido.');
  }
}

function toStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

/** Limpia, normaliza y deduplica la lista de ingredientes. */
function normalizeIngredients(value: unknown): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const raw of toStringList(value)) {
    const clean = raw
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .replace(/^[-*•\d.\s]+/, '')
      .trim();

    if (!clean || clean.length > 40) continue;

    // Deduplicado tolerante: "tomates" y "tomate" cuentan como el mismo.
    const key = clean.replace(/s$/, '');
    if (seen.has(key)) continue;

    seen.add(key);
    result.push(clean);
    if (result.length >= MAX_INGREDIENTS) break;
  }

  return result;
}

/** Valida y normaliza la lista de recetas devuelta por el modelo. */
function normalizeRecipes(value: unknown, ingredients: string[]): Recipe[] {
  if (!Array.isArray(value)) return [];

  const knownIngredients = new Set(ingredients);
  const recipes: Recipe[] = [];

  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Record<string, unknown>;

    // Contrato nuevo del prompt: "name" / "usedIngredients". Se aceptan los
    // nombres antiguos ("title" / "ingredientsUsed") por si el modelo, por
    // costumbre o por el ejemplo de un prompt cacheado, devuelve el formato
    // viejo: el parseo no depende de que acierte con la clave.
    const rawName = candidate.name ?? candidate.title;
    const title = typeof rawName === 'string' ? rawName.trim() : '';
    const steps = toStringList(candidate.steps)
      .map((step) => step.trim())
      .filter(Boolean);

    if (!title || steps.length === 0) continue;

    // Nos quedamos SOLO con ingredientes que existen en el inventario.
    // Defensa en profundidad: el prompt ya lo prohibe, esto lo garantiza.
    const ingredientsUsed = toStringList(candidate.usedIngredients ?? candidate.ingredientsUsed)
      .map((entry) => entry.toLowerCase().trim())
      .filter((entry) => knownIngredients.has(entry));

    recipes.push({
      title,
      summary: typeof candidate.summary === 'string' ? candidate.summary.trim() : '',
      ingredientsUsed: ingredientsUsed.length > 0 ? ingredientsUsed : ingredients.slice(0, 3),
      // El prompt pide "maximo 6 pasos"; el corte en codigo es la red de
      // seguridad para que la tarjeta no se convierta en un muro de texto.
      steps: steps.slice(0, 6),
    });

    if (recipes.length >= MAX_RECIPES) break;
  }

  return recipes;
}

/** Configuracion comun de generacion: JSON forzado + esquema + temperatura. */
function generationConfig(
  schema: Schema,
  temperature: number,
  thinkingLevel: ThinkingLevel,
  timeoutMs: number,
): GenerateContentConfig {
  return {
    // 1) Le pedimos JSON y solo JSON. Con esta opcion Gemini no puede devolver
    //    markdown ni prosa, que es lo que suele romper JSON.parse.
    responseMimeType: 'application/json',
    // 2) Y ademas le damos la forma exacta. Juntas son la garantia mas fuerte
    //    de que el payload encaja con lo que espera la UI de React.
    responseSchema: schema,
    // 3) La temperatura controla el "riesgo": bajisima para percibir objetos,
    //    media-baja para inventar recetas sin desvariar.
    temperature,
    // 4) Tope de tokens. OJO: en los modelos con razonamiento este tope cubre
    //    "pensamiento + respuesta", asi que se deja holgado; si se queda corto
    //    la respuesta llega truncada y el JSON no parsea. Solo se factura lo
    //    que realmente se genera.
    maxOutputTokens: 4096,
    // 5) Nivel de razonamiento. Bajo = menos tokens de pensamiento, menos
    //    latencia y menos coste. Para "leer" una foto no hace falta pensar
    //    mucho; para inventar recetas, un punto mas.
    thinkingConfig: { thinkingLevel },
    // 6) Corte de la peticion HTTP. Sin esto, si el modelo se queda pensando,
    //    el fetch no termina nunca y la funcion de Vercel muere por timeout sin
    //    devolver nada: la UI se queda "pillada". Con esto el SDK aborta y
    //    nosotros podemos responder con un error entendible.
    //
    // 7) Y MUY IMPORTANTE: `attempts: 1` apaga los reintentos INTERNOS del SDK.
    //    Por defecto @google/genai reintenta 5 veces con backoff exponencial
    //    (1s, 2s, 4s, 8s...) y considera reintentables los 429 y los 5xx. O sea
    //    que un 503 se convertia en ~20 s de espera silenciosa ANTES de llegar a
    //    nuestro respaldo, que a su vez volvia a reintentar 5 veces. Resultado:
    //    la funcion se moria por tiempo y la app se quedaba "pillada" para siempre.
    //    Aqui el unico reintento es el nuestro: un
    //    fallo claro e inmediato y, si toca, cambio de modelo.
    httpOptions: { timeout: timeoutMs, retryOptions: { attempts: 1 } },
  };
}

/**
 * Extrae el codigo HTTP de un error del SDK si lo trae.
 * `@google/genai` lanza `ApiError` con `status` numerico, pero no siempre:
 * un fallo de red no tiene status. De ahi que tambien miremos el texto.
 */
function errorStatus(error: unknown): number | null {
  if (error && typeof error === 'object') {
    const candidate = error as { status?: unknown; code?: unknown };
    if (typeof candidate.status === 'number') return candidate.status;
    if (typeof candidate.code === 'number') return candidate.code;
  }
  return null;
}

/**
 * ¿Merece la pena reintentar con otro modelo?
 *
 * Solo para fallos del LADO DEL MODELO (cuota, modelo retirado, saturacion).
 * Nunca para fallos del prompt: si la foto no se deja analizar por safety o el
 * JSON viene mal, el otro modelo dara el mismo problema y habremos gastado
 * cuota dos veces.
 */
function isFallbackWorthy(error: unknown): boolean {
  const status = errorStatus(error);
  if (status === 429 || status === 404 || status === 503) return true;

  const message = error instanceof Error ? error.message : String(error);
  return /429|RESOURCE_EXHAUSTED|quota|rate limit|404|NOT_FOUND|not found|503|UNAVAILABLE|overloaded/i.test(
    message,
  );
}

/** Una sola llamada al modelo: pide JSON, comprueba que hay texto y lo parsea. */
async function requestJson(
  client: GoogleGenAI,
  model: string,
  contents: GenerateContentParameters['contents'],
  config: GenerateContentConfig,
  timeoutMs: number,
): Promise<unknown> {
  // CORTE DURO (y por que hay DOS mecanismos).
  //
  // `httpOptions.timeout` se lo pasamos al SDK, pero no siempre corta la
  // peticion en vuelo: cuando Google se queda pensando, la promesa puede
  // seguir viva minutos. Eso es exactamente el sintoma "la app se queda
  // pillada": el navegador no recibe NADA y la funcion de Vercel muere por
  // `maxDuration` sin responder.
  //
  // Por eso hacemos dos cosas a la vez:
  //   1) `abortSignal` real: aborta la conexion HTTP del SDK.
  //   2) `Promise.race` con un reloj propio: aunque el SDK ignore el abort,
  //      nosotros devolvemos el error en el presupuesto y la action responde.
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(TIMEOUT_MESSAGE));
    }, timeoutMs);
  });

  try {
    const call = client.models.generateContent({
      model,
      contents,
      config: { ...config, abortSignal: controller.signal },
    });

    // Si el SDK falla DESPUES de que hayamos devuelto el timeout, esa promesa
    // ya no la espera nadie: sin este catch seria un unhandled rejection.
    call.catch(() => {});

    const response = await Promise.race([call, timeout]).catch((error: unknown) => {
      // Aunque el aborto lo gane el error del SDK (que llega como JSON crudo,
      // sin texto util), si NOSOTROS hemos disparado el reloj lo que toca es el
      // mensaje de timeout: es el que la UI sabe traducir.
      throw controller.signal.aborted ? new Error(TIMEOUT_MESSAGE) : error;
    });

    const text = response.text;
    if (!text) {
      throw new Error('Gemini devolvio una respuesta vacia.');
    }

    return parseJsonLoosely(text);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Unica puerta de entrada a la API: pide JSON, lo valida y lo devuelve ya
 * parseado. Centralizarlo aqui hace que anadir un prompt nuevo sea trivial.
 *
 * Nota del SDK nuevo (`@google/genai`):
 *  - Se llama a `client.models.generateContent({ model, contents, config })`.
 *  - El resultado expone `response.text` como PROPIEDAD (getter), no como
 *    `response.text()`. Llamarlo como funcion revienta en tiempo de ejecucion,
 *    y TypeScript no avisa porque `string` es truthy-ish y no es invocable...
 *    por eso lo dejamos escrito aqui.
 *
 * RESPALDO GRATUITO: si el modelo principal se queda sin cuota (429) o
 * desaparece del catalogo (404), reintentamos UNA vez con otro modelo que
 * tambien esta en la capa gratuita. Se reutiliza exactamente el mismo
 * contenido y la misma configuracion, asi que la respuesta es equivalente;
 * solo cambia contra que contador de cuota se factura la peticion.
 *
 * El reintento NO es a cualquier precio: si el presupuesto (`deadline`) ya no
 * da para otro intento decente, devolvemos el error original en vez de dejar al
 * usuario esperando a que la funcion de Vercel se corte por timeout.
 */
async function generateJson(params: {
  contents: GenerateContentParameters['contents'];
  schema: Schema;
  temperature: number;
  thinkingLevel: ThinkingLevel;
  /** Epoch (ms) en que se agota el presupuesto total del analisis. */
  deadline?: number;
}): Promise<unknown> {
  const client = getGeminiClient();
  const primary = getModelName();

  const firstTimeout = attemptTimeout(params.deadline);
  if (firstTimeout === null) throw new Error(TIMEOUT_MESSAGE);

  try {
    return await requestJson(
      client,
      primary,
      params.contents,
      generationConfig(params.schema, params.temperature, params.thinkingLevel, firstTimeout),
      firstTimeout,
    );
  } catch (error) {
    const fallback = getFallbackModelName();
    if (!fallback || !isFallbackWorthy(error)) throw error;

    const retryTimeout = attemptTimeout(params.deadline);
    if (retryTimeout === null) throw error;

    const reason = error instanceof Error ? error.message.split('\n')[0] : String(error);
    console.warn(`[gemini] ${primary} fallo (${reason}). Reintentando con ${fallback}...`);

    return requestJson(
      client,
      fallback,
      params.contents,
      generationConfig(params.schema, params.temperature, params.thinkingLevel, retryTimeout),
      retryTimeout,
    );
  }
}

/* ------------------------------------------------------------------------- *
 * API PUBLICA DEL MODULO
 * ------------------------------------------------------------------------- */

/**
 * PASO 1: imagen -> ingredientes.
 *
 * Enviamos la imagen como `inlineData` (base64) en lugar de pasarle a Gemini
 * la URL publica de Supabase. Motivos:
 *  - Es determinista: no dependemos de que Gemini pueda descargar nuestro
 *    bucket (firewalls, buckets que pasen a privados, URLs caducadas).
 *  - Controlamos mimeType y tamano exactos, que es lo que valida la API.
 *  - Si algun dia el bucket es privado, solo cambia quien descarga la imagen
 *    (nuestro servidor con una signed URL), no esta llamada.
 * Alternativa mas ligera (menos bytes en la peticion): `fileData.fileUri` con
 * la URL publica. Buena idea cuando las fotos empiecen a ser grandes.
 */
export async function extractIngredientsFromImage(
  image: {
    base64: string;
    mimeType: string;
  },
  options: { deadline?: number } = {},
): Promise<string[]> {
  const parsed = (await generateJson({
    contents: [
      { inlineData: { data: image.base64, mimeType: image.mimeType } },
      { text: INGREDIENTS_PROMPT },
    ],
    schema: INGREDIENTS_SCHEMA,
    // Temperatura casi a cero: queremos que "lea" la foto, no que improvise.
    temperature: 0.1,
    // Percibir objetos es una tarea de reconocimiento, no de razonamiento.
    thinkingLevel: ThinkingLevel.LOW,
    deadline: options.deadline,
  })) as { ingredients?: unknown };

  return normalizeIngredients(parsed?.ingredients);
}

/**
 * PASO 2: ingredientes -> recetas.
 * No se envia imagen: es una llamada de texto pura, mas rapida y barata.
 */
export async function suggestRecipesFromIngredients(
  ingredients: string[],
  options: { deadline?: number } = {},
): Promise<Recipe[]> {
  const parsed = (await generateJson({
    contents: [{ text: buildRecipesPrompt(ingredients) }],
    schema: RECIPES_SCHEMA,
    // Mas libertad creativa, pero sin desvariar.
    temperature: 0.6,
    // Un punto mas de razonamiento que en el paso 1: aqui hay que combinar
    // ingredientes y evitar recetas imposibles.
    thinkingLevel: ThinkingLevel.MEDIUM,
    deadline: options.deadline,
  })) as { recipes?: unknown };

  return normalizeRecipes(parsed?.recipes, ingredients);
}

