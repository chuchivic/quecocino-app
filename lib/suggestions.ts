/**
 * ===========================================================================
 *  lib/suggestions.ts - el buzon de sugerencias (boton flotante)
 * ===========================================================================
 * POR QUE EXISTE: la app es anonima (sin login, sin base de datos), asi que no
 * hay ningun canal para que quien la usa cuente nada. Este modulo recibe el
 * texto del boton flotante (components/SuggestionsButton.tsx) y devuelve un
 * enlace de WhatsApp con la sugerencia ya escrita.
 *
 * POR QUE NI BASE DE DATOS NI COLA: una sugerencia es un evento raro (unas
 * pocas al dia). Guardarla exigiria una tabla, un panel y un cron de limpieza a
 * cambio de nada. El chat de WhatsApp ES el panel: llega al movil, se responde
 * desde ahi y se archiva.
 *
 * POR QUE WHATSAPP Y NO CORREO: llega al instante y la respuesta sale del mismo
 * chat, con lo que ni siquiera hace falta pedirle un email al usuario. Ademas
 * no hay proveedor que configurar: ni clave, ni dominio que verificar, ni
 * bandeja de entrada. 0 EUR y 0 cuentas.
 *
 * COMO SE ENVIA (ojo, no es automatico): WhatsApp no deja escribir a un numero
 * que no te ha escrito antes sin cuenta de empresa verificada y plantillas de
 * pago (~0,02-0,08 EUR por mensaje en Espana). Lo que hacemos es generar
 * `https://wa.me/<numero>?text=...`: al pulsarlo se abre WhatsApp con el texto
 * escrito y el usuario solo tiene que darle a enviar. Es oficial, gratis y no
 * se puede marcar como spam.
 *
 * EL NUMERO NO SE PUBLICA: no esta en el HTML ni en el bundle del navegador
 * (nada de NEXT_PUBLIC_). Vive solo en el servidor y viaja unicamente en la
 * respuesta a un formulario enviado, con honeypot y cupo por delante. Los
 * rastreadores que buscan numeros de WhatsApp en el codigo fuente no lo
 * encuentran. Variable de entorno:
 *   SUGGESTIONS_WHATSAPP -> numero en formato internacional SIN "+"
 *                           (ej. 34600111222). Ver DEPLOY.md §3 bis.
 *
 * QUE PASA SI NO ESTA CONFIGURADO: no se pierde nada. El texto se escribe en
 * los logs de Vercel con el prefijo `[sugerencia]` y el usuario ve un aviso
 * honesto en vez de un "gracias" que seria mentira.
 *
 * PRIVACIDAD: no se guarda nada en el servidor. Al enlace viajan el texto y
 * datos tecnicos sin identificar (pagina de origen y navegador). La IP solo se
 * usa para contar envios y se hashea antes de tocar memoria (igual que en
 * lib/limits.ts).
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

/**
 * Tope del texto que viaja dentro del enlace.
 *
 * `wa.me` mete el mensaje en la URL (`?text=`), y a partir de ~2000 caracteres
 * de texto empieza a fallar en WhatsApp Web y en algun navegador movil. Con
 * MAX_SUGGESTION_CHARS (1000) mas la cabecera nunca llegamos aqui, pero el
 * recorte es la red de seguridad: un enlace tiene que caber siempre.
 */
const TEXT_MAX_CHARS = 1500;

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
 * cupo es el efecto de llamarla). Si luego no se puede preparar el enlace,
 * `devolverCupo` deshace la anotacion para no castigar al usuario por un fallo
 * nuestro.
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

/**
 * Lee el numero de WhatsApp del buzon.
 *
 * Devuelve `null` si no esta configurado, que es el estado normal en local
 * hasta que rellenas `.env.local`. Se aceptan "+", espacios y guiones porque es
 * lo que uno copia de su propio perfil; `wa.me` solo quiere digitos.
 *
 * SE EXIGE PREFIJO DE PAIS: "600111222" a secas generaria un enlace que abre
 * WhatsApp con un numero que no existe. Antes de darlo por bueno, comprueba que
 * el enlace abre TU chat (ver DEPLOY.md §3 bis).
 */
function leerNumero(): string | null {
  const crudo = process.env.SUGGESTIONS_WHATSAPP?.trim();
  if (!crudo) return null;

  const digitos = crudo.replace(/\D/g, '');

  // 8 digitos es un fijo corto; 15 es el maximo de E.164.
  if (digitos.length < 8 || digitos.length > 15) {
    console.warn('[sugerencia] SUGGESTIONS_WHATSAPP no parece un numero valido', {
      digitos: digitos.length,
    });
    return null;
  }

  return digitos;
}

