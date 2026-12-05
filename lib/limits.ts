import { createHash, randomBytes } from 'node:crypto';
import { headers } from 'next/headers';

/**
 * ===========================================================================
 *  lib/limits.ts - el freno de mano del analisis
 * ===========================================================================
 * POR QUE EXISTE: la Server Action `analyzeIngredients` es publica. Cualquiera
 * que tenga el enlace puede llamarla en bucle y agotar la cuota gratuita de
 * Gemini en segundos (20 peticiones/dia por modelo = ~10 analisis/dia). Con un
 * `for` de 20 POST se acaba el dia. No hay login, asi que la unica frontera
 * barata es un contador por IP.
 *
 * QUE PROTEGE (y que no):
 *  - Protege la CUOTA: nada llega a Gemini si este modulo dice que no.
 *  - NO protege de una difusion masiva: si entran 20 personas a la vez, el
 *    primero que llegue al tope global elige por todos. Ese tope existe a
 *    proposito: preferimos decir "vuelve manana" a que Google devuelva 429.
 *  - NO es a prueba de balas: el contador vive en memoria del proceso, asi que
 *    cada instancia de Vercel (y cada arranque en frio) empieza de cero. Es
 *    aproximado, no exacto. Para exactitud haria falta un almacen compartido
 *    (Upstash Redis / Vercel KV). Con 5 usuarios, aproximado es suficiente.
 *
 * DECISIONES:
 *  - La IP NUNCA se guarda en claro: se guarda un sha256 con una sal por
 *    proceso. Sirve para contar, no para identificar a nadie.
 *  - Tres topes distintos porque resuelven tres abusos distintos:
 *      ventana corta -> el bucle rapido (el que agota el dia en 10 s).
 *      dia por IP    -> la persona que "prueba" 30 veces seguidas.
 *      dia global    -> el techo real de la cuota gratuita.
 *  - Se cuenta ANTES de validar la foto: asi una peticion manipulada tampoco
 *    nos cuesta ancho de banda. Contrapartida asumida: una foto corrupta gasta
 *    una bala de las 4 del dia (el cliente ya valida tamano y tipo, asi que en
 *    la practica no ocurre).
 * ===========================================================================
 */

/** Ventana deslizante corta: frena el bucle sin molestar a un uso normal. */
const VENTANA_MS = 10 * 60 * 1000;
const MAX_POR_VENTANA = 2;

/** Tope por IP y dia. Un usuario normal hace 1-2 analisis; 4 da aire. */
const MAX_POR_DIA = 4;

/**
 * Tope global del proceso y dia.
 *
 * POR QUE 10: la capa gratuita son 20 peticiones/dia por modelo y un analisis
 * gasta 2, asi que el techo real es ~10 analisis/dia (mas los que caigan al
 * modelo de respaldo, que tiene contador aparte). Cortar aqui es lo que convierte
 * un 429 de Google ("cuota agotada") en un mensaje en castellano que se entiende.
 */
const MAX_GLOBAL_DIA = 10;

/** Tope de claves en memoria para que un ataque no nos llene la RAM. */
const MAX_CLAVES = 5_000;

/**
 * Sal para hashear IPs. Si no se define `LIMITES_SAL` se genera una aleatoria
 * por proceso: no hay que configurar nada y el hash no se puede revertir.
 */
const SAL = process.env.LIMITES_SAL?.trim() || randomBytes(16).toString('hex');

type Entrada = {
  /** Timestamps (ms) de las peticiones dentro de la ventana corta. */
  marcas: number[];
  /** Peticiones de este dia para esta IP. */
  hoy: number;
};

type Estado = {
  /** Dia (UTC) al que pertenecen los contadores. Cambia a medianoche UTC. */
  dia: string;
  /** Peticiones de todo el proceso en ese dia. */
  global: number;
  porClave: Map<string, Entrada>;
};

/** Clave en `globalThis` para sobrevivir a recargas en caliente de Next (dev). */
const CLAVE_ESTADO = '__quecocino_limites__';

