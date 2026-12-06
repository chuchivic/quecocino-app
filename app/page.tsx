'use client';

import { useEffect, useRef, useState } from 'react';
import ImageUploader from '@/components/ImageUploader';
import RecipeCard from '@/components/RecipeCard';
import { analyzeIngredients } from './actions';
import { prepareImageForAnalysis, type PreparedImage } from '@/lib/imageCompress';
import { clearLastResult, loadLastResult, saveLastResult } from '@/lib/history';
import type { AnalyzeResult, AppStatus, Recipe } from '@/lib/types';

/**
 * ===========================================================================
 *  app/page.tsx - QuéCocino (single page + onboarding implicito)
 * ===========================================================================
 * Toda la app vive en esta vista. El estado es local (React hooks): no hay
 * auth ni base de datos.
 *
 * Maquina de estados (status):
 *   idle -> preparing -> analyzing -> done
 *                \-> error (en cualquiera de los dos pasos)
 *
 * `preparing` = reduciendo la foto en el movil con canvas (lib/imageCompress).
 * `analyzing` = esperando a la Server Action (Gemini x2).
 *
 * QUE SE GUARDA (y que no):
 *  - La FOTO no se guarda en ningun sitio: se reduce en memoria, viaja una vez
 *    al servidor y se descarta. Al recargar desaparece.
 *  - El TEXTO de las recetas si se guarda, en `localStorage` y solo en este
 *    dispositivo (lib/history.ts), para no perder la sugerencia al bloquear el
 *    movil o cerrar la pestana.
 *
 * POR QUE UNA PAGINA 'use client' ENTERA:
 * el flujo depende de File, canvas y del estado del input de archivos, todo
 * exclusivo del navegador. Cuando el MVP crezca, lo natural es mover la
 * cabecera a un Server Component y dejar solo el flujo como cliente, pero hoy
 * anadir esa frontera no aporta nada.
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
 * Segundos tras los que el aviso de carga pasa de "Analizando tu foto..." a
 * "Buscando recetas...".
 *
 * POR QUE UN TIEMPO Y NO UN EVENTO REAL: la Server Action hace las DOS llamadas
 * a Gemini (vision -> recetas) dentro de una sola peticion, asi que el
 * navegador no sabe cuando termina la primera. El cambio de texto refleja el
 * orden real de las fases, pero se dispara por reloj. Sin compresion en el
 * cliente la espera era de 6-7 s; ahora son ~4-5 s, de ahi que el umbral baje.
 */
const RECIPES_PHASE_AFTER_SECONDS = 4;

