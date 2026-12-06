/**
 * ===========================================================================
 *  lib/ip.ts - "de donde viene esta peticion"
 * ===========================================================================
 * POR QUE ESTA AQUI Y NO SUELTO EN CADA MODULO: lo usan dos contadores
 * independientes (lib/limits.ts para los analisis y lib/suggestions.ts para el
 * boton de sugerencias). Copiar el mismo bloque de 12 lineas en los dos era la
 * alternativa, y cuando uno de los dos se arregle el otro se queda atras.
 *
 * IMPORTANTE: la IP se usa para CONTAR, nunca para identificar. Quien necesite
 * una clave estable debe hashearla con su propia sal (asi lo hacen los dos
 * contadores): este modulo devuelve la IP en claro y no la guarda.
 * ===========================================================================
 */
import 'server-only';

import { headers } from 'next/headers';

/**
 * IP del cliente segun los headers que pone la plataforma.
 *
 * En Vercel `x-forwarded-for` es fiable (lo pone el borde, no el cliente). En
 * local no hay ninguna, asi que devolvemos una constante para que los limites
 * sigan funcionando en `npm run dev`.
 */
export async function ipDelCliente(): Promise<string> {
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