function estado(): Estado {
  const contenedor = globalThis as typeof globalThis & { [CLAVE_ESTADO]?: Estado };

  const actual = contenedor[CLAVE_ESTADO];
  if (actual) return actual;

  const nuevo: Estado = { dia: diaActual(), global: 0, porClave: new Map() };
  contenedor[CLAVE_ESTADO] = nuevo;
  return nuevo;
}

/**
 * Dia en UTC. Se usa UTC y no la hora del Pacifico a proposito: es estable y no
 * depende del horario de verano. (El reset de Google es otro reloj; esto solo
 * acota el uso, no replica su cuota.)
 */
function diaActual(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Milisegundos hasta medianoche UTC, cuando se reponen los topes. */
function msHastaMedianoche(): number {
  const ahora = new Date();
  const manana = Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate() + 1);
  return manana - ahora.getTime();
}

/**
 * IP del cliente segun los headers que pone la plataforma.
 *
 * En Vercel `x-forwarded-for` es fiable (lo pone el borde, no el cliente). En
 * local no hay ninguna, asi que devolvemos una constante para que el limite
 * siga funcionando en `npm run dev`.
 */
async function ipDelCliente(): Promise<string> {
  try {
    const store = await headers();
    const forwarded = store.get('x-forwarded-for');
    if (forwarded) {
      const primera = forwarded.split(',')[0]?.trim();
      if (primera) return primera;
    }
    return store.get('x-real-ip')?.trim() || 'local';
  } catch {
    // Fuera de una peticion (o un runtime sin headers) no hay IP: agrupamos
    // todo bajo 'local'. Preferimos un contador imperfecto a romper la accion.
    return 'local';
  }
}

/** sha256(sal | dia | ip) recortado: sirve para contar, no para identificar. */
function claveDe(ip: string, dia: string): string {
  return createHash('sha256').update(`${SAL}|${dia}|${ip}`).digest('hex').slice(0, 24);
}

/** Marcas que siguen dentro de la ventana corta. */
function limpiarVentana(entrada: Entrada, ahora: number): number[] {
  return entrada.marcas.filter((marca) => ahora - marca < VENTANA_MS);
}

/** Borra entradas viejas si el mapa crece demasiado (defensa anti RAM). */
function podar(mapa: Map<string, Entrada>, ahora: number): void {
  if (mapa.size <= MAX_CLAVES) return;

  for (const [clave, entrada] of mapa) {
    entrada.marcas = limpiarVentana(entrada, ahora);
    if (entrada.marcas.length === 0) mapa.delete(clave);
  }

  // Si despues de podar sigue lleno, vaciamos: el tope global sigue protegiendo.
  if (mapa.size > MAX_CLAVES) {
    console.warn('[limite] mapa de IPs lleno, se reinicia el contador por IP');
    mapa.clear();
  }
}

export type LimiteDenegado = {
  permitido: false;
  motivo: 'ventana' | 'dia' | 'global';
  /** Segundos hasta que se pueda volver a intentarlo. */
  esperaSegundos: number;
};

export type LimiteConcedido = {
  permitido: true;
  /** Analisis que le quedan a esta IP hoy. */
  restantesHoy: number;
};

export type ResultadoLimite = LimiteConcedido | LimiteDenegado;

/** Los topes, exportados para poder documentarlos y probarlos. */
export const LIMITES = {
  ventanaMinutos: VENTANA_MS / 60_000,
  maxPorVentana: MAX_POR_VENTANA,
  maxPorDia: MAX_POR_DIA,
  maxGlobalDia: MAX_GLOBAL_DIA,
} as const;

/** Log de cada rechazo: vigila patrones de abuso sin guardar datos personales. */
function registrar(
  clave: string,
  motivo: 'ventana' | 'dia' | 'global',
  esperaSegundos: number,
  global: number,
): void {
  console.warn('[limite] peticion bloqueada', {
    motivo,
    esperaSegundos,
    globalHoy: global,
    // Solo 8 caracteres del hash: para correlacionar peticiones iguales.
    ipHash: clave.slice(0, 8),
  });
}

