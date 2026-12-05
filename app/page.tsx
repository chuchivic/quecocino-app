'use client';

import { useEffect, useRef, useState } from 'react';
import ImageUploader from '@/components/ImageUploader';
import RecipeCard from '@/components/RecipeCard';
import { analyzeFridgeImage } from './actions';
import { isSupabaseConfigured, uploadImageToStorage } from '@/lib/supabaseClient';
import type { AnalyzeResult, AppStatus, Recipe } from '@/lib/types';

/**
 * ===========================================================================
 *  app/page.tsx - QuéCocino (single page + onboarding implicito)
 * ===========================================================================
 * Toda la app vive en esta vista. El estado es 100% local (React hooks):
 * no hay auth ni base de datos, asi que al recargar se pierde todo. Es
 * exactamente lo que queremos para validar la idea con usuarios reales.
 *
 * Maquina de estados (status):
 *   idle -> uploading -> analyzing -> done
 *                  \-> error (en cualquiera de los dos pasos)
 *
 * POR QUE UNA PAGINA 'use client' ENTERA:
 * el flujo depende de File, URL.createObjectURL y del estado del input de
 * archivos, todo exclusivo del navegador. Cuando el MVP crezca, lo natural
 * es mover la cabecera a un Server Component y dejar solo el flujo como
 * cliente, pero hoy anadir esa frontera no aporta nada.
 * ===========================================================================
 */

/**
 * Tope de espera en el NAVEGADOR (ms). Es la ultima red de seguridad del embudo:
 *  - 20 s por intento a Gemini (lib/gemini.ts)
 *  - 45 s de presupuesto total en el servidor (app/actions.ts)
 *  - 60 s de `maxDuration` en Vercel (app/layout.tsx)
 *  - 75 s aqui
 * Si ni el servidor ni Vercel llegan a contestar (red muda, funcion congelada),
 * la promesa no se resolveria NUNCA y la ruleta giraria para siempre. Con este
 * tope siempre acabamos en un estado con boton: recetas o error reintentable.
 */
const ANALYZE_TIMEOUT_MS = 75_000;

/**
 * Segundos tras los que el aviso de carga pasa de "Analizando ingredientes..."
 * a "Buscando recetas...".
 *
 * POR QUE UN TIEMPO Y NO UN EVENTO REAL: la Server Action hace las DOS llamadas
 * a Gemini (vision -> recetas) dentro de una sola peticion, asi que el
 * navegador no sabe cuando termina la primera. El cambio de texto refleja el
 * orden real de las fases, pero se dispara por reloj: no añade peticiones ni
 * toca el flujo tecnico. Si un dia la accion devuelve las fases por separado,
 * basta con reemplazar esta heuristica por el evento.
 */
const RECIPES_PHASE_AFTER_SECONDS = 6;

/** Llama a la Server Action poniendo un tope de tiempo a la espera. */
async function analyzeWithTimeout(imageUrl: string): Promise<AnalyzeResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      analyzeFridgeImage(imageUrl),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error('La IA ha tardado demasiado en responder. Intentalo de nuevo en un momento.'),
            ),
          ANALYZE_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    // Si gano la Server Action, apagamos el temporizador para no dejar basura.
    if (timer) clearTimeout(timer);
  }
}