/**
 * Datos de contexto: de que pagina viene y con que navegador.
 *
 * Sin esto, una sugerencia del tipo "no me funciona" es imposible de reproducir.
 * No se guarda la IP ni ningun dato de la cuenta de Google (no hay cuenta).
 */
async function contextoPeticion(): Promise<{ origen: string; agente: string }> {
  try {
    const store = await headers();

    const origen = store.get('referer')?.trim() || store.get('origin')?.trim() || 'desconocida';
    const agente = store.get('user-agent')?.trim() || '';

    return { origen: origen.slice(0, 200), agente: agente.slice(0, 200) };
  } catch {
    // Sin headers (tests, scripts): el enlace se genera igual, solo que sin pistas.
    return { origen: 'desconocida', agente: '' };
  }
}

/**
 * Construye el enlace `wa.me` con el texto ya escrito.
 *
 * POR QUE UN ENLACE Y NO UN ENVIO: ver la cabecera del archivo. Resumen: mandar
 * un WhatsApp a un numero que no te ha escrito antes exige cuenta de empresa
 * verificada y plantillas de pago. El enlace es gratis, oficial y lo pulsa una
 * persona, asi que ademas no hay nada que se pueda marcar como spam.
 *
 * QUE VIAJA: el texto tal cual mas dos datos tecnicos sin identificar (pagina de
 * origen y navegador). El email ya no se pide: la respuesta sale del mismo chat.
 */
function construirEnlace(
  numero: string,
  mensaje: string,
  origen: string,
  agente: string,
  fecha: Date,
): string {
  const lineas = [
    'Sugerencia para QuéCocino',
    '',
    mensaje,
    '',
    '---',
    `Página: ${origen}`,
    agente ? `Navegador: ${agente}` : null,
    `Generada: ${fecha.toISOString()}`,
  ].filter((linea): linea is string => linea !== null);

  const texto = lineas.join('\n').slice(0, TEXT_MAX_CHARS);

  return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
}

/**
 * Punto de entrada del buzon: valida, frena y prepara el enlace. Nunca lanza
 * hacia el cliente: siempre devuelve `{ ok }` para que el formulario pueda
 * pintar un mensaje amable y dejar reintentar.
 */
export async function enviarSugerencia(payload: SuggestionPayload): Promise<SuggestionResult> {
  // 0) Honeypot: el campo `website` esta oculto en el formulario, asi que un
  // humano no puede rellenarlo. Si llega con algo es un bot: respondemos `ok`
  // SIN enlace (que no aprenda nada) y no gastamos cupo.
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

  // 2) Freno anti-abuso (consume cupo).
  const ip = await ipDelCliente();
  const cupo = comprobarCupo(ip);
  if (!cupo.permitido) return { ok: false, error: cupo.error };

  // 3) Sin numero configurado: el texto queda en los logs, nada se pierde.
  const numero = leerNumero();
  const { origen, agente } = await contextoPeticion();
  const fecha = new Date();

  if (!numero) {
    console.warn('[sugerencia] sin numero de WhatsApp configurado (no se genera enlace)', {
      mensaje,
      origen,
      fecha: fecha.toISOString(),
    });

    return {
      ok: false,
      error:
        process.env.NODE_ENV === 'production'
          ? 'El buzón de sugerencias no está disponible ahora mismo. Inténtalo más tarde.'
          : 'Falta configurar SUGGESTIONS_WHATSAPP en .env.local (ver DEPLOY.md §3 bis).',
    };
  }

  // 4) Enlace. Aqui no hay red ni proveedor externo, asi que no puede fallar por
  // timeout; si revienta es un bug nuestro y devolvemos el cupo.
  try {
    const whatsappUrl = construirEnlace(numero, mensaje, origen, agente, fecha);

    // El numero solo se registra enmascarado: los logs de Vercel no son el sitio
    // para publicarlo.
    console.info('[sugerencia] enlace generado', {
      chars: mensaje.length,
      destino: `${numero.slice(0, 3)}***`,
    });

    return { ok: true, whatsappUrl };
  } catch (error) {
    devolverCupo(cupo.clave);
    console.error('[sugerencia] no se pudo preparar el enlace', {
      mensaje: error instanceof Error ? error.message : String(error),
    });
    return { ok: false, error: 'No hemos podido preparar tu sugerencia. Inténtalo en un momento.' };
  }
}





