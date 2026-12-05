'use server';

import { extractIngredientsFromImage, suggestRecipesFromIngredients } from '@/lib/gemini';
import type { AnalyzeResult } from '@/lib/types';

/**
 * ===========================================================================
 *  app/actions.ts - Server Action "analizar foto de ingredientes"
 * ===========================================================================
 * POR QUE UNA SERVER ACTION Y NO UNA API ROUTE:
 *  - El cliente la importa y la llama como una funcion async normal, sin
 *    fetch manual, sin URLs que mantener y sin tipos duplicados.
 *  - Se ejecuta SIEMPRE en el servidor: aqui vive GEMINI_API_KEY, que jamas
 *    debe viajar al navegador.
 *  - Next.js le aplica proteccion de origen/CSRF por defecto.
 * Si algun dia hay que consumirla desde fuera (app nativa), basta envolverla
 * en un route handler que llame a esta misma funcion.
 *
 * FLUJO COMPLETO (sin cambios; solo se amplio el alcance de la foto: vale
 * cualquier foto de ingredientes, no solo el interior de una nevera):
 *   navegador --(sube foto)--> Supabase Storage --> URL publica
 *   navegador --(analyzeFridgeImage(url))--> esta accion --> Gemini x2
 *   esta accion --(AnalyzeResult)--> navegador --> tarjetas de recetas
 * ===========================================================================
 */

/** Tope duro del lado servidor: 8 MB por imagen (igual que en el cliente). */
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/**
 * Presupuesto total (ms) para analizar una foto: descarga + Gemini #1 + Gemini #2.
 *
 * POR QUE EXISTE: Vercel corta la funcion al llegar a `maxDuration` (60 s, ver
 * app/layout.tsx). Si nos pasamos, el navegador no recibe NADA y la UI se queda
 * "pillada" con la ruleta. Con este presupuesto el servidor se corta a si mismo
 * ANTES de que lo mate la plataforma y devuelve un error en castellano.
 *
 * 45 s deja 15 s de margen para el arranque en frio, la descarga de la imagen y
 * el propio corte. Dentro de ese presupuesto, cada llamada a Gemini se lleva
 * como maximo 20 s por intento (ver lib/gemini.ts).
 */
const ANALYSIS_BUDGET_MS = 45_000;

/**
 * MIME permitidos. Gemini soporta estos formatos; enviarle otra cosa
 * (pdf, svg...) solo produce errores confusos.
 */
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

/**
 * Validacion de la URL recibida.
 *
 * POR QUE IMPORTA (SSRF): esta accion hace un fetch de una URL que llega
 * desde el navegador. Sin validar, cualquiera podria pedirnos que
 * descarguemos http://169.254.169.254/... (metadatos de la nube) o cualquier
 * host interno de la red. Exigimos HTTPS + que el host sea el de Supabase.
 */
function assertTrustedImageUrl(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('La URL de la imagen no es valida.');
  }

  if (url.protocol !== 'https:') {
    throw new Error('La imagen debe servirse por HTTPS.');
  }

  const supabaseHost = process.env.NEXT_PUBLIC_SUPABASE_URL
    ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname
    : null;

  if (!supabaseHost || url.hostname !== supabaseHost) {
    throw new Error('La imagen debe estar alojada en el bucket de Supabase del proyecto.');
  }

  return url;
}

/**
 * Tope para descargar la foto de Storage.
 *
 * Sin tope, un Storage lento (o una URL que se queda a medias) deja la action
 * esperando sin limite: otro camino para el "se queda pillada". 10 s es de
 * sobra para un objeto de como mucho 8 MB en el mismo Supabase.
 */
const DOWNLOAD_TIMEOUT_MS = 10_000;

/**
 * Descarga la imagen publica y la convierte a base64.
 * Se hace en el servidor para validar tipo y tamano ANTES de gastar una
 * llamada a Gemini, y para no depender de que Gemini descargue la URL.
 */
