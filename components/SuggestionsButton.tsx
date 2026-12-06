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
 *  - El email es OPCIONAL. Pedirlo obligatorio mataria la mitad de las
 *    sugerencias; sin el, la mayoria siguen siendo utiles.
 *  - Un solo campo de texto: cuanta menos friccion, mas ideas llegan.
 *
 * ACCESIBILIDAD (lo que se suele olvidar en un modal):
 *  - `role="dialog"` + `aria-modal` + titulo enlazado con `aria-labelledby`.
 *  - Escape cierra, el foco entra en el textarea al abrir y vuelve al boton al
 *    cerrar.
 *  - El fondo no hace scroll mientras el panel esta abierto.
 *  - Los estados de envio y de error se anuncian con `role="status"` /
 *    `role="alert"`.
 *
 * DONDE ACABA EL TEXTO: en un correo (Server Action `sendSuggestion` ->
 * lib/suggestions.ts). No se guarda nada en el servidor.
 * ===========================================================================
 */

/** Debajo de esto no hay sugerencia, hay un "ok" (mismo minimo que el servidor). */
const MIN_CHARS = 5;

/** Copia laxa de la validacion del servidor: aqui solo es feedback inmediato. */
const MAX_EMAIL_CHARS = 160;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function SuggestionsButton() {
  const [abierto, setAbierto] = useState(false);
  const [mensaje, setMensaje] = useState('');
  const [email, setEmail] = useState('');
  /** Honeypot: un humano no lo ve, un bot lo rellena (ver lib/suggestions.ts). */
  const [trampa, setTrampa] = useState('');

  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enviado, setEnviado] = useState(false);

  const botonRef = useRef<HTMLButtonElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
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
   * Al confirmar el envio desaparece el textarea, asi que el foco se quedaria
   * en el `<body>`: lo llevamos al boton "Cerrar" para que quien navega con
   * teclado no se pierda.
   */
  useEffect(() => {
    if (enviado) cerrarRef.current?.focus();
  }, [enviado]);


  function abrir() {
    setError(null);
    setEnviado(false);
    setAbierto(true);
  }

  function cerrar() {
    setAbierto(false);
    setError(null);
    // El foco vuelve a donde estaba: quien navega con teclado no se pierde.
    botonRef.current?.focus();
  }

  async function enviar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (enviando) return;

    if (limpio.length < MIN_CHARS) {
      setError('Cuéntanos un poco más: la sugerencia es demasiado corta.');
      return;
    }

    const contacto = email.trim();
    if (contacto && (contacto.length > MAX_EMAIL_CHARS || !EMAIL_RE.test(contacto))) {
      setError('Ese email no parece válido. Revísalo o déjalo vacío.');
      return;
    }

    setEnviando(true);
    setError(null);

    try {
      const resultado = await sendSuggestion({
        message: limpio,
        email: contacto || undefined,
        website: trampa,
      });

      if (!resultado.ok) {
        setError(resultado.error);
        return;
      }

      // Solo limpiamos al confirmar el envio: si falla, el texto sigue ahi.
      setEnviado(true);
      setMensaje('');
      setEmail('');
    } catch {
      setError('No hemos podido enviar tu sugerencia. Revisa tu conexión e inténtalo otra vez.');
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
        className="fixed bottom-[calc(env(safe-area-inset-bottom,0px)+1rem)] right-4 z-40 inline-flex items-center gap-2 rounded-full bg-nevera-600 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-nevera-900/25 transition hover:bg-nevera-700 active:scale-[0.98]"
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
                <h2 id="sugerencias-titulo" className="text-lg font-bold text-stone-900">
                  ¿Qué mejorarías?
                </h2>
                <p className="mt-1 text-sm leading-relaxed text-stone-600">
                  Cuéntanos qué te falta o qué cambiarías. Lo leemos nosotros, no un robot.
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

            {enviado ? (
              /* Confirmacion. Nada de "gracias" generico: se dice que el
                 mensaje ha llegado de verdad y que puede que no haya respuesta. */
              <div role="status" className="mt-6 space-y-3 text-center">
                <span
                  aria-hidden="true"
                  className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-nevera-100 text-nevera-700"
                >
                  <IconoCheck />
                </span>
                <p className="text-base font-semibold text-stone-900">
                  ¡Gracias! Ya nos ha llegado.
                </p>
                <p className="text-sm text-stone-600">
                  La leemos todas, aunque no siempre podamos contestar.
                </p>
                <button
                  ref={cerrarRef}
                  type="button"
                  onClick={cerrar}
                  className="w-full rounded-2xl bg-stone-900 px-5 py-3 text-sm font-semibold text-white transition active:scale-[0.99]"
                >
                  Cerrar
                </button>
              </div>
            ) : (
              <form onSubmit={enviar} className="mt-5 space-y-4">
                <div>
                  <label
                    htmlFor="sugerencia-mensaje"
                    className="text-xs font-semibold uppercase tracking-wide text-stone-500"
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
                    className="mt-1.5 w-full resize-none rounded-2xl border border-stone-300 bg-white px-4 py-3 text-sm text-stone-800 placeholder:text-stone-400 focus:border-nevera-500 focus:outline-none focus:ring-2 focus:ring-nevera-200"
                  />
                  <p className="mt-1 text-right text-[11px] text-stone-400">
                    {mensaje.length}/{MAX_SUGGESTION_CHARS}
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="sugerencia-email"
                    className="text-xs font-semibold uppercase tracking-wide text-stone-500"
                  >
                    Tu email (opcional)
                  </label>
                  <input
                    id="sugerencia-email"
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    maxLength={MAX_EMAIL_CHARS}
                    placeholder="tu@email.com"
                    className="mt-1.5 w-full rounded-2xl border border-stone-300 bg-white px-4 py-3 text-sm text-stone-800 placeholder:text-stone-400 focus:border-nevera-500 focus:outline-none focus:ring-2 focus:ring-nevera-200"
                  />
                  <p className="mt-1 text-[11px] text-stone-400">
                    Solo si quieres que te contestemos.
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
                    className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
                  >
                    {error}
                  </p>
                ) : null}

                <button
                  type="submit"
                  disabled={!puedeEnviar}
                  className="w-full rounded-2xl bg-nevera-600 px-5 py-3.5 text-sm font-semibold text-white shadow-lg shadow-nevera-600/20 transition hover:bg-nevera-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-stone-300 disabled:text-stone-500 disabled:shadow-none"
                >
                  {enviando ? 'Enviando…' : 'Enviar sugerencia'}
                </button>

                <p className="text-center text-[11px] leading-relaxed text-stone-400">
                  Sin registro y sin base de datos: el mensaje nos llega por correo y no se guarda
                  en ningún sitio.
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

/** Check del estado "enviado". */
function IconoCheck() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      className="h-7 w-7"
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="m5 13 4 4L19 7" />
    </svg>
  );
}