export default function HomePage() {
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<AppStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [ingredients, setIngredients] = useState<string[]>([]);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  // Segundos que lleva pensando Gemini. Se muestran en el aviso de carga para
  // que la espera se entienda y no parezca que la app se ha quedado colgada.
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  // Guardamos la ultima object URL creada para revocarla y evitar fugas de
  // memoria (cada foto en alta resolucion puede ocupar varios MB).
  const previewRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    };
  }, []);

  // Cronometro del paso "analizando": se reinicia solo al cambiar de estado.
  useEffect(() => {
    if (status !== 'analyzing') {
      setElapsedSeconds(0);
      return;
    }

    const startedAt = Date.now();
    const intervalId = setInterval(() => {
      setElapsedSeconds(Math.round((Date.now() - startedAt) / 1000));
    }, 1000);

    return () => clearInterval(intervalId);
  }, [status]);

  const isBusy = status === 'uploading' || status === 'analyzing';
  // Si falta configuracion, mostramos el aviso y no dejamos gastar llamadas.
  const configMissing = !isSupabaseConfigured();
  const canGenerate = Boolean(file) && !isBusy && !configMissing;

  // Fase visible del aviso de carga (ver RECIPES_PHASE_AFTER_SECONDS). Mientras
  // se sube la foto o los primeros segundos de analisis tocamos "ingredientes";
  // despues el texto pasa a "recetas". Los dos textos son las dos mitades
  // reales del trabajo del servidor.
  const loadingPhase: 'ingredients' | 'recipes' =
    status === 'uploading' || elapsedSeconds < RECIPES_PHASE_AFTER_SECONDS
      ? 'ingredients'
      : 'recipes';

  /** El usuario ha elegido (o cambiado) la foto: reseteamos todo el flujo. */
  function handleSelect(nextFile: File) {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);

    const nextPreview = URL.createObjectURL(nextFile);
    previewRef.current = nextPreview;

    setFile(nextFile);
    setPreviewUrl(nextPreview);
    setStatus('idle');
    setError(null);
    setIngredients([]);
    setRecipes([]);
    setImageUrl(null);
  }

  /** Volver al estado inicial (nueva foto / borrar resultados). */
  function handleReset() {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = null;

    setFile(null);
    setPreviewUrl(null);
    setStatus('idle');
    setError(null);
    setIngredients([]);
    setRecipes([]);
    setImageUrl(null);
  }

  /**
   * Flujo principal:
   *  1. Subimos la imagen a Supabase Storage desde el NAVEGADOR y obtenemos
   *     su URL publica (asi la Server Action no transporta bytes).
   *  2. Llamamos a la Server Action, que descarga la foto y habla con Gemini.
   *  3. Pintamos ingredientes y recetas.
   */
  async function handleGenerate() {
    if (!file || isBusy || configMissing) return;

    setError(null);
    setIngredients([]);
    setRecipes([]);
    setStatus('uploading');

    try {
      const publicUrl = await uploadImageToStorage(file);
      setImageUrl(publicUrl);

      setStatus('analyzing');
      const result = await analyzeWithTimeout(publicUrl);

      if (!result.ok) {
        setError(result.error);
        setStatus('error');
        return;
      }

      setIngredients(result.ingredients);
      setRecipes(result.recipes);
      setStatus('done');
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Ha ocurrido un error inesperado. Intentalo de nuevo.',
      );
      setStatus('error');
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-4 pb-16 pt-8 sm:pt-12">
      <header className="text-center">
        <span className="inline-flex items-center gap-2 rounded-full bg-nevera-100 px-3 py-1 text-[11px] font-semibold uppercase tracking-widest text-nevera-800">
          QuéCocino
        </span>
        <h1 className="mt-4 text-4xl font-extrabold tracking-tight text-stone-900 sm:text-5xl">
          ¿Qué cocino hoy?
        </h1>
        <p className="mx-auto mt-3 max-w-md text-base text-stone-600">
          Sube una foto de tu nevera, tu encimera o tu despensa y te digo qué puedes cocinar con lo
          que hay.
        </p>
      </header>

      <section className="mt-8 space-y-4">
        {configMissing ? (
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            Falta configurar Supabase en <code className="font-mono text-xs">.env.local</code>. Copia{' '}
            <code className="font-mono text-xs">.env.local.example</code> y reinicia el servidor de
            desarrollo.
          </p>
        ) : null}

        <ImageUploader
          previewUrl={previewUrl}
          disabled={isBusy}
          onSelect={handleSelect}
          onError={(message) => {
            setError(message);
            setStatus('error');
          }}
        />

        {/* Microcopy de confianza: la friccion numero uno de una app que pide
            una foto es "¿que vais a hacer con ella?". Se responde aqui, en
            minuscula y sin letra pequeña de verdad, justo bajo la zona de
            subida. */}
        <p className="text-center text-xs text-stone-400">
          Sin registro. Tu foto solo se usa para generar las recetas.
        </p>

        <button
          type="button"
          onClick={handleGenerate}
          // Requisito del MVP: el boton solo se habilita cuando hay imagen.
          disabled={!canGenerate}
          className="w-full rounded-2xl bg-nevera-600 px-6 py-4 text-base font-semibold text-white shadow-lg shadow-nevera-600/20 transition hover:bg-nevera-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-stone-300 disabled:text-stone-500 disabled:shadow-none"
        >
          Generar recetas
        </button>

        {isBusy ? (
          /* Estado de carga en DOS fases visibles ("analizando ingredientes" ->
             "buscando recetas") para que 5-20 s de espera no parezcan un
             cuelgue. Los segundos se muestran solo en la fase de analisis: son
             el recordatorio de que sigue trabajando. */
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-3 rounded-2xl border border-stone-200 bg-white px-4 py-3 shadow-card"
          >
            <span
              aria-hidden="true"
              className="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-nevera-200 border-t-nevera-600"
            />
            <p className="text-sm text-stone-600">
              {loadingPhase === 'ingredients' ? 'Analizando ingredientes...' : 'Buscando recetas...'}
              {status === 'analyzing' ? (
                /* Math.max evita el feo "(0 s)" en el primer segundo. */
                <span className="text-stone-400"> ({Math.max(elapsedSeconds, 1)} s)</span>
              ) : null}
            </p>
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            {error}
          </div>
        ) : null}
      </section>

      {status === 'done' && recipes.length > 0 ? (
        <section className="mt-10 animate-fade-up">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-xl font-bold text-stone-900">
              Esto es lo que puedes cocinar hoy:
            </h2>
            <button
              type="button"
              onClick={handleReset}
              className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-50"
            >
              Nueva foto
            </button>
          </div>

          {/* Mostramos el inventario detectado: es la "trazabilidad" del MVP.
              Si el modelo se ha colado con algo, el usuario lo ve al instante. */}
          {ingredients.length > 0 ? (
            <div className="mt-3 rounded-2xl border border-stone-200 bg-white p-4 shadow-card">
              <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                Hemos visto {ingredients.length} ingrediente{ingredients.length === 1 ? '' : 's'}
              </p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {ingredients.map((ingredient) => (
                  <li
                    key={ingredient}
                    className="rounded-full bg-stone-100 px-3 py-1 text-xs font-medium capitalize text-stone-700"
                  >
                    {ingredient}
                  </li>
                ))}
              </ul>
              {imageUrl ? (
                <a
                  href={imageUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-3 inline-block text-xs font-medium text-nevera-700 underline decoration-nevera-300 underline-offset-2"
                >
                  Ver la foto analizada
                </a>
              ) : null}
            </div>
          ) : null}

          <div className="mt-4 space-y-4">
            {recipes.map((recipe, index) => (
              <RecipeCard key={`${recipe.title}-${index}`} recipe={recipe} index={index} />
            ))}
          </div>

          <button
            type="button"
            onClick={handleReset}
            className="mt-6 w-full rounded-2xl border border-stone-300 bg-white px-6 py-3.5 text-sm font-semibold text-stone-700 transition hover:bg-stone-50 active:scale-[0.99]"
          >
            Probar con otra foto
          </button>
        </section>
      ) : null}

      <footer className="mt-auto pt-12 text-center text-xs leading-relaxed text-stone-400">
        <p>
          QuéCocino · MVP anónimo. Las fotos se guardan en un bucket público temporal y las recetas
          las genera Gemini.
        </p>
        <p className="mt-1">Revisa siempre los ingredientes antes de cocinar.</p>
      </footer>
    </main>
  );
}
