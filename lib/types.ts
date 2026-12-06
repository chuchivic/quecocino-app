/**
 * Tipos compartidos entre el cliente (navegador) y el servidor (Server Action).
 *
 * IMPORTANTE: este archivo solo debe contener TIPOS + constantes inocuas.
 * Nunca importes aqui el SDK de Gemini ni claves de entorno: el cliente
 * tambien importa este modulo y no queremos filtrar codigo de servidor.
 */

/**
 * Especia o hierba que REALZA una receta concreta.
 *
 * No es un ingrediente que falte (eso es `optionalIngredients`): es el detalle
 * que convierte una cena correcta en una buena cena, y casi siempre ya esta en
 * el especiero de casa. De ahi que `amount`/`when`/`why` sean opcionales: el
 * modelo puede devolver solo el nombre y la tarjeta sigue funcionando.
 */
export type Seasoning = {
  /** Nombre en minusculas, ej: "tomillo". */
  name: string;
  /** Cantidad aproximada, ej: "1/2 cucharadita". */
  amount?: string;
  /** Momento de anadirla, ej: "en el sofrito". */
  when?: string;
  /** Por que realza este plato, ej: "liga con el pollo y la patata". */
  why?: string;
};

/** Una receta generada por Gemini. */
export type Recipe = {
  /** Nombre corto y apetecible, ej: "Tortilla de calabacin y queso". */
  title: string;
  /** Una frase que explica por que funciona / que se consigue. */
  summary: string;
  /** Subconjunto EXACTO de los ingredientes detectados en la foto. */
  ingredientsUsed: string[];
  /**
   * Lo que NO tienes y mejoraria el plato ("te falta: nata"). Nunca bloquea la
   * receta: es informacion para decidir o para la lista de la compra.
   */
  optionalIngredients: string[];
  /** De 0 a 3 especias que realzan el plato, con dosis y momento. */
  seasonings: Seasoning[];
  /** Pasos muy breves (2-6), pensados para leer en el movil mientras cocinas. */
  steps: string[];
};

/**
 * Foto ya preparada en el navegador (reducida a JPEG ~1600 px y sin EXIF).
 * Viaja en base64 dentro de la Server Action: no se sube a ningun sitio ni se
 * guarda en ningun sitio.
 */
export type ImagePayload = {
  /** Bytes de la imagen en base64, SIN el prefijo `data:`. */
  base64: string;
  /** MIME real (el servidor lo vuelve a comprobar leyendo los magic bytes). */
  mimeType: string;
};

/**
 * Tope de bytes de la imagen que viaja en la peticion.
 *
 * POR QUE 2,8 MB: el cuerpo de una Server Action esta limitado a 4 MB
 * (`next.config.js`) y base64 infla un ~33 %, asi que 2,8 MB de imagen dejan
 * ~3,7 MB de payload. Con la recompresion a 1600 px lo normal es no pasar de
 * 400 KB; este limite solo cubre el caso "no se pudo recomprimir".
 * Vive aqui para que cliente y servidor no se desincronicen.
 */
export const MAX_IMAGE_BYTES = 2_800_000;

/** Respuesta correcta de la Server Action. */
export type AnalyzeSuccess = {
  ok: true;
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

/**
 * ===========================================================================
 *  Sugerencias (components/SuggestionsButton.tsx)
 * ===========================================================================
 * Lo que el usuario escribe en el boton flotante. Vive aqui, junto al resto
 * del contrato cliente/servidor, porque lo usan los dos lados: el formulario
 * para construirlo y la Server Action para validarlo.
 */
export type SuggestionPayload = {
  /** Texto libre de la sugerencia (ya recortado por el cliente). */
  message: string;
  /**
   * Honeypot anti-bots: en el formulario es un campo oculto que un humano
   * nunca rellena. Si llega con algo, el servidor lo descarta en silencio
   * (ver lib/suggestions.ts) sin generar ni un enlace.
   */
  website?: string;
};

/**
 * Respuesta de la Server Action de sugerencias.
 *
 * POR QUE NO HAY `email`: el mensaje sale desde el propio WhatsApp del usuario,
 * asi que responder es pulsar en el chat. Pedirle un correo era friccion
 * gratuita (y un dato personal mas que guardar).
 *
 * `whatsappUrl` viene solo en el camino bueno. El honeypot responde `ok` SIN
 * enlace a proposito: para un bot es un exito y no aprende nada. Para una
 * persona ese caso no existe, porque el campo trampa esta oculto.
 */
export type SuggestionResult =
  | { ok: true; whatsappUrl?: string }
  | { ok: false; error: string };

/**
 * Tope de caracteres de una sugerencia.
 *
 * POR QUE 1000: entra de sobra una idea bien contada (unas 200 palabras) y,
 * sobre todo, acota lo que puede crecer un abuso: 1000 caracteres × 3 al dia
 * por IP es un correo pequeno, no un adjunto de 5 MB. Se valida en el cliente
 * (`maxLength`) y otra vez en el servidor, que es el que manda.
 */
export const MAX_SUGGESTION_CHARS = 1000;

/**
 * Estados posibles del flujo de la UI.
 *
 * `preparing` = reduciendo la foto en el propio movil (canvas). Es una fase
 * corta (~100-300 ms) pero real: en un movil modesto con una foto de 12 MP se
 * nota, y asi el usuario no ve "analizando" mientras aun no se ha enviado nada.
 */
export type AppStatus = 'idle' | 'preparing' | 'analyzing' | 'done' | 'error';