async function downloadImageAsBase64(
  url: URL,
): Promise<{ base64: string; mimeType: string }> {
  let response: Response;
  try {
    response = await fetch(url, {
      cache: 'no-store',
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
  } catch {
    // AbortSignal.timeout lanza TimeoutError; cualquier fallo de red cae aqui.
    throw new Error('No pudimos descargar la foto (tardo demasiado o fallo la red). Intentalo de nuevo.');
  }

  if (!response.ok) {
    throw new Error(`No pudimos leer la imagen de Storage (HTTP ${response.status}).`);
  }

  const headerType = (response.headers.get('content-type') ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();

  if (headerType && !headerType.startsWith('image/')) {
    throw new Error('El archivo subido no es una imagen.');
  }

  const mimeType = ALLOWED_MIME_TYPES.has(headerType) ? headerType : 'image/jpeg';

  const buffer = Buffer.from(await response.arrayBuffer());

  if (buffer.byteLength === 0) {
    throw new Error('La imagen esta vacia.');
  }
  if (buffer.byteLength > MAX_IMAGE_BYTES) {
    throw new Error('La imagen es demasiado grande (maximo 8 MB).');
  }

  return { base64: buffer.toString('base64'), mimeType };
}

/** Traduce errores tecnicos a mensajes que un humano puede entender. */
function toFriendlyMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);

  if (/API_KEY|api key|unauthorized|permission|403/i.test(message)) {
    return 'La clave de Gemini no es valida o no tiene permisos. Revisa GEMINI_API_KEY.';
  }
  // 400 INVALID_ARGUMENT con "Unable to process input image": Gemini ha recibido
  // los bytes pero no ha podido decodificarlos (fotos corruptas o truncadas,
  // recortes de 0 px, formatos que el decodificador no traga). No es un problema
  // del prompt ni de la cuota, asi que no reintentamos con el modelo de respaldo
  // (daria el mismo 400): pedimos otra foto y seguimos.
  if (/INVALID_ARGUMENT|invalid argument|Unable to process input image|invalid image|unsupported image/i.test(message)) {
    return (
      'No he podido leer esta foto (parece incompleta o en un formato que la IA no entiende). ' +
      'Prueba a hacerla de nuevo o a convertirla a JPG antes de subirla.'
    );
  }
  // 503 = modelo saturado (lo mas habitual en la capa gratuita). Lo ponemos
  // ANTES que la cuota porque el mensaje de Google dice "high demand", no 429.
  if (/503|UNAVAILABLE|high demand|overloaded|saturad/i.test(message)) {
    return (
      'Gemini esta saturado ahora mismo (es gratis, asi que a veces no da abasto). ' +
      'Espera unos segundos y vuelve a intentarlo.'
    );
  }
  if (/quota|429|rate limit|resource_exhausted/i.test(message)) {
    return 'Hemos alcanzado el limite gratuito de Gemini. Espera un momento y vuelve a intentarlo.';
  }
  if (/SAFETY|blocked|finish_reason/i.test(message)) {
    return 'La imagen no se pudo analizar por las politicas de seguridad del modelo. Prueba con otra foto.';
  }
  // `tardando demasiado` es nuestro propio TIMEOUT_MESSAGE (lib/gemini.ts),
  // que salta cuando se agota el presupuesto de tiempo del analisis.
  // `DEADLINE_EXCEEDED` / 504 es lo mismo pero dicho por Google: tambien es
  // "espera y reintenta", no un fallo de la foto.
  if (
    /timeout|timed out|ETIMEDOUT|aborted|tardando demasiado|network|DEADLINE_EXCEEDED|deadline exceeded|504/i.test(
      message,
    )
  ) {
    return 'La IA ha tardado demasiado en responder. Intentalo de nuevo en un momento.';
  }
  if (/fetch failed|ENOTFOUND/i.test(message)) {
    return 'No pudimos contactar con el servicio de IA. Intentalo de nuevo en unos segundos.';
  }

  // Si lo que llega es el JSON crudo del proveedor ({"error":{"code":400,...}}),
  // NO se lo ensenamos al usuario: es ilegible y ademas filtra detalles internos.
  // Con los mapeos de arriba ya cubrimos los casos frecuentes; esto es la red.
  if (/^\s*[{[]/.test(message)) {
    return 'No he podido procesar la respuesta de la IA. Intentalo de nuevo en un momento.';
  }

  // Errores propios ya redactados (assertTrustedImageUrl / downloadImageAsBase64).
  return message;
}

/**
 * Punto de entrada: recibe la URL publica de la foto y devuelve ingredientes
 * + recetas. Nunca lanza hacia el cliente: siempre devuelve un objeto con
 * `ok`, para que la UI pueda pintar un estado de error amable.
 */
export async function analyzeFridgeImage(imageUrl: string): Promise<AnalyzeResult> {
  // Reloj del analisis. Se arranca ANTES de la descarga porque todo cuenta.
  const deadline = Date.now() + ANALYSIS_BUDGET_MS;

  try {
    const trustedUrl = assertTrustedImageUrl(imageUrl);

    // 1) Descargamos la foto una sola vez y la preparamos para Gemini.
    const image = await downloadImageAsBase64(trustedUrl);

    // 2) Gemini #1: "que comida hay aqui" (vision -> lista de ingredientes).
    const ingredients = await extractIngredientsFromImage(image, { deadline });

    if (ingredients.length === 0) {
      // Cortocircuito importante: si no hay ingredientes NO llamamos al prompt
      // de recetas (gastaria cuota para devolver una lista vacia igualmente).
      return {
        ok: false,
        error: 'No he detectado ingredientes en la foto. Prueba con otra donde se vean bien los alimentos.',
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
          'Prueba con una foto en la que se vea mas variedad.',
      };
    }

    return { ok: true, imageUrl, ingredients, recipes };
  } catch (error) {
    // Log completo en el servidor (Vercel -> Logs) para poder depurar.
    console.error('[analyzeFridgeImage] error:', error);
    return { ok: false, error: toFriendlyMessage(error) };
  }
}

