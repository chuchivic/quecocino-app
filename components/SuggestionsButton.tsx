'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { sendSuggestion } from '@/app/actions';
import { MAX_SUGGESTION_CHARS } from '@/lib/types';

/**
 * ===========================================================================
 *  components/SuggestionsButton.tsx - boton flotante "Sugerencias"
 * ===========================================================================
 * La app es anonima: no hay login, ni comentarios, ni formulario de contacto.
 * Sin este boton, quien la usa no tiene NINGUNA forma de decir nada, y las
 * ideas buenas se pierden en el momento ("esto estaria mejor si...").
 *
 * DECISIONES DE UX:
 *  - Flotante y siempre visible, pero pequeno: no tapa el flujo principal ni
 *    el boton de generar recetas (la pagina reserva espacio abajo, ver
 *    `pb-28` en app/page.tsx).
 *  - Hoja inferior en movil (`items-end`) y dialogo centrado en escritorio
 *    (`sm:items-center`): en el movil el pulgar llega, en el portatil no
 *    aparece pegado al borde.
 *  - Un solo campo de texto y ni un dato personal: cuanta menos friccion, mas
 *    ideas llegan. Ya no se pide email porque la respuesta sale del chat de
 *    WhatsApp del propio usuario.
 *
 * ACCESIBILIDAD (lo que se suele olvidar en un modal):
 *  - `role="dialog"` + `aria-modal` + titulo enlazado con `aria-labelledby`.
 *  - Escape cierra, el foco entra en el textarea al abrir y vuelve al boton al
 *    cerrar.
 *  - El fondo no hace scroll mientras el panel esta abierto.
 *  - Los estados de envio y de error se anuncian con `role="status"` /
 *    `role="alert"`.
 *
 * DONDE ACABA EL TEXTO: en tu WhatsApp. La Server Action (`sendSuggestion` ->
 * lib/suggestions.ts) devuelve un enlace `wa.me` con el texto ya escrito y el
 * usuario solo tiene que pulsar enviar. No se guarda nada en el servidor, y el
 * numero de destino no existe en el navegador hasta ese momento (por eso no es
 * un enlace `wa.me` fijo en el HTML: los rastreadores lo cosecharian).
 * ===========================================================================
 */

/** Debajo de esto no hay sugerencia, hay un "ok" (mismo minimo que el servidor). */
const MIN_CHARS = 5;

