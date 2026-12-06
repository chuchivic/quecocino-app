'use server';

import { extractIngredientsFromImage, suggestRecipesFromIngredients } from '@/lib/gemini';
import { comprobarLimite, mensajeLimite } from '@/lib/limits';
import { enviarSugerencia } from '@/lib/suggestions';
import {
  MAX_IMAGE_BYTES,
  type AnalyzeResult,
  type ImagePayload,
  type SuggestionPayload,
  type SuggestionResult,
} from '@/lib/types';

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
 * Error "de los nuestros": un mensaje ya redactado en castellano, pensado para
 * que lo lea el usuario.
 *
 * POR QUE UNA CLASE Y NO UN STRING SUELTO: `toFriendlyMessage` decide que se
 * cuenta al usuario, y antes devolvia `error.message` como ultimo recurso. Asi,
 * cualquier mensaje de un tercero (SDK, red, JSON crudo de Google) podia acabar
 * en pantalla. Ahora solo se devuelve literal lo que salga de esta clase; el
 * resto se sustituye por un texto generico.
 */
class MensajeParaElUsuario extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MensajeParaElUsuario';
  }
}

/**
 * Topes de resolucion en pixeles.
 *
 * POR QUE EXISTEN: `MAX_IMAGE_BYTES` limita los BYTES, no los pixeles. Un PNG de
 * 30 KB puede declarar 50.000 x 50.000 px y reventar al descomprimirse (bomba de
 * descompresion). Aqui se corta antes de mandar nada a Gemini.
 *
 * 40 MP es holgado a proposito: el navegador reduce a ~1600 px, asi que un
 * usuario normal nunca se acerca. Solo salta con payloads fabricados a mano.
 */
const MAX_LADO_PX = 12_000;
const MAX_PIXELES = 40_000_000;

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
 * Lee el ancho y el alto REALES declarados en la cabecera de la imagen.
 *
 * POR QUE HACE FALTA: los magic bytes solo dicen "esto es un PNG". Un PNG puede
 * declarar 60.000 x 60.000 px en 16 bytes de cabecera y pesar 30 KB: al
 * descomprimirse ocupa GB. Gemini lo rechazaria (o peor, lo intentaria), asi que
 * se corta aqui. Tambien evita que un "JPEG" de 1x1 px se cuele como foto.
 *
 * Se lee a mano en vez de con una libreria porque son 3 formatos y 40 lineas:
 * meter un decodificador de imagenes en el servidor solo por esto no compensa.
 * Devuelve `null` cuando no sabe leerlo (HEIC/HEIF), y en ese caso NO se bloquea:
 * preferimos dejar pasar una foto legitima de iPhone a rechazarla por error.
 */
function leerDimensiones(
  buffer: Buffer,
  mimeType: string,
): { width: number; height: number } | null {
  try {
    if (mimeType === 'image/png') {
      // PNG: firma (8) + longitud (4) + "IHDR" (4) + ancho (4) + alto (4).
      if (buffer.length < 24) return null;
      return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
    }

    if (mimeType === 'image/jpeg') {
      // JPEG: cadena de segmentos 0xFF<marker>. El tamano esta en el SOF.
      let offset = 2;
      while (offset + 9 < buffer.length) {
        if (buffer[offset] !== 0xff) {
          offset += 1;
          continue;
        }

        const marcador = buffer[offset + 1];
        if (marcador === 0xff) {
          offset += 1; // relleno entre segmentos
          continue;
        }
        // Marcadores que no llevan longitud detras.
        if (marcador === 0xd8 || marcador === 0x01 || (marcador >= 0xd0 && marcador <= 0xd7)) {
          offset += 2;
          continue;
        }

        const longitud = buffer.readUInt16BE(offset + 2);
        if (longitud < 2) return null;

        // SOF0..SOF15 llevan las dimensiones. Se excluyen DHT (C4), JPG (C8) y
        // DAC (CC), que comparten rango pero no son SOF.
        const esSof =
          marcador >= 0xc0 &&
          marcador <= 0xcf &&
          marcador !== 0xc4 &&
          marcador !== 0xc8 &&
          marcador !== 0xcc;

        if (esSof) {
          return {
            height: buffer.readUInt16BE(offset + 5),
            width: buffer.readUInt16BE(offset + 7),
          };
        }

        offset += 2 + longitud;
      }
      return null;
    }

    if (mimeType === 'image/webp' && buffer.length >= 30) {
      const trozo = buffer.toString('ascii', 12, 16);

      // VP8X (extendido): ancho y alto de 24 bits, "valor - 1".
      if (trozo === 'VP8X') {
        return {
          width: 1 + buffer.readUIntLE(24, 3),
          height: 1 + buffer.readUIntLE(27, 3),
        };
      }

      // VP8 (con perdida): cabecera fija y luego dos enteros de 14 bits.
      if (trozo === 'VP8 ') {
        return {
          width: buffer.readUInt16LE(26) & 0x3fff,
          height: buffer.readUInt16LE(28) & 0x3fff,
        };
      }

      // VP8L (sin perdida): dimensiones empaquetadas en 32 bits.
      if (trozo === 'VP8L' && buffer.length >= 25) {
        const bits = buffer.readUInt32LE(21);
        return {
          width: 1 + (bits & 0x3fff),
          height: 1 + ((bits >> 14) & 0x3fff),
        };
      }
    }

    return null;
  } catch {
    // Cabecera truncada o rara: se trata como "no lo se" y no se bloquea.
    return null;
  }
}

