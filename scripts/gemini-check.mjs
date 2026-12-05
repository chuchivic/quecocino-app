#!/usr/bin/env node
/**
 * ===========================================================================
 *  scripts/gemini-check.mjs - "¿como va la cuota?" sin entrar en la web
 * ===========================================================================
 * La API de Gemini NO tiene endpoint para leer la cuota restante: el unico
 * sitio oficial es AI Studio (https://aistudio.google.com/rate-limit). Pero si
 * se puede hacer lo siguiente, que es lo que necesita este proyecto:
 *
 *   1. Comprobar que la clave existe y que los modelos configurados siguen en
 *      el catalogo (el dia que Google retira uno, aqui se ve antes que en prod).
 *   2. Medir cuanto cuesta un analisis: los tokens de la imagen se cuentan con
 *      `countTokens`, que es GRATIS y no consume cuota.
 *   3. Saber que modelos tienen cupo HOY provocando un 429 a proposito: el
 *      mensaje de error de Google trae el limite exacto ("limit: 20"), el
 *      motivo y cuanto falta para que se reponga. Es la unica fuente real.
 *
 * Uso:
 *   node scripts/gemini-check.mjs                # clave + catalogo (0 coste)
 *   node scripts/gemini-check.mjs --foto a.jpg   # + tokens de esa foto (0 coste)
 *   node scripts/gemini-check.mjs --probe        # + cupo por modelo (1 peticion
 *                                                #   minima por modelo listado)
 *
 * La clave se lee de GEMINI_API_KEY o, si no esta en el entorno, de .env.local.
 * ===========================================================================
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';

/** Modelos que la app puede usar sin pasar a pago (capa gratuita). */
const CANDIDATOS = [
  process.env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen',
  process.env.GEMINI_FALLBACK_MODEL?.trim() || 'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash-lite',
].filter((model, index, all) => model && all.indexOf(model) === index);

const args = process.argv.slice(2);
const fotoArg = args.indexOf('--foto');
const foto = fotoArg >= 0 ? args[fotoArg + 1] : null;
const probe = args.includes('--probe');

/**
 * Lee la clave del entorno o de .env.local (sin imprimirla nunca).
 * Los valores entre comillas se aceptan porque es lo que hace Vercel al
 * pegarlos desde el panel.
 */
function readKey() {
  const fromEnv = process.env.GEMINI_API_KEY?.trim();
  if (fromEnv) return fromEnv;

  const file = path.resolve(process.cwd(), '.env.local');
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*GEMINI_API_KEY\s*=\s*(.+)$/);
      if (match) return match[1].trim().replace(/^["']|["']$/g, '');
    }
  }

  console.error('No encuentro GEMINI_API_KEY. Exportala o crea .env.local (ver .env.local.example).');
  process.exit(1);
}

const key = readKey();
const auth = { 'x-goog-api-key': key, 'content-type': 'application/json' };

/** Cabeceras que Google usa para cuota (si algun dia las manda). */
function cuotaHeaders(headers) {
  const out = {};
  for (const [name, value] of headers.entries()) {
    if (/quota|rate|retry/i.test(name)) out[name] = value;
  }
  return out;
}

/** Extrae del mensaje de un 429 los tres datos que importan. */
function leerError(res, body) {
  const mensaje = body?.error?.message ?? '';
  return {
    http: res.status,
    motivo: /Quota exceeded for metric: ([^,\s]+)/.exec(mensaje)?.[1] ?? body?.error?.status,
    limite: /limit: (\d+)/.exec(mensaje)?.[1] ?? null,
    repone: /Please retry in ([0-9hms.]+)/.exec(mensaje)?.[1] ?? null,
  };
}

/** MIME a partir de la extension, para el inlineData. */
function mimeDe(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.heic') return 'image/heic';
  return 'image/jpeg';
}

// ---------------------------------------------------------------------------
// 1) Clave + catalogo (0 peticiones de cuota)
// ---------------------------------------------------------------------------
const listRes = await fetch(`${BASE}/models?pageSize=1000`, { headers: auth });
if (!listRes.ok) {
  const body = await listRes.json().catch(() => ({}));
  console.error(`La clave no vale: HTTP ${listRes.status} ${body?.error?.status ?? ''}`);
  process.exit(1);
}

