import type { Recipe } from '@/lib/types';

/**
 * Tarjeta de receta.
 *
 * Es un componente PURO de presentacion (no tiene estado ni 'use client'):
 * recibe datos ya validados por el servidor y los pinta. Si algun dia
 * hacemos Server Components con datos de una BD, este componente funciona
 * igual sin cambios.
 *
 * Diseno mobile-first: mucha jerarquia tipografica, ingredientes como chips
 * (se escanean de un vistazo) y pasos numerados (se siguen con las manos
 * ocupadas).
 */
type RecipeCardProps = {
  recipe: Recipe;
  /** Posicion en la lista, para el badge numerico (1, 2, 3...). */
  index: number;
};

export default function RecipeCard({ recipe, index }: RecipeCardProps) {
  return (
    <article
      // animate-fade-up: micro-animacion de entrada para que la lista no
      // aparezca de golpe. La desactiva prefers-reduced-motion (globals.css).
      className="animate-fade-up rounded-2xl border border-stone-200 bg-white p-5 shadow-card"
      style={{ animationDelay: `${index * 60}ms` }}
    >
      <header className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-nevera-100 text-sm font-bold text-nevera-700"
        >
          {index + 1}
        </span>
        <div className="min-w-0">
          <h3 className="text-lg font-semibold leading-snug text-stone-900">{recipe.title}</h3>
          {recipe.summary ? (
            <p className="mt-1 text-sm text-stone-600">{recipe.summary}</p>
          ) : null}
        </div>
      </header>

      {recipe.ingredientsUsed.length > 0 ? (
        <section className="mt-4">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
            Usa lo que tienes
          </h4>
          <ul className="mt-2 flex flex-wrap gap-2">
            {recipe.ingredientsUsed.map((ingredient) => (
              <li
                key={`${recipe.title}-${ingredient}`}
                className="rounded-full bg-nevera-50 px-3 py-1 text-xs font-medium capitalize text-nevera-800 ring-1 ring-inset ring-nevera-200"
              >
                {ingredient}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="mt-4">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-stone-500">Pasos</h4>
        <ol className="mt-2 space-y-2">
          {recipe.steps.map((step, stepIndex) => (
            <li key={`${recipe.title}-step-${stepIndex}`} className="flex gap-3 text-sm text-stone-700">
              <span
                aria-hidden="true"
                className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-stone-100 text-[11px] font-semibold text-stone-600"
              >
                {stepIndex + 1}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      </section>
    </article>
  );
}
