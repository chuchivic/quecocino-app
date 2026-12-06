# QuéCocino · Recetas con lo que tienes

MVP de una PWA que resuelve un micro-dolor diario: **decidir qué cocinar con lo
que hay en casa**. Haces una foto de tus ingredientes —nevera, encimera,
despensa, mesa o mercado— y la app te devuelve 3 recetas que puedes preparar,
diciendo qué usas de lo que ya tienes, qué te falta (opcional) y qué especias
realzarían cada plato.

> Fase actual: validar la utilidad de la idea con usuarios reales.
> Prioridad: **simplicidad y velocidad de iteración**, no optimización.

**La foto no se guarda en ningún sitio.** Se reduce en el propio móvil y se
envía dentro de la Server Action: no hay bucket, ni base de datos, ni URL
pública, ni copia en el servidor. Lo único que se escribe en el dispositivo es
el **texto** de las recetas (`localStorage`), nunca la imagen.

---

## 1. Stack

| Pieza | Elección | Por qué |
| --- | --- | --- |
| Framework | Next.js 15 (App Router) + TypeScript | Server Actions = cero boilerplate de API |
| Estilos | Tailwind CSS 3.4 (mobile-first) | Iterar UI sin salir del JSX |
| Imagen | `canvas` en el navegador → JPEG ~1600 px | ~300 KB en vez de 4 MB, sin EXIF y sin almacenar nada |
| Visión IA | Google Gemini `gemini-3.5-flash-lite` (`@google/genai`) | El **más barato** del catálogo (0,30 / 2,50 USD por millón), multimodal y **gratuito** (capa *Free tier*), con `gemini-4-hydrogen` de respaldo automático |
| Estado | `useState` / `useEffect` | Nada de librerías: el estado vive en la sesión |
| Persistencia | `localStorage` (solo texto) | Que recargar o bloquear el móvil no borre las recetas |
| Sugerencias | Enlace `wa.me` generado en el servidor | Recibirlas en el móvil sin cuenta de empresa, plantillas ni coste por mensaje |
| Auth / BD / Storage | **Ninguno** | El MVP es anónimo y no almacena fotos |

---

## 2. Estructura del proyecto

```
quecocino-app/
├─ app/
│  ├─ actions.ts          # Server Action: valida la foto en base64 y llama a Gemini (x2)
│  ├─ globals.css         # Tailwind + ajustes globales
│  ├─ layout.tsx          # Metadata, manifest, service worker, maxDuration
│  ├─ manifest.json       # Manifest de la PWA
│  └─ page.tsx            # Single page: elegir foto -> analizar -> recetas
├─ components/
│  ├─ ImageUploader.tsx   # Zona de drop + cámara (capture="environment")
│  ├─ RecipeCard.tsx      # Tarjeta: lo que tienes / te falta / para realzar / pasos
│  ├─ ServiceWorkerRegister.tsx
│  └─ SuggestionsButton.tsx # Botón flotante "Sugerencias" -> enlace de WhatsApp
├─ lib/
│  ├─ gemini.ts           # Cliente Gemini + PROMPTS + esquemas JSON + normalizadores
│  ├─ history.ts          # Últimas recetas en localStorage (solo texto)
│  ├─ imageCompress.ts    # Reducción a JPEG 1600 px en el navegador (sin EXIF)
│  ├─ ip.ts               # IP del cliente (para los contadores anti-abuso)
│  ├─ suggestions.ts      # Buzón de sugerencias: valida, frena y genera el enlace `wa.me`
│  └─ types.ts            # Tipos y constantes compartidas cliente/servidor
├─ public/
│  ├─ icon-192.png · icon-512.png · icon-maskable-512.png · apple-touch-icon.png
│  └─ sw.js               # Service worker mínimo (instalabilidad)
├─ scripts/generate-icons.ps1
├─ DEPLOY.md              # despliegue gratis paso a paso (Vercel + alternativas)
├─ .env.local.example
├─ eslint.config.mjs      # ESLint 9 (flat config) con los presets de Next
├─ next.config.js · tailwind.config.ts · postcss.config.mjs · tsconfig.json
└─ package.json
```

---

## 3. Puesta en marcha