/** Corta las imagenes con resolucion absurda. Lanza un error legible. */
function comprobarDimensiones(buffer: Buffer, mimeType: string): void {
  const dimensiones = leerDimensiones(buffer, mimeType);
  if (!dimensiones) return;

  const { width, height } = dimensiones;

  if (width <= 0 || height <= 0) {
    throw new MensajeParaElUsuario('La foto llegó dañada. Vuelve a intentarlo.');
  }

  if (width > MAX_LADO_PX || height > MAX_LADO_PX || width * height > MAX_PIXELES) {
    console.warn('[analyze] imagen rechazada por resolucion', { width, height });
    throw new MensajeParaElUsuario(
      'Esa imagen tiene una resolución demasiado alta para analizarla. ' +
        'Haz la foto con la cámara o elige una versión más ligera.',
    );
  }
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
    throw new MensajeParaElUsuario('No hemos recibido la foto. Vuelve a intentarlo.');
  }

  // Tolerancia: si llega con el prefijo `data:image/jpeg;base64,`, lo quitamos.
  const comma = raw.startsWith('data:') ? raw.indexOf(',') : -1;
  const base64 = comma === -1 ? raw : raw.slice(comma + 1);

  if (base64.length > MAX_BASE64_CHARS) {
    throw new MensajeParaElUsuario(
      'La foto es demasiado grande. Prueba con una imagen más ligera.',
    );
  }

  if (base64.length === 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    throw new MensajeParaElUsuario('La foto llegó dañada. Vuelve a intentarlo.');
  }

  const buffer = Buffer.from(base64, 'base64');

  if (buffer.byteLength === 0) {
    throw new MensajeParaElUsuario('La foto llegó vacía. Vuelve a intentarlo.');
  }

  if (buffer.byteLength > MAX_IMAGE_BYTES) {
    throw new MensajeParaElUsuario(
      'La foto es demasiado grande. Prueba con una imagen más ligera.',
    );
  }

  const declared = (input.mimeType ?? '').split(';')[0].trim().toLowerCase();
  const sniffed = sniffImageMime(buffer);

  if (!sniffed) {
    throw new MensajeParaElUsuario(
      'El archivo no es una imagen válida (JPG, PNG, WEBP o HEIC).',
    );
  }

  // Mandan los bytes; el MIME declarado solo desempata entre variantes del
  // mismo contenedor (HEIC vs HEIF).
  const isHeif = sniffed === 'image/heic' && declared === 'image/heif';
  const mimeType = isHeif ? 'image/heif' : sniffed;

  // Segunda frontera: los BYTES ya estan acotados, ahora la RESOLUCION. Una
  // imagen de 30 KB puede declarar 50.000 x 50.000 px (bomba de descompresion).
  comprobarDimensiones(buffer, mimeType);

  return { base64, mimeType };
}

