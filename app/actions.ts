'use server';

import { extractIngredientsFromImage, suggestRecipesFromIngredients } from '@/lib/gemini';
import { MAX_IMAGE_BYTES, type AnalyzeResult, type ImagePayload } from '@/lib/types';

/**
 * ===========================================================================
 *  app/actions.ts - Server Action "analiza mi foto y dime que cocino"
 * ===========================================================================
 * POR QUE UNA SERVER ACTION Y NO UNA API ROUTE:
 *  - El cliente la importa y la llama como una funcion async normal, sin
 *    fetch manual, sin URLs que mantener y sin tipos duplicados.
 *  - Se ejecuta SIEMPRE en el servidor: aqui vive GEMINI_API_KEY, que jamas
 *    debe viajar al navegador.
 *  - Next.js le aplica proteccion de origen/CSRF por defecto.
 *  - Acepta un cuerpo de hasta 4 MB (next.config.js), que es justo lo que
 *    necesitamos para llevar la foto en base64.
 * Si algun dia hay que consumirla desde fuera (app nativa), basta envolverla
 * en un route handler que llame a esta misma funcion.
 *
 * FLUJO COMPLETO (sin almacenamiento intermedio):
 *   navegador --(reduce a JPEG 1600 px y quita el EXIF)--> base64
 *   navegador --(analyzeIngredients({ base64, mimeType }))--> esta accion
 *   esta accion --(Gemini #1 ingredientes, #2 recetas)--> AnalyzeResult
 *
 * LA FOTO NO SE GUARDA EN NINGUN SITIO: ni disco, ni bucket, ni base de datos.
 * Vive en memoria mientras dura la peticion y se descarta al responder. En el
 * dispositivo solo se guarda el TEXTO de las recetas (lib/history.ts), nunca
 * la imagen.
 *
 * PRIVACIDAD, DICHO SIN TRAMPAS: "no se guarda" no significa "no sale del
 * movil". La foto SI viaja a Google Gemini para poder leerla; lo que no hay
 * es una copia nuestra en ningun sitio.
 * ===========================================================================
 */

/**
 * Presupuesto total (ms) para analizar una foto: Gemini #1 + Gemini #2.
 *
 * POR QUE EXISTE: Vercel corta la funcion al llegar a `maxDuration` (60 s, ver
 * app/layout.tsx). Si nos pasamos, el navegador no recibe NADA y la UI se queda
 * "pillada" con la ruleta. Con este presupuesto el servidor se corta a si mismo
 * ANTES de que lo mate la plataforma y devuelve un error en castellano.
 *
 * 45 s deja 15 s de margen para el arranque en frio y el propio corte. Dentro
 * de ese presupuesto, cada llamada a Gemini se lleva como maximo 20 s por
 * intento (ver lib/gemini.ts).
 */
const ANALYSIS_BUDGET_MS = 45_000;

/**
 * Tope de caracteres base64 aceptados (~4/3 de `MAX_IMAGE_BYTES`, con holgura
 * para el padding). Se comprueba ANTES de decodificar: asi una peticion
 * manipulada no nos hace reservar memoria de mas.
 */
const MAX_BASE64_CHARS = Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 64;

/**
 * Averigua el tipo real leyendo los "magic bytes".
 *
 * POR QUE NO NOS FIAMOS DEL `mimeType` QUE MANDA EL NAVEGADOR: lo elige el
 * cliente (o quien sea que llame a la action) y puede no coincidir con el
 * contenido. Con esto, un ejecutable renombrado a .jpg se rechaza aqui y no
 * llega nunca a gastar cuota de Gemini.
 */
function sniffImageMime(buffer: Buffer): string | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }

  // HEIC/HEIF: caja `ftyp` con marca de Apple o del estandar.
  if (buffer.length >= 12 && buffer.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buffer.toString('ascii', 8, 12);
    if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1|heif)$/.test(brand)) return 'image/heic';
  }

  return null;
}

/**
 * Valida la foto que llega del navegador y la deja lista para Gemini.
 *
 * Es la frontera de seguridad del proyecto: la Server Action es publica, asi
 * que aqui se comprueba TODO (tamano, que sea base64 de verdad y que los bytes
 * correspondan a una imagen) antes de gastar una sola llamada al modelo.
 */
