/**
 * ===========================================================================
 *  lib/suggestions.ts - el buzon de sugerencias (boton flotante)
 * ===========================================================================
 * POR QUE EXISTE: la app es anonima (sin login, sin base de datos), asi que no
 * hay ningun canal para que quien la usa cuente nada. Este modulo recibe el
 * texto del boton flotante (components/SuggestionsButton.tsx) y lo manda por
 * correo.
 *
 * POR QUE NI BASE DE DATOS NI COLA: una sugerencia es un evento raro (unas
 * pocas al dia). Guardarla exigiria una tabla, un panel y un cron de limpieza a
 * cambio de nada. El correo ES el panel: llega a la bandeja, se responde desde
 * ahi y se archiva.
 *
 * COMO SE ENVIA (sin dependencias nuevas): la API HTTP de Resend con `fetch`.
 * No hace falta SDK ni SMTP: son ~20 lineas frente a un paquete mas en
 * package.json. Variables de entorno:
 *   RESEND_API_KEY   -> clave de <https://resend.com/api-keys>   (obligatoria)
 *   SUGGESTIONS_TO   -> tu correo, el que recibe las sugerencias (obligatoria)
 *   SUGGESTIONS_FROM -> remitente (opcional; por defecto el de pruebas)
 * Ver DEPLOY.md §3 para el paso a paso.
 *
 * QUE PASA SI NO ESTA CONFIGURADO: no se pierde nada. El texto se escribe en
 * los logs de Vercel con el prefijo `[sugerencia]` y el usuario ve un aviso
 * honesto en vez de un "gracias" que seria mentira.
 *
 * PRIVACIDAD: no se guarda nada en el servidor. Al correo viajan el texto, el
 * email SI lo ha dejado, la fecha y datos tecnicos sin identificar (pagina de
 * origen y navegador). La IP solo se usa para contar envios y se hashea antes
 * de tocar memoria (igual que en lib/limits.ts).
 * ===========================================================================
 */
import 'server-only';

import { createHash, randomBytes } from 'node:crypto';
import { headers } from 'next/headers';
import { ipDelCliente } from '@/lib/ip';
import {
  MAX_SUGGESTION_CHARS,
  type SuggestionPayload,
  type SuggestionResult,
} from '@/lib/types';

/** Longitud minima: por debajo de esto no hay sugerencia, hay un "ok". */
const MIN_MENSAJE_CHARS = 5;

/** Un email mas largo que esto no es un email, es un ataque. */
const MAX_EMAIL_CHARS = 160;

/** Validacion deliberadamente laxa: que entre "nombre+etiqueta@dominio.es". */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const RESEND_ENDPOINT = 'https://api.resend.com/emails';

/**
 * Remitente por defecto.
 *
 * `onboarding@resend.dev` es el dominio de pruebas de Resend: sirve para
 * mandarte correos A TI mismo sin verificar ningun dominio, que es justo este
 * caso. Cuando tengas dominio propio (o lo verifiques en Resend), define
 * `SUGGESTIONS_FROM` con algo tipo "QuéCocino <hola@tudominio.com>".
 */
const REMITENTE_POR_DEFECTO = 'QuéCocino <onboarding@resend.dev>';

/** Tope de espera del POST a Resend: no dejamos la accion colgada. */
const TIMEOUT_ENVIO_MS = 10_000;

/**
 * Frenos anti-abuso, en memoria del proceso (mismo criterio que lib/limits.ts).
 *
 * Tres numeros, tres problemas distintos:
 *  - MAX_POR_DIA -> el que pulsa "enviar" veinte veces para ver si llega.
 *  - VENTANA_MS  -> el bucle automatico; 45 s entre envios es imperceptible
 *                   para una persona que acaba de escribir una sugerencia.
 *  - MAX_CLAVES  -> que un ataque no nos llene la RAM.
 *
 * No es exacto entre instancias de Vercel ni sobrevive a un arranque en frio:
 * es un freno, no un contador de facturacion.
 */
