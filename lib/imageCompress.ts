import { MAX_IMAGE_BYTES, type ImagePayload } from './types';

/**
 * ===========================================================================
 *  lib/imageCompress.ts - preparar la foto EN EL NAVEGADOR
 * ===========================================================================
 * La foto NO se almacena en ningun sitio: se reduce en el propio movil y se
 * envia en base64 dentro de la Server Action. Este modulo hace la parte de
 * cliente (canvas) y existe por cuatro motivos muy concretos:
 *
 *  1. TAMANO. Una foto de movil pesa 3-6 MB. Con 1600 px de lado mayor y
 *     calidad JPEG 0.85 baja a ~250-400 KB: viaja en menos de un segundo
 *     incluso con datos moviles, y el servidor no descarga nada de ningun
 *     bucket (desaparece un salto de red entero del flujo).
 *
 *  2. FORMATO. Re-codificar a JPEG convierte los HEIC del iPhone en algo que
 *     cualquier navegador y cualquier modelo entiende. Eso elimina de raiz los
 *     errores "no he podido leer esta foto" que daban las fotos raras.
 *
 *  3. PRIVACIDAD. `canvas` no arrastra metadatos: el JPEG resultante NO lleva
 *     EXIF, asi que el GPS y el modelo de camara se quedan en el telefono.
 *     (Si el navegador no sabe decodificar la imagen -HEIC en Chrome de
 *     escritorio- no se puede recomprimir y se envia el original tal cual.)
 *
 *  4. COSTE. Menos pixeles = menos tokens de imagen = respuesta mas rapida y
 *     menos cuota gratuita consumida.
 *
 * Se usa `createImageBitmap` (con fallback a `null`) porque decodifica en
 * segundo plano y aplica la orientacion EXIF el solo; `new Image()` obligaria
 * a gestionar onload, revokeObjectURL y la rotacion a mano.
 */

/** Lado mayor al que reducimos la foto. Suficiente para leer una nevera. */
const MAX_SIDE_PX = 1600;

/** Calidad JPEG: el punto dulce entre tamano y legibilidad para el modelo. */
const JPEG_QUALITY = 0.85;

/**
 * Tope del archivo original que aceptamos procesar. Coincide con el que valida
 * `ImageUploader`, asi el usuario ve el error antes de tocar nada.
 */
export const MAX_SOURCE_BYTES = 8 * 1024 * 1024;

/** Lo que se envia al servidor (mismo contrato que `ImagePayload`). */
export type PreparedImage = ImagePayload & {
  /** Bytes reales que viajan (ya comprimidos si se pudo). */
  bytes: number;
  /** true si la imagen paso por canvas (y por tanto no lleva EXIF). */
  compressed: boolean;
  width?: number;
  height?: number;
};

/** MIME que el servidor acepta (aqui solo normalizamos, no filtramos). */
function normalizeMime(raw: string): string {
  const type = raw.toLowerCase().trim();
  if (type === 'image/jpg') return 'image/jpeg';
  if (type.startsWith('image/')) return type;
  return 'image/jpeg';
}

/**
 * Blob -> base64 SIN prefijo `data:`.
 *
 * Se hace por trozos porque `String.fromCharCode(...bytes)` con un array de
 * 4 MB revienta la pila de llamadas (RangeError). 32 KB por trozo es el tamano
 * clasico que usan las librerias de conversion.
 */
async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const CHUNK = 0x8000;
  let binary = '';

  for (let offset = 0; offset < bytes.length; offset += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + CHUNK));
  }

  return btoa(binary);
}

/**
 * Reduce y re-codifica a JPEG. Devuelve `null` cuando el navegador no puede
 * decodificar el archivo (tipicamente HEIC en Chrome/Firefox de escritorio),
 * para que quien llama decida si manda el original o pide otra foto.
 */
async function reencodeToJpeg(
  file: File,
): Promise<{ blob: Blob; width: number; height: number } | null> {
  if (typeof createImageBitmap !== 'function') return null;

  let bitmap: ImageBitmap;
  try {
    // imageOrientation: 'from-image' respeta la rotacion que graba el movil
    // (si no, las fotos verticales se analizarian tumbadas).
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return null;
  }

  try {
    const scale = Math.min(1, MAX_SIDE_PX / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext('2d');
    if (!context) return null;

    // Fondo blanco: un PNG con transparencia se volveria negro al pasar a JPEG.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY);
    });

    if (!blob || blob.size === 0) return null;

    return { blob, width, height };
  } finally {
    // Libera la memoria del bitmap descodificado (varios MB por foto).
    bitmap.close?.();
  }
}

/**
 * Prepara la foto para el analisis.
 *
 * Reglas:
 *  - Si se puede recomprimir y el resultado pesa menos que el original, se usa
 *    el recomprimido (el caso normal).
 *  - Si el original ya cabe en el limite, se manda el original: asi un HEIC que
 *    el navegador no sabe leer sigue funcionando (Gemini si lo entiende).
 *  - Si no cabe y no se puede recomprimir, lanzamos un error en castellano en
 *    vez de dejar que la Server Action lo rechace por tamano.
 */
export async function prepareImageForAnalysis(file: File): Promise<PreparedImage> {
  if (file.size === 0) {
    throw new Error('La foto está vacía. Elige otra imagen.');
  }

  if (file.size > MAX_SOURCE_BYTES) {
    throw new Error('La foto pesa más de 8 MB. Prueba con una más ligera.');
  }

  const originalFits = file.size <= MAX_IMAGE_BYTES;
  const reencoded = await reencodeToJpeg(file);

  if (reencoded && (!originalFits || reencoded.blob.size < file.size)) {
    return {
      base64: await blobToBase64(reencoded.blob),
      mimeType: 'image/jpeg',
      bytes: reencoded.blob.size,
      compressed: true,
      width: reencoded.width,
      height: reencoded.height,
    };
  }

  if (!originalFits) {
    throw new Error(
      'Esta foto es demasiado pesada y tu navegador no puede reducirla (suele pasar con HEIC de iPhone). ' +
        'Haz la foto en JPG o elige una con menos resolución.',
    );
  }

  return {
    base64: await blobToBase64(file),
    mimeType: normalizeMime(file.type),
    bytes: file.size,
    compressed: false,
  };
}