### 3.1 Requisitos

- Node.js 18.18+ (recomendado 20 o 22)
- Una API key de [Google AI Studio](https://aistudio.google.com/app/apikey) (gratis)

Nada más: no hay cuenta de base de datos ni bucket que crear.

### 3.2 Instalar dependencias

```bash
cd quecocino-app
npm install
```

### 3.3 Variables de entorno

```powershell
# Windows (PowerShell)
Copy-Item .env.local.example .env.local
```

```bash
# macOS / Linux
cp .env.local.example .env.local
```

Edita `.env.local`:

```env
GEMINI_API_KEY=AIza...
```

> `GEMINI_API_KEY` **no** lleva el prefijo `NEXT_PUBLIC_` a propósito: así solo
> existe en el servidor y nunca se filtra al bundle del navegador.

Opcionales (ninguna hace falta para arrancar): `GEMINI_MODEL` y
`GEMINI_FALLBACK_MODEL`, explicadas dentro de `.env.local.example`.

Para que el **botón flotante «Sugerencias»** te llegue por WhatsApp hace falta
una sola variable, `SUGGESTIONS_WHATSAPP` (tu número en formato internacional,
sin `+`: `34600111222`). Sin ella el texto solo se escribe en los logs del
servidor (`[sugerencia] ...`) y el usuario ve un aviso honesto. Paso a paso en
[`DEPLOY.md` §3 bis](./DEPLOY.md#3-bis-buzón-de-sugerencias-opcional-2-min-0-).

### 3.4 Iconos (opcional, ya vienen generados)

```bash
npm run icons   # regenera los PNG placeholder con PowerShell + System.Drawing
```

### 3.5 Arrancar en desarrollo

```bash
npm run dev
# http://localhost:3000
```

Prueba con una foto real de tus ingredientes (nevera, encimera o despensa; mejor con luz).

### 3.6 Comprobar que todo compila

```bash
npm run lint        # ESLint 9 (flat config)
npm run typecheck   # tsc --noEmit
npm run build       # build de producción
npm start           # sirve el build
```

### 3.7 Desplegar (Vercel)

Guía completa, con comprobaciones y alternativas gratis: **[`DEPLOY.md`](./DEPLOY.md)**.

Resumen: importa el repo en Vercel, añade **una** variable de entorno
(`GEMINI_API_KEY`, marcada como *Sensitive*) y Deploy. Nada más.

---

## 4. Cómo funciona el flujo

```
[Cliente]  elige foto
     │
     ├─ 1) canvas: reduce a JPEG ~1600 px (q=0.85) y tira el EXIF   <- ~200 ms
     │
     └─ analyzeIngredients({ base64, mimeType })  (Server Action)
              │
              ├─ 2) valida: base64, <= 2,8 MB y magic bytes (JPG/PNG/WEBP/HEIC)
              ├─ 3) Gemini #1: imagen ➜ ["tomate", "huevo", ...]
              └─ 4) Gemini #2: ingredientes ➜ 3 recetas en JSON
                       │
[Cliente]  ◀───────────┘  chips de ingredientes + tarjetas + guardado del texto
```

**Por qué se comprime en el cliente:** una foto de móvil pesa 3-6 MB y
obligaba a un viaje de subida al bucket + otro de descarga en el servidor. A
1600 px y JPEG 0.85 son ~250-400 KB: el mismo análisis baja de 6,4-7,1 s a
~4,5-5,5 s, gasta menos cuota y **el JPEG del canvas no lleva metadatos**.

**Por qué dos llamadas a Gemini y no una:** cada prompt tiene una sola
responsabilidad (percibir vs. crear), se usa una temperatura distinta en cada
una y el usuario ve la lista de ingredientes detectados, que es la promesa del
producto. El coste extra es mínimo porque la segunda llamada no lleva imagen.

**Por qué JSON + `responseSchema`:** con `responseMimeType: "application/json"`
+ `responseSchema` el modelo está obligado a devolver algo que encaje con el
esquema, así que la UI puede hacer `.map()` sin heurísticas ni expresiones
regulares. Aun así el código valida el payload en tiempo de ejecución.

Los prompts viven en [`lib/gemini.ts`](./lib/gemini.ts) con comentarios extensos
explicando por qué se insiste en ignorar objetos no comestibles, qué especias se
aceptan y qué mejoras quedan pendientes.

---

## 5. Contrato de una receta

Cada receta que devuelve el modelo se normaliza en `lib/gemini.ts` y queda así
(tipo `Recipe` en `lib/types.ts`):

| Campo | Qué es | Cómo se pinta |
| --- | --- | --- |
| `title` | Nombre corto del plato | Título de la tarjeta |
| `summary` | Una frase de gancho | Bajo el título |
| `ingredientsUsed` | Subconjunto **literal** del inventario | Chips verdes · "Usa lo que tienes" |
| `optionalIngredients` | Hasta 4 extras que mejorarían el plato | Chips gris punteado · "Te falta" |
| `seasonings` | 0-3 especias que **realzan** ese plato | Chips ámbar · "Para realzar" |
| `steps` | 2-6 pasos muy breves | Lista numerada |

`seasonings` es un objeto con `name`, `amount` (dosis), `when` (momento:
sofrito, horno, al servir) y `why` (por qué realza el plato). Solo `name` es
obligatorio, así que un "tomillo" suelto también se pinta bien.

Reglas que se aplican **en código**, no solo en el prompt (un prompt es una
petición, no una garantía):

- Se descartan `sal`, `aceite` y `agua`: son despensa base y no aportan nada.
- Se deduplica de forma tolerante ("tomates" = "tomate") y se corta en 3 especias.
- Una especia que ya aparece en `ingredientsUsed` no se repite.
- Lo que se sugiere como especia tampoco se repite en "te falta".
- Si una especia es imprescindible para el plato, el prompt pide que además se
  mencione dentro del paso correspondiente.

Los tres colores de las tarjetas significan exactamente eso: **verde = lo
tienes**, **ámbar = puedes realzar**, **gris punteado = te falta (y es
opcional)**.

---

## 6. Privacidad: qué pasa con tu foto

Sin letra pequeña:

1. La foto **no se sube a ningún sitio ni se guarda**. Se lee en memoria, se
   reduce con `canvas` y se descarta.
2. El JPEG reducido viaja **una vez** a nuestro servidor (Server Action) y de
   ahí a **Google Gemini**, que es quien la "mira". Sin ese envío no hay recetas.
3. No hay bucket, ni URL pública, ni histórico de imágenes, ni logs con la foto.
4. En el dispositivo solo se guarda el **texto** de las últimas recetas
   (`localStorage`, clave `quecocino:last-result:v1`). Se borra al pulsar
   "Nueva foto" o al limpiar los datos del navegador.
5. "No se guarda" **no** significa "no sale del móvil": el envío a Gemini es
   imprescindible. Si esto va en serio, toca revisar los términos del plan
   gratuito de Google (puede usar el contenido para mejorar sus modelos) y
   valorar un plan de pago con retención cero.

Detalle técnico útil: el JPEG que genera `canvas` **no arrastra EXIF**, así que
la geolocalización y los datos de la cámara se quedan en el teléfono. La única
excepción es un HEIC que el navegador no sepa decodificar (Chrome/Firefox de
escritorio): ahí se envía el original tal cual, con sus metadatos.

---

## 7. Restricciones conocidas del MVP (a propósito)

- **Sin autenticación.** Cualquiera con la URL puede generar recetas.
- **Sin base de datos ni historial de servidor.** Lo que se guarda vive en el
  navegador del usuario; en otro dispositivo no aparece.
- **Límite de uso en memoria, no exacto.** `lib/limits.ts` corta a **2 análisis
  cada 5 minutos por IP**, **4 al día por IP** y **10 al día en total**, porque
  la capa gratuita de Gemini son ~10 análisis/día por modelo (20 peticiones, 2
  por análisis). El contador vive en la memoria de cada instancia de Vercel, así que
  con varias instancias o tras un arranque en frío empieza de cero: es un freno
  real contra un bucle de peticiones, **no** un contador de facturación. Para
  exactitud haría falta Upstash Redis / Vercel KV.
- **CSP en modo `Report-Only`.** `next.config.js` ya sirve `nosniff`,
  `X-Frame-Options: DENY`, `Referrer-Policy` y HSTS, pero la política de
  contenido se manda solo como aviso: **no bloquea nada todavía**. Cuando la
  consola del navegador esté limpia, renombra la cabecera a
  `Content-Security-Policy` y ya tendrás el bloqueo.
- **Tope de 2,8 MB por foto.** Viene del límite de 4 MB del cuerpo de una
  Server Action (`next.config.js`) y del +33 % de base64. Con la reducción a
  1600 px no se llega ni de lejos; solo afecta a HEIC que el navegador no pueda
  recomprimir.
- **Service worker sin caché.** Solo sirve para que la PWA sea instalable.
- **El buzón de sugerencias depende de `SUGGESTIONS_WHATSAPP`.** Si falta, el
  botón responde que no está disponible y el texto queda en los logs
  (`[sugerencia] ...`). No envía mensajes por sí solo: devuelve un enlace
  `wa.me` y el usuario le da a enviar (WhatsApp prohíbe lo contrario sin cuenta
  de empresa). Sus frenos (3/día por IP, 45 s entre envíos) viven igual de en
  memoria que los del análisis, con la misma limitación.

---

## 8. Próximos pasos sugeridos

1. Chips de ingredientes editables (borrar/añadir) y regenerar sin repetir foto.
2. Botón "otras ideas" que vuelva a llamar al prompt 2 sin reanalizar la imagen.
3. "Mi especiero" en `localStorage` + interruptor "sin picante" que entren en el
   prompt: sugerencias que encajen con lo que de verdad hay en casa.
4. Rate limiting **compartido** (Upstash Redis / Vercel KV) para que el contador
   sea exacto entre instancias y sobreviva a los arranques en frío.
5. Compartir recetas con `navigator.share` (texto plano, sin foto).

---

## 9. Problemas frecuentes

| Síntoma | Causa | Solución |
| --- | --- | --- |
| `La clave de Gemini no es válida...` | `GEMINI_API_KEY` mal copiada, ausente o sin permisos | Revisa `.env.local` y reinicia `npm run dev`; regenera la key en AI Studio si hace falta |
| `No hemos recibido la foto` / `La foto llegó dañada` | El navegador envió un payload vacío o corrupto | Repite la operación; si persiste, prueba con otra foto |
| `La foto es demasiado grande` | HEIC que el navegador no pudo reducir | Haz la foto en JPG o elige una de menos resolución |
| `El archivo no es una imagen válida (JPG, PNG, WEBP o HEIC)` | Los magic bytes no son de una imagen | Elige una foto real; no se aceptan PDF/SVG/ZIP |
| `Hemos alcanzado el límite gratuito de Gemini` | Cuota gratuita agotada (por minuto/día) | Espera o activa facturación |
| `Gemini está saturado...` | 503 del modelo gratuito | Es normal en Free tier: el respaldo entra solo. Si fallan los dos, reintenta |
| La vista previa sale en blanco con fotos de iPhone | El navegador no sabe renderizar HEIC | Es solo la previsualización: el análisis funciona igual |
| La cámara no se abre en el móvil | Contexto no seguro (`http://192.168.x.x`) | Usa HTTPS (Vercel) o un túnel (`cloudflared`) |
| Al recargar aparecen recetas antiguas | Están guardadas en `localStorage` | Pulsa "Nueva foto" (borra el recuerdo) o limpia los datos del sitio |

---

## 10. Checklist de la primera prueba real

- [ ] `npm install` sin errores
- [ ] `.env.local` con `GEMINI_API_KEY`
- [ ] `npm run dev` levanta en `http://localhost:3000`
- [ ] Una foto devuelve ingredientes + 3 recetas con "te falta" y "para realzar"
- [ ] Recargar la página conserva las recetas (texto) y no la foto
- [ ] El botón «Sugerencias» prepara el enlace y el mensaje llega a tu WhatsApp (si configuraste `SUGGESTIONS_WHATSAPP`)
- [ ] `npm run typecheck` y `npm run build` terminan sin errores
- [ ] En el móvil aparece la opción "Añadir a pantalla de inicio"