function decodeImagePayload(input: ImagePayload): ImagePayload {
  const raw = typeof input?.base64 === 'string' ? input.base64.trim() : '';
  if (!raw) {
    throw new Error('No hemos recibido la foto. Vuelve a intentarlo.');
  }

  // Tolerancia: si llega con el prefijo `data:image/jpeg;base64,`, lo quitamos.
  const comma = raw.startsWith('data:') ? raw.indexOf(',') : -1;
  const base64 = comma === -1 ? raw : raw.slice(comma + 1);

  if (base64.length > MAX_BASE64_CHARS) {
    throw new Error('La foto es demasiado grande. Prueba con una imagen más ligera.');
  }

  if (base64.length === 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    throw new Error('La foto llegó dañada. Vuelve a intentarlo.');
  }

  const buffer = Buffer.from(base64, 'base64');

  if (buffer.byteLength === 0) {
    throw new Error('La foto llegó vacía. Vuelve a intentarlo.');
  }

  if (buffer.byteLength > MAX_IMAGE_BYTES) {
    throw new Error('La foto es demasiado grande. Prueba con una imagen más ligera.');
  }

  const declared = (input.mimeType ?? '').split(';')[0].trim().toLowerCase();
  const sniffed = sniffImageMime(buffer);

  if (!sniffed) {
    throw new Error('El archivo no es una imagen válida (JPG, PNG, WEBP o HEIC).');
  }

  // Mandan los bytes; el MIME declarado solo desempata entre variantes del
  // mismo contenedor (HEIC vs HEIF).
  const isHeif = sniffed === 'image/heic' && declared === 'image/heif';

  return { base64, mimeType: isHeif ? 'image/heif' : sniffed };
}