const MAX_POR_DIA = 3;
const VENTANA_MS = 45_000;
const MAX_CLAVES = 2_000;

type Estado = {
  /** Dia (UTC) al que pertenecen los contadores. */
  dia: string;
  /** hash(ip | dia) -> instantes (ms) de los envios de ese dia. */
  marcas: Map<string, number[]>;
};

/** Clave en `globalThis` para sobrevivir a recargas en caliente de Next (dev). */
const CLAVE_ESTADO = '__quecocino_sugerencias__';

/** Sal para hashear IPs: misma idea que lib/limits.ts (no configura nada). */
const SAL = process.env.LIMITES_SAL?.trim() || randomBytes(16).toString('hex');

function estado(): Estado {
  const contenedor = globalThis as typeof globalThis & { [CLAVE_ESTADO]?: Estado };

  const actual = contenedor[CLAVE_ESTADO];
  if (actual) return actual;

  const nuevo: Estado = { dia: diaActual(), marcas: new Map() };
  contenedor[CLAVE_ESTADO] = nuevo;
  return nuevo;
}

/** Dia en UTC: estable y sin horario de verano (ver lib/limits.ts). */
function diaActual(): string {
  return new Date().toISOString().slice(0, 10);
}

/** sha256(sal | 'sugerencia' | dia | ip) recortado: cuenta, no identifica. */
function claveDe(ip: string, dia: string): string {
  return createHash('sha256').update(`${SAL}|sugerencia|${dia}|${ip}`).digest('hex').slice(0, 24);
}

type Cupo = { permitido: true; clave: string } | { permitido: false; error: string };

/**
 * Comprueba el cupo y, si pasa, ANOTA el envio (no es una consulta: gastar
 * cupo es el efecto de llamarla). Si luego el correo falla, `devolverCupo`
 * deshace la anotacion para no castigar al usuario por un fallo nuestro.
 */
function comprobarCupo(ip: string): Cupo {
  try {
    const ahora = Date.now();
    const dia = diaActual();
    const actual = estado();

    // Cambio de dia: se reponen los contadores de todo el mundo.
    if (actual.dia !== dia) {
      actual.dia = dia;
      actual.marcas.clear();
    }

    // Defensa anti RAM: si el mapa crece sin control, se vacia. El tope de
    // arriba sigue protegiendo aunque perdamos las marcas.
    if (actual.marcas.size > MAX_CLAVES) actual.marcas.clear();

    const clave = claveDe(ip, dia);
    const marcas = actual.marcas.get(clave) ?? [];

    // 1) Demasiado seguido (el bucle).
    const ultima = marcas[marcas.length - 1];
    if (typeof ultima === 'number' && ahora - ultima < VENTANA_MS) {
      const esperaSegundos = Math.max(1, Math.ceil((VENTANA_MS - (ahora - ultima)) / 1000));
      console.warn('[sugerencia] bloqueada por frecuencia', {
        esperaSegundos,
        ipHash: clave.slice(0, 8),
      });
      return {
        permitido: false,
        error: `Has enviado varias sugerencias seguidas. Espera ${esperaSegundos} s y vuelve a intentarlo.`,
      };
    }

    // 2) Cupo diario por IP.
    if (marcas.length >= MAX_POR_DIA) {
      console.warn('[sugerencia] bloqueada por cupo diario', { ipHash: clave.slice(0, 8) });
      return {
        permitido: false,
        error:
          'Ya nos has enviado varias sugerencias hoy. Mañana podrás mandar más: gracias por la insistencia.',
      };
    }

    marcas.push(ahora);
    actual.marcas.set(clave, marcas);
    return { permitido: true, clave };
  } catch (error) {
    // Un bug en el contador no debe dejar sin buzon a la app (mismo criterio
    // que comprobarLimite en lib/limits.ts).
    console.error('[sugerencia] fallo el contador, se deja pasar', {
      mensaje: error instanceof Error ? error.message : String(error),
    });
    return { permitido: true, clave: '' };
  }
}