/** Traduce errores tecnicos a mensajes que un humano puede entender. */
function toFriendlyMessage(error: unknown): string {
  // Primero lo nuestro: si el error ya lo hemos redactado nosotros (validacion
  // de la foto, limite de uso), va tal cual. Se comprueba ANTES de los regex
  // para que ningun patron de terceros pueda reescribir nuestro mensaje.
  if (error instanceof MensajeParaElUsuario) {
    return error.message;
  }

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
  // separarlos: medido el 2026-12-05, la capa gratuita permite 20 peticiones al
  // dia por modelo (comprobado con gemini-4-hydrogen; la del modelo lite que
  // usamos ahora se mide con `npm run gemini:check --probe`). Con ese tope,
  // "espera un momento" seria mentira.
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

  // Red final: NUNCA devolvemos el mensaje crudo de un tercero. Antes se hacia
  // `return message` y eso dejaba escapar texto del SDK, de la red o del JSON
  // del proveedor a la pantalla del usuario.
  return 'No hemos podido analizar la foto. Inténtalo de nuevo en un momento.';
}

/**
 * Resumen de un error apto para logs.
 *
 * POR QUE NO SE LOGUEA EL ERROR ENTERO: el SDK y la red meten en el error el
 * cuerpo completo de la respuesta de Google, que puede incluir eco de la
 * peticion. Con nombre, mensaje recortado y codigo HTTP sobra para depurar.
 */
function resumenError(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) {
    return { tipo: typeof error };
  }

  const status = (error as { status?: unknown }).status;
  return {
    nombre: error.name,
    mensaje: error.message.replace(/\s+/g, ' ').slice(0, 300),
    ...(typeof status === 'number' ? { status } : {}),
  };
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
    // 0) FRENO DE MANO: lo primero, antes de tocar la foto.
    //
    // POR QUE AQUI Y NO MAS ABAJO: la action es publica, y un bucle de 20 POST
    // agota la cuota gratuita del dia en segundos (20 peticiones/dia = ~10
    // analisis). Si el limite estuviera despues de decodificar, ese bucle
    // seguiria costandonos ancho de banda y memoria. OJO: esta llamada CONSUME
    // cupo, no solo consulta.
    const limite = await comprobarLimite();
    if (!limite.permitido) {
      return { ok: false, error: mensajeLimite(limite) };
    }

    // 1) Frontera de seguridad: tipo, tamano, resolucion y bytes reales.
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
      // Cuantas balas le quedan a esta IP hoy: sirve para ver si el tope se
      // queda corto con los usuarios reales antes de que se quejen.
      restantesHoy: limite.restantesHoy,
    });

    return { ok: true, ingredients, recipes };
  } catch (error) {
    // Log saneado en el servidor (Vercel -> Logs) para poder depurar sin volcar
    // la respuesta cruda del proveedor en los logs.
    console.error('[analyzeIngredients] error:', resumenError(error));
    return { ok: false, error: toFriendlyMessage(error) };
  }
}

/**
 * ===========================================================================
 *  Server Action "manda tu sugerencia" (boton flotante)
 * ===========================================================================
 * POR QUE AQUI Y NO EN UN API ROUTE: el formulario la importa y la llama como
 * una funcion async normal, sin fetch manual y sin tipos duplicados. Ademas,
 * Next le aplica la proteccion de origen/CSRF por defecto, que es justo lo que
 * quieres en un formulario publico que acaba en tu movil.
 *
 * QUE HACE EL SERVIDOR (y por que no se fia del cliente): el formulario ya
 * limita a 1000 caracteres, pero cualquiera puede llamar a esta accion
 * directamente. Toda la validacion real vive en lib/suggestions.ts: honeypot,
 * longitudes y cupo por IP.
 *
 * DONDE ACABA EL TEXTO: en tu WhatsApp, pero NO automaticamente. El servidor
 * solo devuelve un enlace `wa.me` con el texto escrito; el numero de destino no
 * esta en el HTML ni en el bundle del navegador. El usuario le da a enviar desde
 * su propia app. Si falta configuracion, el texto queda en los logs de Vercel
 * con el prefijo `[sugerencia]`. Ver lib/suggestions.ts y DEPLOY.md §3 bis.
 * ===========================================================================
 */
export async function sendSuggestion(payload: SuggestionPayload): Promise<SuggestionResult> {
  return enviarSugerencia(payload);
}