/** Llama a la Server Action poniendo un tope de tiempo a la espera. */
async function analyzeWithTimeout(image: PreparedImage): Promise<AnalyzeResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      // Solo viajan los dos campos del contrato: los metadatos de la
      // compresion (bytes, width...) se quedan en el cliente.
      analyzeIngredients({ base64: image.base64, mimeType: image.mimeType }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                'La IA ha tardado demasiado en responder. Inténtalo de nuevo en un momento.',
              ),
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
  /** true si lo que se ve viene de localStorage y no de un analisis de ahora. */
  const [restored, setRestored] = useState(false);
  // Segundos que lleva pensando Gemini. Se muestran en el aviso de carga para
  // que la espera se entienda y no parezca que la app se ha quedado colgada.
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  // Guardamos la ultima object URL creada para revocarla y evitar fugas de
  // memoria (cada foto en alta resolucion puede ocupar varios MB).
  const previewRef = useRef<string | null>(null);

  // Foto YA comprimida. Se reutiliza al reintentar: recomprimir la misma foto
  // seria tirar ~200 ms y volver a generar exactamente los mismos bytes.
  const preparedRef = useRef<PreparedImage | null>(null);

  useEffect(() => {
    return () => {
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    };
  }, []);

  // Al montar, recuperamos las ultimas recetas guardadas (solo texto).
  // Va en un efecto y no en el estado inicial a proposito: `localStorage` no
  // existe en el servidor y leerlo durante el primer render romperia la
  // hidratacion.
  useEffect(() => {
    const saved = loadLastResult();
    if (!saved) return;

    setIngredients(saved.ingredients);
    setRecipes(saved.recipes);
    setStatus('done');
    setRestored(true);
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

  const isBusy = status === 'preparing' || status === 'analyzing';
  const canGenerate = Boolean(file) && !isBusy;

  // Fase visible del aviso de carga (ver RECIPES_PHASE_AFTER_SECONDS): mientras
  // se prepara la foto o durante los primeros segundos tocamos "analizando";
  // despues el texto pasa a "buscando recetas".
  const loadingPhase: 'ingredients' | 'recipes' =
    status === 'preparing' || elapsedSeconds < RECIPES_PHASE_AFTER_SECONDS
      ? 'ingredients'
      : 'recipes';

  /** El usuario ha elegido (o cambiado) la foto: reseteamos todo el flujo. */
  function handleSelect(nextFile: File) {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);

    const nextPreview = URL.createObjectURL(nextFile);
    previewRef.current = nextPreview;
    preparedRef.current = null;

    setFile(nextFile);
    setPreviewUrl(nextPreview);
    setStatus('idle');
    setError(null);
    setIngredients([]);
    setRecipes([]);
    setRestored(false);
    // Empezar con otra foto invalida el recuerdo anterior.
    clearLastResult();
  }

  /** Volver al estado inicial (nueva foto / borrar resultados). */
  function handleReset() {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = null;
    preparedRef.current = null;

    setFile(null);
    setPreviewUrl(null);
    setStatus('idle');
    setError(null);
    setIngredients([]);
    setRecipes([]);
    setRestored(false);
    clearLastResult();
  }

  /**
   * Flujo principal:
   *  1. Reducimos la foto EN EL NAVEGADOR (JPEG ~1600 px, sin EXIF).
   *  2. La mandamos en base64 a la Server Action, que llama a Gemini x2.
   *  3. Pintamos ingredientes y recetas y guardamos el TEXTO en local.
   */
  async function handleGenerate() {
    if (!file || isBusy) return;

    setError(null);
    setStatus('preparing');

    try {
      // En un reintento reutilizamos la foto ya comprimida.
      const prepared = preparedRef.current ?? (await prepareImageForAnalysis(file));
      preparedRef.current = prepared;

      setStatus('analyzing');
      const result = await analyzeWithTimeout(prepared);

      if (!result.ok) {
        setError(result.error);
        setStatus('error');
        return;
      }

      setIngredients(result.ingredients);
      setRecipes(result.recipes);
      setStatus('done');
      setRestored(false);
      saveLastResult({ ingredients: result.ingredients, recipes: result.recipes });
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Ha ocurrido un error inesperado. Inténtalo de nuevo.',
      );
      setStatus('error');
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-4 pb-28 pt-8 sm:pt-12">
      <header className="text-center">
        <span className="inline-flex items-center gap-2 rounded-full bg-nevera-100 px-3 py-1 text-xs font-semibold uppercase tracking-widest text-nevera-800">
          QuéCocino
        </span>
        <h1 className="mt-4 text-4xl font-extrabold tracking-tight text-stone-900 sm:text-5xl">
          ¿Qué cocino hoy?
        </h1>
        <p className="mx-auto mt-3 max-w-md text-lg leading-relaxed text-stone-600">
          Haz una foto de tu nevera, tu encimera o tu despensa y te digo qué puedes cocinar con lo
          que hay.
        </p>
      </header>

      <section className="mt-8 space-y-4">
        <ImageUploader
          previewUrl={previewUrl}
          disabled={isBusy}
          onSelect={handleSelect}
          onError={(message) => {
            setError(message);
            setStatus('error');
          }}
        />

        {/* Microcopy de confianza: la fricción número uno de una app que pide
            una foto es "¿qué vais a hacer con ella?". Se responde aquí, en
            minúscula y sin letra pequeña de verdad. */}
        <p className="text-center text-sm text-stone-500">
          Sin registro. Tu foto no se guarda: se analiza al momento y se descarta.
        </p>

        <button
          type="button"
          onClick={handleGenerate}
          // Requisito del MVP: el botón solo se habilita cuando hay imagen.
          disabled={!canGenerate}
          className="w-full rounded-2xl bg-nevera-600 px-6 py-4 text-lg font-semibold text-white shadow-lg shadow-nevera-600/20 transition hover:bg-nevera-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-stone-300 disabled:text-stone-500 disabled:shadow-none"
        >
          Generar recetas
        </button>

        {isBusy ? (
          /* Estado de carga en DOS fases visibles ("analizando tu foto" ->
             "buscando recetas") para que 4-20 s de espera no parezcan un
             cuelgue. Los segundos se muestran solo en la fase de análisis: son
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
            <p className="text-base text-stone-700">
              {loadingPhase === 'ingredients' ? 'Analizando tu foto...' : 'Buscando recetas...'}
              {status === 'analyzing' ? (
                /* Math.max evita el feo "(0 s)" en el primer segundo. */
                <span className="text-stone-500"> ({Math.max(elapsedSeconds, 1)} s)</span>
              ) : null}
            </p>
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="space-y-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-base leading-relaxed text-red-800"
          >
            <p>{error}</p>
            {/* Reintentar sin volver a elegir la foto: se reutiliza la imagen ya
                comprimida (preparedRef), así que no cuesta nada al usuario. */}
            {file && !isBusy ? (
              <button
                type="button"
                onClick={handleGenerate}
                className="rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-semibold text-red-800 transition hover:bg-red-100 active:scale-[0.99]"
              >
                Reintentar
              </button>
            ) : null}
          </div>
        ) : null}
      </section>

      {status === 'done' && recipes.length > 0 ? (
        <section className="mt-10 animate-fade-up">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-2xl font-bold text-stone-900">
              Esto es lo que puedes cocinar hoy:
            </h2>
            <button
              type="button"
              onClick={handleReset}
              className="shrink-0 rounded-lg border border-stone-300 bg-white px-4 py-2 text-sm font-semibold text-stone-700 transition hover:bg-stone-50"
            >
              Nueva foto
            </button>
          </div>

          {restored ? (
            /* Aviso honesto: lo que se guarda es el TEXTO de las recetas en este
               dispositivo, no la foto. */
            <p className="mt-3 rounded-xl border border-stone-200 bg-stone-50 px-4 py-2 text-sm leading-relaxed text-stone-600">
              Estas son tus últimas recetas: las guardamos en este dispositivo para que no las
              pierdas al cerrar la app. La foto no se guarda.
            </p>
          ) : null}

          {/* Mostramos el inventario detectado: es la "trazabilidad" del MVP.
              Si el modelo se ha colado con algo, el usuario lo ve al instante. */}
          {ingredients.length > 0 ? (
            <div className="mt-3 rounded-2xl border border-stone-200 bg-white p-4 shadow-card">
              <p className="text-sm font-semibold uppercase tracking-wide text-stone-600">
                Hemos visto {ingredients.length} ingrediente{ingredients.length === 1 ? '' : 's'}
              </p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {ingredients.map((ingredient) => (
                  <li
                    key={ingredient}
                    className="rounded-full bg-stone-100 px-3 py-1.5 text-sm font-medium capitalize text-stone-700"
                  >
                    {ingredient}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {/* Leyenda: los tres colores de las tarjetas, explicados una vez y
              arriba (para no repetirlo en cada receta). */}
          <p className="mt-3 text-sm leading-relaxed text-stone-500">
            Verde: lo que tienes. Ámbar: especias que realzan el plato. Gris punteado: lo que te
            falta y es opcional.
          </p>

          <div className="mt-4 space-y-4">
            {recipes.map((recipe, index) => (
              <RecipeCard key={`${recipe.title}-${index}`} recipe={recipe} index={index} />
            ))}
          </div>

          <button
            type="button"
            onClick={handleReset}
            className="mt-6 w-full rounded-2xl border border-stone-300 bg-white px-6 py-3.5 text-base font-semibold text-stone-700 transition hover:bg-stone-50 active:scale-[0.99]"
          >
            Probar con otra foto
          </button>
        </section>
      ) : null}

      <footer className="mt-auto pt-12 text-center text-sm leading-relaxed text-stone-500">
        <p>
          QuéCocino · MVP anónimo. Las fotos no se guardan en ningún sitio: se envían a Gemini para
          leerlas y se descartan al generar las recetas.
        </p>
        <p className="mt-1">Revisa siempre los ingredientes antes de cocinar.</p>
      </footer>
    </main>
  );
}