/** Deshace la anotacion de `comprobarCupo` cuando el envio no ha salido. */
function devolverCupo(clave: string): void {
  if (!clave) return;

  const marcas = estado().marcas.get(clave);
  if (!marcas) return;

  marcas.pop();
  if (marcas.length === 0) estado().marcas.delete(clave);
}

/** Escapa el texto del usuario antes de meterlo en el HTML del correo. */
function escaparHtml(texto: string): string {
  return texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

type Proveedor = {
  apiKey: string;
  /** Correo que recibe la sugerencia (el tuyo). */
  destino: string;
  /** Quien figura como remitente. */
  remitente: string;
};

/**
 * Lee la configuracion del buzon. Devuelve `null` si falta lo imprescindible,
 * que es el estado normal en local hasta que rellenas `.env.local`.
 */
function leerProveedor(): Proveedor | null {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const destino = process.env.SUGGESTIONS_TO?.trim();

  if (!apiKey || !destino) return null;

  return {
    apiKey,
    destino,
    remitente: process.env.SUGGESTIONS_FROM?.trim() || REMITENTE_POR_DEFECTO,
  };
}

/**
 * Datos de contexto para el correo: de que pagina viene y con que navegador.
 *
 * Sin esto, una sugerencia del tipo "no me funciona" es imposible de reproducir.
 * No se guarda la IP ni el email de la cuenta de Google (no hay cuenta).
 */
async function contextoPeticion(): Promise<{ origen: string; agente: string }> {
  try {
    const store = await headers();

    const origen = store.get('referer')?.trim() || store.get('origin')?.trim() || 'desconocida';
    const agente = store.get('user-agent')?.trim() || '';

    return { origen: origen.slice(0, 200), agente: agente.slice(0, 200) };
  } catch {
    // Sin headers (tests, scripts): el correo se manda igual, solo que sin pistas.
    return { origen: 'desconocida', agente: '' };
  }
}

type DatosCorreo = {
  mensaje: string;
  /** Email opcional del usuario ('' si no lo ha dejado). */
  email: string;
  origen: string;
  agente: string;
  fecha: Date;
};

/**
 * POST a la API de Resend.
 *
 * POR QUE `reply_to`: si el usuario deja su email, basta pulsar "Responder" en
 * la bandeja para escribirle; no hay que copiar direcciones a mano.
 */
async function enviarConResend(proveedor: Proveedor, datos: DatosCorreo): Promise<void> {
  const { mensaje, email, origen, agente, fecha } = datos;

  // Version en texto plano: la que se lee en el movil y la que sobrevive a
  // cualquier cliente de correo que bloquee el HTML.
  const texto = [
    mensaje,
    '',
    '---',
    `Recibida: ${fecha.toISOString()}`,
    `Página: ${origen}`,
    email ? `Contacto: ${email}` : 'Contacto: (no ha dejado email)',
    `Navegador: ${agente || 'desconocido'}`,
  ].join('\n');

  const cuerpo = escaparHtml(mensaje).replace(/\n/g, '<br />');

  const html = `
    <div style="font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;font-size:15px;line-height:1.55;color:#1c1917">
      <p style="margin:0 0 16px">${cuerpo}</p>
      <hr style="border:0;border-top:1px solid #e7e5e4;margin:16px 0" />
      <p style="margin:0;font-size:12px;line-height:1.6;color:#78716c">
        ${escaparHtml(fecha.toISOString())}<br />
        ${escaparHtml(origen)}<br />
        ${email ? `Contacto: ${escaparHtml(email)}` : 'Sin email de contacto'}<br />
        ${escaparHtml(agente || 'navegador desconocido')}
      </p>
    </div>
  `.trim();

  const respuesta = await fetch(RESEND_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${proveedor.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: proveedor.remitente,
      to: [proveedor.destino],
      subject: 'QuéCocino · nueva sugerencia',
      text: texto,
      html,
      ...(email ? { reply_to: email } : {}),
    }),
    // Un correo nunca se cachea; y no dejamos la accion esperando eternamente.
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_ENVIO_MS),
  });

  if (!respuesta.ok) {
    // Resend explica el motivo en el cuerpo (clave invalida, dominio sin
    // verificar, remitente no permitido...). Sin esto, depurar es a ciegas.
    const detalle = await respuesta.text().catch(() => '');
    throw new Error(`Resend ${respuesta.status}: ${detalle.replace(/\s+/g, ' ').slice(0, 300)}`);
  }
}

