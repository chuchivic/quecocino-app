#!/usr/bin/env node
/**
 * ===========================================================================
 *  scripts/cleanup-storage.mjs - borra las fotos antiguas del bucket
 * ===========================================================================
 * El MVP usa un bucket PUBLICO sin autenticacion: cualquiera que tenga la URL de
 * una foto la puede ver. Para que esa exposicion sea TEMPORAL, este script
 * elimina los objetos con mas de N dias (7 por defecto).
 *
 * POR QUE UN SCRIPT Y NO "delete from storage.objects" EN SQL:
 * en Supabase esa tabla solo guarda los METADATOS. Borrar filas por SQL deja el
 * fichero real huerfano en el backend de Storage (ocupa espacio y se sigue
 * sirviendo por su URL), asi que usamos la Storage API (`remove()`), que borra
 * metadatos + objeto de verdad.
 *
 * USO
 *   npm run cleanup            -> borra de verdad
 *   npm run cleanup:dry        -> muestra que borraria, sin tocar nada
 *   node scripts/cleanup-storage.mjs --days=30
 *
 * VARIABLES DE ENTORNO (se leen de .env.local o del propio entorno)
 *   NEXT_PUBLIC_SUPABASE_URL     URL del proyecto
 *   SUPABASE_SERVICE_ROLE_KEY    clave SECRETA (service_role). Jamas en el cliente
 *   NEVERA_MAX_AGE_DAYS          antiguedad maxima en dias (por defecto 7)
 * ===========================================================================
 */
import { createClient } from '@supabase/supabase-js';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BUCKET = 'nevera-images';
const PAGE_SIZE = 100; // maximo por llamada a list()
const DELETE_BATCH = 100; // maximo por llamada a remove()
const DAY_MS = 86_400_000;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Carga .env.local / .env sin dependencias; lo que ya exista en el entorno gana. */
function loadEnvFiles() {
  for (const name of ['.env.local', '.env']) {
    const file = resolve(ROOT, name);
    if (!existsSync(file)) continue;

    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
      if (!match) continue;

      const [, key, rawValue] = match;
      if (process.env[key] !== undefined) continue;
      process.env[key] = rawValue.replace(/^["']|["']$/g, '');
    }
  }
}

/** Lee el claim "role" del JWT para detectar si nos han dado la anon key. */
function jwtRole(token) {
  try {
    const payload = token.split('.')[1];
    if (!payload) return null;
    const json = Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    return JSON.parse(json).role ?? null;
  } catch {
    return null;
  }
}

function printUsage() {
  console.log(`
Uso: node scripts/cleanup-storage.mjs [opciones]

  --dry-run        Muestra que se borraria, sin borrar nada
  --days=<n>       Antiguedad minima en dias (por defecto NEVERA_MAX_AGE_DAYS o 7)
  --help, -h       Muestra esta ayuda

Requiere NEXT_PUBLIC_SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY.
`);
}

/** Devuelve [{ path, createdAt }] de todo el bucket, entrando en las carpetas. */
async function listObjects(supabase, prefix = '') {
  const objects = [];
  let offset = 0;

  for (;;) {
    const { data, error } = await supabase.storage.from(BUCKET).list(prefix, {
      limit: PAGE_SIZE,
      offset,
      sortBy: { column: 'name', order: 'asc' },
    });

    if (error) throw new Error(`No pudimos listar "${prefix || '/'}": ${error.message}`);

    const entries = data ?? [];
    if (entries.length === 0) break;

    for (const entry of entries) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;

      // Las "carpetas" virtuales (aqui: 2025-01-31/) llegan sin id.
      if (!entry.id) {
        if (entry.name === '.emptyFolderPlaceholder') continue;
        objects.push(...(await listObjects(supabase, path)));
        continue;
      }

      objects.push({
        path,
        createdAt: entry.created_at ? Date.parse(entry.created_at) : Number.NaN,
      });
    }

    if (entries.length < PAGE_SIZE) break;
    offset += entries.length;
  }

  return objects;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    printUsage();
    return 0;
  }

  const dryRun = args.includes('--dry-run');
  const daysArg = args.find((arg) => arg.startsWith('--days='));

  loadEnvFiles();

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceKey) {
    console.error(
      'Faltan NEXT_PUBLIC_SUPABASE_URL y/o SUPABASE_SERVICE_ROLE_KEY.\n' +
        'Anadelas en .env.local (la service_role es SECRETA: nunca lleves esa clave al navegador).',
    );
    return 1;
  }

  const role = jwtRole(serviceKey);
  if (role && role !== 'service_role') {
    console.error(
      `La clave de SUPABASE_SERVICE_ROLE_KEY tiene el rol "${role}". Necesitas la service_role.\n` +
        'Con la anon key, RLS oculta los objetos y el script no borraria nada.',
    );
    return 1;
  }

  const rawDays = daysArg ? daysArg.slice('--days='.length) : process.env.NEVERA_MAX_AGE_DAYS ?? '7';
  const days = Number(rawDays);
  if (!Number.isFinite(days) || days <= 0) {
    console.error(`Dias no validos: "${rawDays}". Usa un numero mayor que 0.`);
    return 1;
  }

  const cutoff = Date.now() - days * DAY_MS;
  const supabase = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  console.log(`Bucket "${BUCKET}" - antiguedad maxima: ${days} dias${dryRun ? ' (DRY RUN)' : ''}`);

  const objects = await listObjects(supabase);
  const withDate = objects.filter((item) => Number.isFinite(item.createdAt));
  const expired = withDate.filter((item) => item.createdAt < cutoff);

  console.log(`Objetos en el bucket: ${objects.length} | a borrar: ${expired.length}`);
  if (objects.length > withDate.length) {
    console.log(`Aviso: ${objects.length - withDate.length} objeto(s) sin fecha legible; no se tocan.`);
  }

  if (expired.length === 0) {
    console.log('Nada que limpiar.');
    return 0;
  }

  if (dryRun) {
    for (const item of expired.slice(0, 20)) {
      console.log(`  - ${item.path} (${new Date(item.createdAt).toISOString().slice(0, 10)})`);
    }
    if (expired.length > 20) console.log(`  ... y ${expired.length - 20} mas`);
    console.log('DRY RUN: no se ha borrado nada.');
    return 0;
  }

  let deleted = 0;
  for (let index = 0; index < expired.length; index += DELETE_BATCH) {
    const batch = expired.slice(index, index + DELETE_BATCH).map((item) => item.path);
    const { error } = await supabase.storage.from(BUCKET).remove(batch);
    if (error) throw new Error(`No pudimos borrar un lote: ${error.message}`);

    deleted += batch.length;
    console.log(`  borrados ${deleted}/${expired.length}`);
  }

  console.log(`Listo: ${deleted} foto(s) eliminadas.`);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
