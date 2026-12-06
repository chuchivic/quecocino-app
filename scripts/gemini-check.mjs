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
 *   node scripts/gemini-check.mjs --coste        # dinero por analisis (0 coste,
 *                                                #   no toca la red ni la clave)
 *   node scripts/gemini-check.mjs --probe        # + cupo por modelo (1 peticion
 *                                                #   minima por modelo listado)
 *
 * `--coste` acepta ademas `--entrada N`, `--salida N`, `--modelo M`,
 * `--presupuesto X` y `--cambio U` (USD por EUR). Ver `informeCoste`.
 * Combinado con `--foto` calcula el coste con los tokens MEDIDOS de esa foto.
 *
 * La clave se lee de GEMINI_API_KEY o, si no esta en el entorno, de .env.local.
 * ===========================================================================
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';

/** Modelos que la app puede usar sin pasar a pago (capa gratuita). */
const CANDIDATOS = [
  // El primero es el principal: `--coste` y `countTokens` miden con este.
  process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite',
  process.env.GEMINI_FALLBACK_MODEL?.trim() || 'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash-lite',
].filter((model, index, all) => model && all.indexOf(model) === index);

/**
 * PRECIOS PUBLICOS (USD por MILLON de tokens), consultados el 2026-12-05.
 *
 * Gemini cobra distinto la entrada y la salida, y los tokens de "pensamiento"
 * (`thoughtsTokenCount`) se facturan como SALIDA: por eso la salida es la que
 * manda en la factura (70-90 % del total). Solo hace falta para `--coste`: si
 * algun dia cambian los precios, se corrigen aqui y ya.
 */
const PRECIOS = {
  'gemini-4-hydrogen': { entrada: 1.5, salida: 7.5 },
  'gemini-3.5-flash-lite': { entrada: 0.3, salida: 2.5 },
};

/** Cambio aproximado (1 EUR ~ 1,08 USD). Se puede tocar con --cambio. */
const USD_POR_EUR = 1.08;

/** Un analisis son DOS peticiones: foto -> ingredientes y ingredientes -> recetas. */
const PETICIONES_POR_ANALISIS = 2;

/** Cuota gratuita por modelo y proyecto (medida provocando 429 a proposito). */
const PETICIONES_GRATIS_DIA = 20;

/** Entrada medida en pruebas reales: foto (imagen + prompt) ~1.370 + recetas ~185. */
const ENTRADA_MEDIDA = 1555;

/** Entrada del paso 2 (solo texto, sin foto). Medida con usageMetadata. */
const ENTRADA_RECETAS = 185;

/**
 * Salida de un analisis: NO se puede medir de antemano porque el modelo decide
 * cuanto piensa. Rango observado en las pruebas de este proyecto.
 */
const SALIDA_MIN = 900;
const SALIDA_MAX = 2400;

const args = process.argv.slice(2);
const fotoArg = args.indexOf('--foto');
const foto = fotoArg >= 0 ? args[fotoArg + 1] : null;
const probe = args.includes('--probe');
const coste = args.includes('--coste');

/** Valor de un flag con argumento (`--entrada 1555`), o null si no viene. */
function valorDe(flag) {
  const posicion = args.indexOf(flag);
  if (posicion < 0) return null;
  const valor = args[posicion + 1];
  return valor && !valor.startsWith('--') ? valor : null;
}

/** Numero positivo leido de un flag (acepta coma decimal), o null. */
function numero(texto) {
  if (texto === null) return null;
  const valor = Number(String(texto).replace(',', '.'));
  return Number.isFinite(valor) && valor > 0 ? valor : null;
}

/** Entero con separador de miles cuando toca (es-ES no lo pone con 4 cifras: 1555). */
function miles(valor) {
  return Math.round(valor).toLocaleString('es-ES');
}

/** Importe con 4 decimales y coma (0,0091). Hacen falta: un analisis es barato. */
function importe(valor) {
  return valor.toFixed(4).replace('.', ',');
}

const dolares = (valor) => `${importe(valor)} USD`;

/** Dos decimales con coma: vale para precios de catalogo (1,50) y presupuesto (5,40). */
function dosDecimales(valor) {
  return valor.toFixed(2).replace('.', ',');
}

/** Rango con guion solo cuando los dos extremos difieren. */
function rango(desde, hasta, formato) {
  return desde === hasta ? formato(desde) : `${formato(desde)} - ${formato(hasta)}`;
}