export default function SuggestionsButton() {
  const [abierto, setAbierto] = useState(false);
  const [mensaje, setMensaje] = useState('');
  /** Honeypot: un humano no lo ve, un bot lo rellena (ver lib/suggestions.ts). */
  const [trampa, setTrampa] = useState('');

  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * Enlace `wa.me` con la sugerencia ya escrita. Sustituye al antiguo booleano
   * `enviado`: aqui no se envia nada, se prepara el mensaje para que lo mande
   * el propio usuario (ver la cabecera de lib/suggestions.ts).
   */
  const [enlace, setEnlace] = useState<string | null>(null);

  const botonRef = useRef<HTMLButtonElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const enlaceRef = useRef<HTMLAnchorElement>(null);
  const cerrarRef = useRef<HTMLButtonElement>(null);

  const limpio = mensaje.trim();
  const puedeEnviar = limpio.length >= MIN_CHARS && !enviando;

  /**
   * Con el panel abierto: foco en el textarea, Escape para cerrar y fondo sin
   * scroll. Se limpia todo al cerrar para no dejar listeners ni estilos sueltos.
   */
  useEffect(() => {
    if (!abierto) return;

    textareaRef.current?.focus();

    const overflowPrevio = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function alPulsarTecla(event: KeyboardEvent) {
      if (event.key === 'Escape') setAbierto(false);
    }

    document.addEventListener('keydown', alPulsarTecla);

    return () => {
      document.removeEventListener('keydown', alPulsarTecla);
      document.body.style.overflow = overflowPrevio;
    };
  }, [abierto]);

  /**
   * Al preparar el enlace desaparece el textarea, asi que el foco se quedaria
   * en el `<body>`: lo llevamos al boton de WhatsApp (o a "Cerrar", si no hay
   * enlace) para que quien navega con teclado no se pierda.
   */
  useEffect(() => {
    if (!enlace) return;
    (enlaceRef.current ?? cerrarRef.current)?.focus();
  }, [enlace]);

  function abrir() {
    setError(null);
    setEnlace(null);
    setAbierto(true);
  }

  function cerrar() {
    setAbierto(false);
    setError(null);
    // El foco vuelve a donde estaba: quien navega con teclado no se pierde.
    botonRef.current?.focus();
  }

  async function preparar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (enviando) return;

    if (limpio.length < MIN_CHARS) {
      setError('Cuéntanos un poco más: la sugerencia es demasiado corta.');
      return;
    }

    setEnviando(true);
    setError(null);

    try {
      // El servidor valida, gasta cupo y devuelve el enlace: el numero de
      // destino no esta en el navegador hasta este preciso momento.
      const resultado = await sendSuggestion({ message: limpio, website: trampa });

      if (!resultado.ok) {
        setError(resultado.error);
        return;
      }

      // Unico caso sin enlace: el honeypot respondio `ok` a un bot. Un humano
      // no llega aqui, pero si algun dia se anade otro camino sin enlace, que
      // lo vea en vez de quedarse mirando un formulario vacio.
      if (!resultado.whatsappUrl) {
        setError('No hemos podido preparar el enlace de WhatsApp. Inténtalo otra vez.');
        return;
      }

      // Solo limpiamos al tener el enlace: si falla, el texto sigue ahi.
      setEnlace(resultado.whatsappUrl);
      setMensaje('');
    } catch {
      setError('No hemos podido preparar tu sugerencia. Revisa tu conexión e inténtalo otra vez.');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <>
      {/* Boton flotante. El `env(safe-area-inset-bottom)` lo sube por encima de
          la barra gestual del iPhone, que si no se come los ultimos 34 px. */}
      <button
        ref={botonRef}
        type="button"
        onClick={abrir}
        aria-haspopup="dialog"
        aria-expanded={abierto}
        className="fixed bottom-[calc(env(safe-area-inset-bottom,0px)+1rem)] right-4 z-40 inline-flex items-center gap-2 rounded-full bg-nevera-600 px-4 py-3 text-base font-semibold text-white shadow-lg shadow-nevera-900/25 transition hover:bg-nevera-700 active:scale-[0.98]"
      >
        <IconoBombilla />
        <span>Sugerencias</span>
      </button>

      {abierto ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
          {/* Fondo: cierra al pulsar fuera. Va con `aria-hidden` porque el
              boton de cerrar de verdad esta dentro del panel. */}
          <div
            aria-hidden="true"
            onClick={cerrar}
            className="absolute inset-0 bg-stone-900/40 backdrop-blur-[2px]"
          />

          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="sugerencias-titulo"
            className="relative z-10 max-h-[90dvh] w-full max-w-md animate-fade-up overflow-y-auto rounded-t-3xl bg-white p-5 shadow-xl sm:rounded-3xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="sugerencias-titulo" className="text-xl font-bold text-stone-900">
                  ¿Qué mejorarías?
                </h2>
                <p className="mt-1 text-base leading-relaxed text-stone-600">
                  Cuéntanos qué te falta o qué cambiarías. Nos llega por WhatsApp y lo leemos
                  nosotros, no un robot.
                </p>
              </div>
              <button
                type="button"
                onClick={cerrar}
                aria-label="Cerrar"
                className="-mr-1 -mt-1 shrink-0 rounded-full p-2 text-stone-400 transition hover:bg-stone-100 hover:text-stone-700"
              >
                <IconoCerrar />
              </button>
            </div>

            {enlace ? (
              /* Todo listo, pero NADA enviado todavia: quien manda es el
                 usuario desde su WhatsApp. Un "ya nos ha llegado" aqui seria
                 mentira, y enganar una vez quema el boton para siempre. */
              <div role="status" className="mt-6 space-y-3 text-center">
                <span
                  aria-hidden="true"
                  className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-nevera-100 text-nevera-700"
                >
                  <IconoWhatsApp className="h-7 w-7" />
                </span>
                <p className="text-lg font-semibold text-stone-900">Tu sugerencia está lista</p>
                <p className="text-base leading-relaxed text-stone-600">
                  Pulsa el botón: se abrirá WhatsApp con el texto ya escrito y solo tendrás que
                  darle a enviar.
                </p>
                <a
                  ref={enlaceRef}
                  href={enlace}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-nevera-600 px-5 py-3.5 text-base font-semibold text-white shadow-lg shadow-nevera-600/20 transition hover:bg-nevera-700 active:scale-[0.99]"
                >
                  <IconoWhatsApp />
                  Abrir WhatsApp
                </a>
                <button
                  ref={cerrarRef}
                  type="button"
                  onClick={cerrar}
                  className="w-full rounded-2xl border border-stone-300 bg-white px-5 py-3 text-base font-semibold text-stone-700 transition hover:bg-stone-50 active:scale-[0.99]"
                >
                  Cerrar
                </button>
              </div>
            ) : (
              <form onSubmit={preparar} className="mt-5 space-y-4">
                <div>
                  <label
                    htmlFor="sugerencia-mensaje"
                    className="text-sm font-semibold uppercase tracking-wide text-stone-600"
                  >
                    Tu sugerencia
                  </label>
                  <textarea
                    id="sugerencia-mensaje"
                    ref={textareaRef}
                    value={mensaje}
                    onChange={(event) => setMensaje(event.target.value)}
                    maxLength={MAX_SUGGESTION_CHARS}
                    rows={4}
                    required
                    placeholder="Ej.: me gustaría poder decir que no tengo horno…"
                    className="mt-1.5 w-full resize-none rounded-2xl border border-stone-300 bg-white px-4 py-3 text-base text-stone-800 placeholder:text-stone-400 focus:border-nevera-500 focus:outline-none focus:ring-2 focus:ring-nevera-200"
                  />
                  <p className="mt-1 text-right text-xs text-stone-500">
                    {mensaje.length}/{MAX_SUGGESTION_CHARS}
                  </p>
                </div>

                {/* Honeypot: invisible para personas, irresistible para bots
                    (ver el comentario de SuggestionPayload en lib/types.ts). */}
                <div className="hidden" aria-hidden="true">
                  <label htmlFor="sugerencia-website">No rellenes esto</label>
                  <input
                    id="sugerencia-website"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={trampa}
                    onChange={(event) => setTrampa(event.target.value)}
                  />
                </div>

                {error ? (
                  <p
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-base leading-relaxed text-red-800"
                  >
                    {error}
                  </p>
                ) : null}

                <button
                  type="submit"
                  disabled={!puedeEnviar}
                  className="w-full rounded-2xl bg-nevera-600 px-5 py-3.5 text-base font-semibold text-white shadow-lg shadow-nevera-600/20 transition hover:bg-nevera-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-stone-300 disabled:text-stone-500 disabled:shadow-none"
                >
                  {enviando ? 'Preparando…' : 'Continuar en WhatsApp'}
                </button>

                <p className="text-center text-xs leading-relaxed text-stone-500">
                  Sin registro y sin base de datos: el mensaje sale desde tu propio WhatsApp y no
                  se guarda en ningún sitio.
                </p>
              </form>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}

/**
 * Iconos en linea (sin libreria): son tres SVG de 20-28 px y meter un paquete
 * de iconos por esto engordaria el bundle del navegador sin ganar nada.
 * `aria-hidden` porque siempre acompanan a texto o a un `aria-label`.
 */

/** Bombilla: la convencion universal de "tengo una idea". */
function IconoBombilla() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      className="h-5 w-5"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M9.5 18.5h5M10.5 21h3M12 3a6 6 0 0 0-3.4 10.95c.35.24.55.63.55 1.05V16h5.7v-.99c0-.43.2-.82.55-1.06A6 6 0 0 0 12 3Z"
      />
    </svg>
  );
}

/** Aspa de cerrar. */
function IconoCerrar() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      className="h-5 w-5"
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

/** Burbuja de chat: el gesto de WhatsApp sin dibujar su logo (marca registrada). */
function IconoWhatsApp({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      className={className}
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M20.5 11.7a8.5 8.5 0 0 1-12.6 7.5L3.5 20.5l1.4-4.2A8.5 8.5 0 1 1 20.5 11.7Z"
      />
    </svg>
  );
}