/**
 * Punto de entrada del buzon: valida, frena y envia. Nunca lanza hacia el
 * cliente: siempre devuelve `{ ok }` para que el formulario pueda pintar un
 * mensaje amable y dejar reintentar.
 */
export async function enviarSugerencia(payload: SuggestionPayload): Promise<SuggestionResult> {
  // 0) Honeypot: el campo `website` esta oculto en el formulario, asi que un
  // humano no puede rellenarlo. Si llega con algo es un bot: respondemos `ok`
  // (que no aprenda nada) y no gastamos ni correo ni cupo.
  if (typeof payload?.website === 'string' && payload.website.trim() !== '') {
    console.info('[sugerencia] descartada por honeypot');
    return { ok: true };
  }

  // 1) Validacion. El cliente ya recorta y limita, pero la accion es publica:
  // aqui se comprueba todo otra vez, empezando por el tipo.
  const mensaje = typeof payload?.message === 'string' ? payload.message.trim() : '';

  if (mensaje.length < MIN_MENSAJE_CHARS) {
    return { ok: false, error: 'Cuéntanos algo más: la sugerencia es demasiado corta.' };
  }

  if (mensaje.length > MAX_SUGGESTION_CHARS) {
    return {
      ok: false,
      error: `La sugerencia no puede pasar de ${MAX_SUGGESTION_CHARS} caracteres.`,
    };
  }

  const email = typeof payload?.email === 'string' ? payload.email.trim() : '';

  if (email && (email.length > MAX_EMAIL_CHARS || !EMAIL_RE.test(email))) {
    return { ok: false, error: 'Ese email no parece válido. Revísalo o déjalo vacío.' };
  }

  // 2) Freno anti-abuso (consume cupo).
  const ip = await ipDelCliente();
  const cupo = comprobarCupo(ip);
  if (!cupo.permitido) return { ok: false, error: cupo.error };

  // 3) Sin proveedor configurado: el texto queda en los logs, nada se pierde.
  const proveedor = leerProveedor();
  const { origen, agente } = await contextoPeticion();
  const fecha = new Date();

  if (!proveedor) {
    console.warn('[sugerencia] sin proveedor de correo configurado (no se envia)', {
      mensaje,
      email: email || null,
      origen,
      fecha: fecha.toISOString(),
    });

    return {
      ok: false,
      error:
        process.env.NODE_ENV === 'production'
          ? 'El buzón de sugerencias no está disponible ahora mismo. Inténtalo más tarde.'
          : 'Falta configurar RESEND_API_KEY y SUGGESTIONS_TO en .env.local (ver DEPLOY.md §3).',
    };
  }

  // 4) Envio. Si falla, devolvemos el cupo: el usuario no tiene la culpa.
  try {
    await enviarConResend(proveedor, { mensaje, email, origen, agente, fecha });
    console.info('[sugerencia] enviada', { chars: mensaje.length, conEmail: Boolean(email) });
    return { ok: true };
  } catch (error) {
    devolverCupo(cupo.clave);
    console.error('[sugerencia] fallo el envio', {
      mensaje: error instanceof Error ? error.message : String(error),
      destino: proveedor.destino,
    });
    return { ok: false, error: 'No hemos podido enviar tu sugerencia. Inténtalo en un momento.' };
  }
}





