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
          className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-nevera-100 text-base font-bold text-nevera-700"
        >
          {index + 1}
        </span>
        <div className="min-w-0">
          <h3 className="text-xl font-bold leading-snug text-stone-900 sm:text-2xl">
            {recipe.title}
          </h3>
          {recipe.summary ? (
            <p className="mt-1.5 text-base leading-relaxed text-stone-600">{recipe.summary}</p>
          ) : null}
        </div>
      </header>

      {recipe.ingredientsUsed.length > 0 ? (
        <section className="mt-4">
          <h4 className="text-sm font-semibold uppercase tracking-wide text-stone-600">
            Usa lo que tienes
          </h4>
          <ul className="mt-2 flex flex-wrap gap-2">
            {recipe.ingredientsUsed.map((ingredient) => (
              <li
                key={`${recipe.title}-${ingredient}`}
                className="rounded-full bg-nevera-50 px-3 py-1.5 text-sm font-medium capitalize text-nevera-800 ring-1 ring-inset ring-nevera-200"
              >
                {ingredient}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {recipe.optionalIngredients.length > 0 ? (
        /* "Te falta": lo que NO tienes. Gris punteado a proposito: es
           informacion para decidir (o para la lista de la compra), nunca un
           requisito, y no debe confundirse con lo que si tienes (verde). */
        <section className="mt-4">
          <h4 className="text-sm font-semibold uppercase tracking-wide text-stone-600">
            Te falta <span className="font-normal normal-case text-stone-500">(opcional)</span>
          </h4>
          <ul className="mt-2 flex flex-wrap gap-2">
            {recipe.optionalIngredients.map((ingredient) => (
              <li
                key={`${recipe.title}-missing-${ingredient}`}
                className="rounded-full border border-dashed border-stone-300 bg-white px-3 py-1.5 text-sm font-medium capitalize text-stone-600"
              >
                {ingredient}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {recipe.seasonings.length > 0 ? (
        /* "Para realzar": el detalle que convierte una cena correcta en una
           buena cena. Ambar para que se lea como "mejora", no como "recado".
           Se muestran dosis y momento porque una especia sin cantidad no
           ayuda a nadie; el motivo va debajo, en una linea por especia. */
        <section className="mt-4">
          <h4 className="text-sm font-semibold uppercase tracking-wide text-amber-700">
            Para realzar{' '}
            <span className="font-normal normal-case text-amber-700">(opcional)</span>
          </h4>
          <ul className="mt-2 flex flex-wrap gap-2">
            {recipe.seasonings.map((seasoning) => {
              const detail = [seasoning.amount, seasoning.when].filter(Boolean).join(' · ');

              return (
                <li
                  key={`${recipe.title}-seasoning-${seasoning.name}`}
                  className="rounded-full bg-amber-50 px-3 py-1.5 text-sm text-amber-900 ring-1 ring-inset ring-amber-200"
                >
                  <span className="font-semibold capitalize">{seasoning.name}</span>
                  {detail ? <span className="ml-1 text-amber-800">{detail}</span> : null}
                </li>
              );
            })}
          </ul>

          {recipe.seasonings.some((seasoning) => seasoning.why) ? (
            <ul className="mt-2 space-y-1.5">
              {recipe.seasonings.map((seasoning) =>
                seasoning.why ? (
                  <li
                    key={`${recipe.title}-why-${seasoning.name}`}
                    className="text-sm leading-relaxed text-stone-600"
                  >
                    <span className="capitalize">{seasoning.name}</span>: {seasoning.why}
                  </li>
                ) : null,
              )}
            </ul>
          ) : null}
        </section>
      ) : null}

      <section className="mt-4">
        <h4 className="text-sm font-semibold uppercase tracking-wide text-stone-600">Pasos</h4>
        <ol className="mt-3 space-y-3">
          {recipe.steps.map((step, stepIndex) => (
            <li
              key={`${recipe.title}-step-${stepIndex}`}
              className="flex gap-3 text-base leading-relaxed text-stone-800"
            >
              <span
                aria-hidden="true"
                className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-stone-100 text-xs font-semibold text-stone-700"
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