/** Traduce errores tecnicos a mensajes que un humano puede entender. */
function toFriendlyMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);

  if (/API_KEY|api key|unauthorized|permission|403/i.test(message)) {
    return 'La clave de Gemini no es válida o no tiene permisos. Revisa GEMINI_API_KEY.';
  }
  // 400 INVALID_ARGUMENT con "Unable to process input image": Gemini ha recibido
  // los bytes pero no ha podido decodificarlos (fotos corruptas o truncadas,
  // recortes de 0 px, formatos que el decodificador no traga). No es un problema
  // del prompt ni de la cuota, así que no reintentamos con el modelo de respaldo
  // (daría el mismo 400): pedimos otra foto y seguimos.
  if (
    /INVALID_ARGUMENT|invalid argument|Unable to process input image|invalid image|unsupported image/i.test(
      message,
    )
  ) {
    return (
      'No hemos podido leer esta foto (parece incompleta o en un formato que la IA no entiende). ' +
      'Prueba a hacerla de nuevo o a convertirla a JPG antes de subirla.'
    );
  }
  // 503 = modelo saturado (lo más habitual en la capa gratuita). Lo ponemos
  // ANTES que la cuota porque el mensaje de Google dice "high demand", no 429.
  if (/503|UNAVAILABLE|high demand|overloaded|saturad/i.test(message)) {
    return (
      'Gemini está saturado ahora mismo (es gratis, así que a veces no da abasto). ' +
      'Espera unos segundos y vuelve a intentarlo.'
    );
  }
  // La cuota gratuita es POR MODELO y tiene dos topes: por minuto (RPM) y por
  // dia (RPD). Google los distingue en el texto del error ("requests per day
  // limit exceeded" frente a "requests per minute"), asi que merece la pena
  // separarlos: medido el 2026-12-05, gemini-4-hydrogen permite 20 peticiones
  // al dia en capa gratuita. Con ese tope, "espera un momento" seria mentira.
  if (/per day|daily limit|day limit/i.test(message)) {
    return (
      'Se ha agotado el límite gratuito de Gemini para hoy (se repone a medianoche, ' +
      'hora del Pacífico). Mañana podrás volver a analizar fotos.'
    );
  }
  if (/quota|429|rate limit|resource_exhausted/i.test(message)) {
    return 'Hemos alcanzado el límite gratuito de Gemini. Espera un momento y vuelve a intentarlo.';
  }
  if (/SAFETY|blocked|finish_reason/i.test(message)) {
    return 'No hemos podido analizar la imagen por las políticas de seguridad del modelo. Prueba con otra foto.';
  }
  // `tardando demasiado` es nuestro propio TIMEOUT_MESSAGE (lib/gemini.ts),
  // que salta cuando se agota el presupuesto de tiempo del análisis.
  // `DEADLINE_EXCEEDED` / 504 es lo mismo pero dicho por Google: también es
  // "espera y reintenta", no un fallo de la foto.
  if (
    /timeout|timed out|ETIMEDOUT|aborted|tardando demasiado|network|DEADLINE_EXCEEDED|deadline exceeded|504/i.test(
      message,
    )
  ) {
    return 'La IA ha tardado demasiado en responder. Inténtalo de nuevo en un momento.';
  }
  if (/fetch failed|ENOTFOUND/i.test(message)) {
    return 'No hemos podido contactar con el servicio de IA. Inténtalo de nuevo en unos segundos.';
  }

  // Si lo que llega es el JSON crudo del proveedor ({"error":{"code":400,...}}),
  // NO se lo enseñamos al usuario: es ilegible y además filtra detalles internos.
  // Con los mapeos de arriba ya cubrimos los casos frecuentes; esto es la red.
  if (/^\s*[{[]/.test(message)) {
    return 'No hemos podido procesar la respuesta de la IA. Inténtalo de nuevo en un momento.';
  }

  // Errores propios ya redactados en castellano (decodeImagePayload).
  return message;
}

/**
 * Punto de entrada: recibe la foto ya preparada y devuelve ingredientes +
 * recetas. Nunca lanza hacia el cliente: siempre devuelve un objeto con `ok`,
 * para que la UI pueda pintar un estado de error amable y reintentable.
 */
export async function analyzeIngredients(image: ImagePayload): Promise<AnalyzeResult> {
  // Reloj del analisis. Arranca antes de validar porque todo cuenta.
  const startedAt = Date.now();
  const deadline = startedAt + ANALYSIS_BUDGET_MS;

  try {
    // 1) Frontera de seguridad: tipo, tamano y bytes reales.
    const prepared = decodeImagePayload(image);

    // 2) Gemini #1: "que comida hay aqui" (vision -> lista de ingredientes).
    const ingredients = await extractIngredientsFromImage(prepared, { deadline });

    if (ingredients.length === 0) {
      // Cortocircuito importante: si no hay ingredientes NO llamamos al prompt
      // de recetas (gastaria cuota para devolver una lista vacia igualmente).
      console.info('[analyze] sin ingredientes', { ms: Date.now() - startedAt });
      return {
        ok: false,
        error:
          'No hemos detectado ingredientes en la foto. Prueba con otra donde se vean bien los alimentos.',
      };
    }

    // 3) Gemini #2: "que cocino con esto" (lista -> recetas). Hereda el mismo
    //    `deadline`, asi que solo puede gastar el tiempo que sobro del paso 2.
    const recipes = await suggestRecipesFromIngredients(ingredients, { deadline });

    if (recipes.length === 0) {
      return {
        ok: false,
        error:
          'Hemos visto ingredientes, pero no se nos ocurre ninguna receta coherente con ellos. ' +
          'Prueba con una foto en la que se vea más variedad.',
      };
    }

    // Telemetria minima para los logs de Vercel: sin datos personales, sirve
    // para vigilar latencia y confirmar que el payload no se dispara.
    console.info('[analyze] ok', {
      ms: Date.now() - startedAt,
      kb: Math.round(((prepared.base64.length * 3) / 4) / 1024),
      ingredients: ingredients.length,
      recipes: recipes.length,
      seasonings: recipes.reduce((total, recipe) => total + recipe.seasonings.length, 0),
    });

    return { ok: true, ingredients, recipes };
  } catch (error) {
    // Log completo en el servidor (Vercel -> Logs) para poder depurar.
    console.error('[analyzeIngredients] error:', error);
    return { ok: false, error: toFriendlyMessage(error) };
  }
}