/**
 * Comprueba el cupo y, si pasa, CONSUME una bala (no es una consulta: llamar a
 * esta funcion gasta). Se llama una sola vez por peticion, al principio.
 *
 * Si algo interno falla, deja pasar: un bug en el contador no debe dejar la app
 * inservible. El riesgo es quedarnos sin freno, y eso se ve en los logs.
 */
export async function comprobarLimite(): Promise<ResultadoLimite> {
  try {
    const ahora = Date.now();
    const dia = diaActual();
    const estadoActual = estado();

    // Cambio de dia: se reponen TODOS los contadores, incluidos los de IP.
    if (estadoActual.dia !== dia) {
      estadoActual.dia = dia;
      estadoActual.global = 0;
      estadoActual.porClave.clear();
    }

    podar(estadoActual.porClave, ahora);

    const ip = await ipDelCliente();
    const clave = claveDe(ip, dia);
    // El tipo explicito evita que el objeto por defecto se infiera como `never[]`.
    const entrada: Entrada = estadoActual.porClave.get(clave) ?? { marcas: [], hoy: 0 };
    entrada.marcas = limpiarVentana(entrada, ahora);

    // 1) Bucle rapido: la ventana corta es lo primero que salta.
    if (entrada.marcas.length >= MAX_POR_VENTANA) {
      const masAntigua = Math.min(...entrada.marcas);
      const esperaSegundos = Math.max(
        1,
        Math.ceil((VENTANA_MS - (ahora - masAntigua)) / 1000),
      );
      registrar(clave, 'ventana', esperaSegundos, estadoActual.global);
      return { permitido: false, motivo: 'ventana', esperaSegundos };
    }

    // 2) Uso abusivo de una misma IP en el dia.
    if (entrada.hoy >= MAX_POR_DIA) {
      const esperaSegundos = Math.ceil(msHastaMedianoche() / 1000);
      registrar(clave, 'dia', esperaSegundos, estadoActual.global);
      return { permitido: false, motivo: 'dia', esperaSegundos };
    }

    // 3) Techo real de la cuota gratuita.
    if (estadoActual.global >= MAX_GLOBAL_DIA) {
      const esperaSegundos = Math.ceil(msHastaMedianoche() / 1000);
      registrar(clave, 'global', esperaSegundos, estadoActual.global);
      return { permitido: false, motivo: 'global', esperaSegundos };
    }

    // Pasa: consumimos la bala.
    entrada.marcas.push(ahora);
    entrada.hoy += 1;
    estadoActual.porClave.set(clave, entrada);
    estadoActual.global += 1;

    return { permitido: true, restantesHoy: MAX_POR_DIA - entrada.hoy };
  } catch (error) {
    console.error('[limite] fallo el contador, se deja pasar:', {
      mensaje: error instanceof Error ? error.message : String(error),
    });
    return { permitido: true, restantesHoy: MAX_POR_DIA };
  }
}

/**
 * Texto que ve el usuario cuando se le corta el grifo.
 *
 * Mensajes accionables, sin tecnicismos y sin culpar: "espera 4 minutos" es
 * util; "rate limit exceeded" no.
 */
export function mensajeLimite(resultado: LimiteDenegado): string {
  if (resultado.motivo === 'ventana') {
    const minutos = Math.max(1, Math.ceil(resultado.esperaSegundos / 60));
    const cuando = minutos === 1 ? 'un minuto' : `${minutos} minutos`;
    return `Has hecho varios análisis seguidos. Espera ${cuando} y vuelve a intentarlo.`;
  }

  if (resultado.motivo === 'dia') {
    return (
      'Has llegado al máximo de análisis por hoy en este dispositivo. ' +
      'Mañana podrás volver a analizar fotos.'
    );
  }

  return (
    'La app está muy solicitada hoy y el cupo gratuito de la IA se ha agotado. ' +
    'Vuelve mañana y podrás analizar tus fotos.'
  );
}
