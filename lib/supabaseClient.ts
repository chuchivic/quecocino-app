import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Cliente de Supabase para el navegador.
 *
 * POR QUE EN EL CLIENTE Y NO EN EL SERVIDOR:
 * En este MVP el navegador sube la imagen DIRECTO a Supabase Storage. Eso
 * tiene tres ventajas:
 *   1. La imagen nunca atraviesa nuestra Server Action (menos latencia y
 *      menos coste de computo en Vercel: la accion solo recibe una URL).
 *   2. No hay que subir el limite de payload de las Server Actions.
 *   3. Menos codigo: Storage ya gestiona el multipart, los CORS y el CDN.
 * El precio a pagar es que la "anon key" es publica: la seguridad real la
 * dan las POLICIES del bucket (ver supabase/storage-policies.sql).
 *
 * NOTA DE PRODUCCION: con un bucket privado esto seria igual de valido
 * (subida desde el cliente) pero la lectura requeriria URLs firmadas
 * (createSignedUrl) generadas en el servidor.
 */

/** Nombre del bucket. Lo dejamos como constante para no repetir strings. */
export const NEVERA_BUCKET = 'nevera-images';

/**
 * Cacheamos el cliente en un singleton de modulo.
 * Si llamasemos a createClient() en cada render, se crearían listeners y
 * conexiones nuevas cada vez. En un componente de cliente el modulo se
 * evalua una sola vez por pestaña, asi que es el sitio correcto.
 */
let cachedClient: SupabaseClient | null = null;

/**
 * Devuelve el cliente de Supabase, creandolo la primera vez.
 *
 * Es una funcion (y no una constante a nivel de modulo) a proposito:
 * si las variables de entorno faltan, queremos un error claro en el momento
 * de USAR Supabase, no un crash al importar el modulo (que romperia el build
 * de Next.js cuando todavia no hay .env.local).
 */
export function getSupabaseClient(): SupabaseClient {
  if (cachedClient) return cachedClient;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    throw new Error(
      'Faltan NEXT_PUBLIC_SUPABASE_URL y/o NEXT_PUBLIC_SUPABASE_ANON_KEY. ' +
        'Copia .env.local.example a .env.local y reinicia el servidor de desarrollo.',
    );
  }

  cachedClient = createClient(url, anonKey, {
    // El MVP es anonimo: sin sesiones, sin auth, sin persistencia.
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return cachedClient;
}

/**
 * Comprobamos en el navegador si Supabase tiene configuracion suficiente.
 * La UI lo usa para mostrar un aviso de "falta configuracion" en lugar de
 * dejar que el usuario suba una foto y falle despues.
 */
export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  );
}

/** Extensiones aceptadas. Gemini entiende jpeg, png, webp, heic y heif. */
const EXTENSION_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
};

function extensionFor(file: File): string {
  const fromMime = EXTENSION_BY_MIME[file.type?.toLowerCase() ?? ''];
  if (fromMime) return fromMime;

  // Fallback: miramos la extension del nombre original.
  const fromName = file.name.split('.').pop()?.toLowerCase();
  if (fromName && /^[a-z0-9]{2,5}$/.test(fromName)) return fromName;

  return 'jpg';
}

/**
 * Identificador unico para el nombre del archivo en Storage.
 *
 * Usamos `crypto.randomUUID()` cuando esta disponible (contextos seguros:
 * HTTPS o localhost). OJO: si abres el servidor de desarrollo desde el movil
 * con `http://192.168.x.x:3000`, el navegador NO expone `crypto.randomUUID`
 * (no es un contexto seguro) y la subida fallaria, asi que dejamos un
 * fallback basado en tiempo + azar. Suficiente para evitar colisiones.
 */
function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  const random = Math.random().toString(36).slice(2, 10);
  return `${Date.now().toString(36)}-${random}`;
}

/**
 * Sube una imagen al bucket publico y devuelve su URL publica.
 *
 * Se llama desde el navegador (importante: la funcion NO esta en un archivo
 * 'use server'). El nombre del archivo es un identificador unico para evitar
 * colisiones y para no exponer informacion del usuario en la URL.
 */
export async function uploadImageToStorage(file: File): Promise<string> {
  const supabase = getSupabaseClient();
  const path = `${new Date().toISOString().slice(0, 10)}/${randomId()}.${extensionFor(file)}`;

  const { error: uploadError } = await supabase.storage
    .from(NEVERA_BUCKET)
    .upload(path, file, {
      // Sin upsert: cada foto es un objeto nuevo, nunca sobrescribimos.
      upsert: false,
      contentType: file.type || 'image/jpeg',
      // Cache agresiva en el CDN: la URL es unica, el contenido es inmutable.
      cacheControl: '31536000',
    });

  if (uploadError) {
    // Mensajes accionables: los errores crudos de Storage no dicen nada al usuario.
    if (/bucket/i.test(uploadError.message)) {
      throw new Error(
        `No existe el bucket "${NEVERA_BUCKET}" o no es publico. Revisa la configuracion de Supabase.`,
      );
    }
    if (/row-level security|policy|permission/i.test(uploadError.message)) {
      throw new Error(
        'Supabase rechazo la subida (RLS). Falta la policy de INSERT para el rol anon en el bucket.',
      );
    }
    throw new Error(`No pudimos subir la imagen: ${uploadError.message}`);
  }

  const { data } = supabase.storage.from(NEVERA_BUCKET).getPublicUrl(path);

  if (!data.publicUrl) {
    throw new Error('Supabase no devolvio una URL publica para la imagen subida.');
  }

  return data.publicUrl;
}