const modelos = (await listRes.json()).models ?? [];
const nombres = modelos.map((m) => m.name.replace('models/', ''));
console.log(`Clave valida. Modelos disponibles: ${modelos.length}`);

for (const modelo of CANDIDATOS) {
  const data = modelos.find((m) => m.name === `models/${modelo}`);
  if (!data) {
    console.log(`  ${modelo}: NO EXISTE en el catalogo (¿retirado? cambia GEMINI_MODEL)`);
    continue;
  }
  const metodos = (data.supportedGenerationMethods ?? []).join(',');
  const vision = metodos.includes('generateContent') ? 'ok' : 'sin generateContent';
  console.log(
    `  ${modelo}: ${vision} | contexto ${data.inputTokenLimit} -> ${data.outputTokenLimit} tokens`,
  );
}

// ---------------------------------------------------------------------------
// 2) Coste de una foto (countTokens: gratis, no consume cuota)
// ---------------------------------------------------------------------------
if (foto) {
  if (!fs.existsSync(foto)) {
    console.error(`\nNo existe la foto: ${foto}`);
    process.exit(1);
  }

  const data = fs.readFileSync(foto).toString('base64');
  const kb = Math.round((data.length * 3) / 4 / 1024);

  // `countTokens` acepta los mismos `contents` que generateContent, asi que
  // medimos el prompt + la imagen exactos que mandara la app.
  const res = await fetch(`${BASE}/models/${CANDIDATOS[0]}:countTokens`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { inlineData: { mimeType: mimeDe(foto), data } },
            { text: 'Enumera los ingredientes de comida que se ven en la foto.' },
          ],
        },
      ],
    }),
  });
  const body = await res.json();

  if (!res.ok) {
    console.error(`\ncountTokens fallo: HTTP ${res.status}`);
    console.error(JSON.stringify(body).slice(0, 400));
  } else {
    console.log(`\nFoto ${path.basename(foto)} (${kb} KB): ${body.totalTokens} tokens de entrada`);
    console.log('La segunda llamada (recetas, sin foto) ronda los 150-400 tokens.');
    console.log('Coste real por analisis = esos tokens de entrada + la salida (~1.000-1.500).');
  }
}

// ---------------------------------------------------------------------------
// 3) ¿Que modelos tienen cupo hoy? (gasta 1 peticion minima por modelo)
// ---------------------------------------------------------------------------
if (probe) {
  console.log('\nCupo por modelo (se gasta 1 peticion minima en cada uno):');
  for (const modelo of CANDIDATOS) {
    if (!nombres.includes(modelo)) continue;

    const startedAt = Date.now();
    try {
      const res = await fetch(`${BASE}/models/${modelo}:generateContent`, {
        method: 'POST',
        headers: auth,
        // Sin timeout, un modelo saturado deja el script colgado para siempre.
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({
          contents: [{ parts: [{ text: 'Responde solo con {"ok":true}' }] }],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: 32,
            responseMimeType: 'application/json',
          },
        }),
      });
      const body = await res.json();
      const ms = Date.now() - startedAt;

      if (res.ok) {
        const uso = body.usageMetadata ?? {};
        console.log(`  ${modelo}: CON CUPO (${ms} ms, ${uso.totalTokenCount ?? '?'} tokens)`);
      } else {
        const error = leerError(res, body);
        console.log(
          `  ${modelo}: SIN CUPO | motivo=${error.motivo ?? '?'} limite=${error.limite ?? '?'}/dia repone en ${error.repone ?? '?'}`,
        );
      }

      const headers = cuotaHeaders(res.headers);
      if (Object.keys(headers).length > 0) console.log(`     cabeceras: ${JSON.stringify(headers)}`);
    } catch (error) {
      console.log(`  ${modelo}: sin respuesta tras ${Date.now() - startedAt} ms (${error.message})`);
    }
  }
} else {
  console.log('\nPara saber que modelos tienen cupo hoy: node scripts/gemini-check.mjs --probe');
}

console.log('Cuota consumida y limite exacto del proyecto: https://aistudio.google.com/rate-limit');