/**
 * INFORME DE COSTE: aritmetica pura, 0 peticiones, sin clave y sin tocar la red.
 *
 * Responde a la pregunta de verdad: "¿cuanto cuesta un analisis y cuantos me da
 * X euros?". La ENTRADA va casi fija (la foto y los prompts no cambian), pero
 * la SALIDA la decide el modelo, asi que se informa como rango salvo que se
 * fije con `--salida`.
 *
 * `entradaMedida` es la entrada del analisis ya medida (con `--foto`) o el
 * valor medio conocido (`ENTRADA_MEDIDA`).
 */
function informeCoste(entradaMedida) {
  const modelo = valorDe('--modelo') || CANDIDATOS[0];
  const precio = PRECIOS[modelo];
  if (!precio) {
    console.error(`No tengo el precio de "${modelo}". Conozco: ${Object.keys(PRECIOS).join(', ')}.`);
    process.exit(1);
  }

  const entrada = numero(valorDe('--entrada')) ?? entradaMedida;
  const salidaFija = numero(valorDe('--salida'));
  const salidas = salidaFija ? [salidaFija] : [SALIDA_MIN, SALIDA_MAX];
  const cambio = numero(valorDe('--cambio')) ?? USD_POR_EUR;
  const presupuestoEur = numero(valorDe('--presupuesto')) ?? 5;
  const presupuestoUsd = presupuestoEur * cambio;

  /** EUR con el cambio elegido (por defecto 1 EUR ~ 1,08 USD). */
  const euros = (valor) => `${importe(valor / cambio)} EUR`;

  // USD por analisis. Los tokens de pensamiento van en la salida, por eso
  // "pensar mas" es lo que dispara la factura.
  const costeDe = (salidaTokens) =>
    (entrada * precio.entrada + salidaTokens * precio.salida) / 1_000_000;

  const costes = salidas.map(costeDe);
  const minimo = Math.min(...costes);
  const maximo = Math.max(...costes);
  const analisisMaximos = Math.floor(presupuestoUsd / minimo);
  const analisisMinimos = Math.floor(presupuestoUsd / maximo);

  console.log('\nCoste de UN analisis = 2 peticiones (foto -> ingredientes + recetas)');
  console.log(
    `  modelo    ${modelo} -> ${dosDecimales(precio.entrada)} / ${dosDecimales(precio.salida)} USD por millon (entrada / salida)`,
  );

  console.log(`  entrada   ${miles(entrada)} tokens (medidos)`);
  console.log(
    `  salida    ${rango(salidas[0], salidas[salidas.length - 1], miles)} tokens (estimados: 70-90 % de la factura)`,
  );
  console.log(`  coste     ${rango(minimo, maximo, dolares)}  ~  ${rango(minimo, maximo, euros)}`);
  console.log(
    `\n  con ${presupuestoEur} EUR (${dosDecimales(presupuestoUsd)} USD) -> ${rango(analisisMinimos, analisisMaximos, miles)} analisis`,
  );
  console.log(
    `  capa gratuita: ${PETICIONES_GRATIS_DIA} peticiones/dia por modelo = ${Math.floor(PETICIONES_GRATIS_DIA / PETICIONES_POR_ANALISIS)} analisis/dia (0 EUR)`,
  );
  console.log('  con un 2.o modelo gratuito en GEMINI_FALLBACK_MODEL se dobla ese tope (contador aparte)');

  console.log('\nOJO al pasar a pago: el proyecto sale del Free tier para siempre y Google NO');
  console.log('pone tope de gasto por defecto. Antes de activar facturacion, pon alertas de');
  console.log('presupuesto (1 EUR y 5 EUR) y limites de cuota en https://aistudio.google.com/rate-limit');
  console.log('\nLa salida estimada se puede cambiar por la real: suma los campos `entrada` y');
  console.log('`salida` de las lineas "[gemini] consumo" de los logs de Vercel y pasa el total:');
  console.log('  npm run gemini:check --coste --entrada 1555 --salida 1300');
}

// `--coste` a secas no necesita clave: se resuelve aqui y se sale antes de
// tocar la red. Con `--foto` se calcula despues, con los tokens medidos.
if (coste && !foto) {
  informeCoste(ENTRADA_MEDIDA);
  process.exit(0);
}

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
    // El paso 2 (recetas) no lleva foto: solo el texto de los ingredientes.
    const entradaAnalisis = body.totalTokens + ENTRADA_RECETAS;
    console.log(
      `Analisis completo: ${body.totalTokens} (foto) + ~${ENTRADA_RECETAS} (recetas) = ~${entradaAnalisis} tokens de entrada`,
    );
    if (coste) informeCoste(entradaAnalisis);
    else console.log('Para verlo en dinero, anade --coste a la misma orden (no gasta cuota).');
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
