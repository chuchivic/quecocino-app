# QuéCocino · Recetas con lo que tienes

MVP de una PWA que resuelve un micro-dolor diario: **decidir qué cocinar con lo
que hay en casa**. Subes una foto de tus ingredientes —nevera, encimera,
despensa, mesa o mercado— y la app te devuelve 3 recetas que puedes preparar,
indicando qué ingredientes de la foto usa cada una.

> Fase actual: validar la utilidad de la idea con usuarios reales.
> Prioridad: **simplicidad y velocidad de iteración**, no optimización.

---

## 1. Stack

| Pieza | Elección | Por qué |
| --- | --- | --- |
| Framework | Next.js 15 (App Router) + TypeScript | Server Actions = cero boilerplate de API |
| Estilos | Tailwind CSS 3.4 (mobile-first) | Iterar UI sin salir del JSX |
| Imágenes | Supabase Storage (bucket público `nevera-images`) | Subida directa desde el navegador, sin backend propio |
| Visión IA | Google Gemini `gemini-4-hydrogen` (`@google/genai`) | Sucesor de la generación 3.x: rápido, multimodal y **gratuito** (capa *Free tier*), con `gemini-3.5-flash-lite` como respaldo automático si se agota la cuota |
| Estado | `useState` / `useEffect` | Nada de librerías: el estado vive en la sesión |
| Auth / BD | **Ninguna** | El MVP es anónimo y sin historial |

---

## 2. Estructura del proyecto

```
quecocino-app/
├─ app/
│  ├─ actions.ts          # Server Action: descarga la foto + llama a Gemini (x2)
│  ├─ globals.css         # Tailwind + ajustes globales
│  ├─ layout.tsx          # Metadata, manifest, service worker
│  ├─ manifest.json       # Manifest de la PWA
│  └─ page.tsx            # Single page: subir -> analizar -> recetas
├─ components/
│  ├─ ImageUploader.tsx   # Zona de drop + cámara (capture="environment")
│  ├─ RecipeCard.tsx      # Tarjeta de receta (componente puro)
│  └─ ServiceWorkerRegister.tsx
├─ lib/
│  ├─ gemini.ts           # Cliente Gemini + PROMPTS + esquemas JSON
│  ├─ supabaseClient.ts   # Cliente Supabase + subida al bucket
│  └─ types.ts            # Tipos compartidos cliente/servidor
├─ public/
│  ├─ icon-192.png · icon-512.png · icon-maskable-512.png · apple-touch-icon.png
│  └─ sw.js               # Service worker mínimo (instalabilidad)
├─ scripts/
│  ├─ cleanup-storage.mjs # borra fotos antiguas del bucket (npm run cleanup)
│  └─ generate-icons.ps1
├─ supabase/storage-policies.sql
├─ .github/workflows/cleanup.yml # cron diario que llama a npm run cleanup
├─ DEPLOY.md              # despliegue gratis paso a paso (Vercel + alternativas)
├─ .env.local.example
├─ eslint.config.mjs     # ESLint 9 (flat config) con los presets de Next
├─ next.config.js · tailwind.config.ts · postcss.config.mjs · tsconfig.json
└─ package.json
```

---

## 3. Puesta en marcha (paso a paso)

### 3.1 Requisitos

- Node.js 18.18+ (recomendado 20 o 22)
- Una cuenta de [Supabase](https://supabase.com) (gratis)
- Una API key de [Google AI Studio](https://aistudio.google.com/app/apikey) (gratis)

### 3.2 Instalar dependencias

```bash
cd quecocino-app
npm install
```

### 3.3 Crear el proyecto en Supabase y el bucket

1. Entra en Supabase → **New project** (elige región EU si tus usuarios están en
   España: menos latencia).
2. Ve a **Storage** → **New bucket**:
   - **Name:** `nevera-images`
   - **Public bucket:** ✅ activado
   - **File size limit:** 8 MB (coincide con la validación de la app)
3. Añade la policy de subida anónima. Dos opciones:

   **Opción A (recomendada): SQL Editor** → pega y ejecuta el contenido de
   [`supabase/storage-policies.sql`](./supabase/storage-policies.sql).

   **Opción B (UI):** Storage → `nevera-images` → **Policies** → *New policy* →
   plantilla **"Allow public insert"** (rol `anon`, operación `INSERT`).

   Sin esta policy el navegador recibirá `new row violates row-level security
   policy` la primera vez que intentes subir una foto.
4. Copia tus credenciales:
   - **Project URL** → *Project Settings → Data API*
   - **anon public key** → *Project Settings → API Keys*

### 3.4 Variables de entorno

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
NEXT_PUBLIC_SUPABASE_URL=https://tu-proyecto.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJhbGciOi...
GEMINI_API_KEY=AIza...
```

> `GEMINI_API_KEY` **no** lleva el prefijo `NEXT_PUBLIC_` a propósito: así solo
> existe en el servidor y nunca se filtra al bundle del navegador.

`.env.local.example` incluye además dos variables **opcionales**, que solo usa el
script de limpieza (§6) y que **no** deben existir en el deploy:

```env
SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOi...   # SECRETA: se salta todas las RLS
NEVERA_MAX_AGE_DAYS=7                     # antigüedad máxima de las fotos
```

Sin ellas la app funciona igual; `npm run cleanup` es lo único que las necesita.


### 3.5 Iconos (opcional, ya vienen generados)

```bash
npm run icons   # regenera los PNG placeholder con PowerShell + System.Drawing
```

### 3.6 Arrancar en desarrollo

```bash
npm run dev
# http://localhost:3000
```

Prueba con una foto real de tus ingredientes (nevera, encimera o despensa; mejor con luz).

### 3.7 Comprobar que todo compila

```bash
npm run lint        # ESLint 9 (flat config)
npm run typecheck   # tsc --noEmit
npm run build       # build de producción
npm start           # sirve el build
```

### 3.8 Desplegar (Vercel)

Guía completa, con comprobaciones y alternativas gratis: **[`DEPLOY.md`](./DEPLOY.md)**.

Resumen:

1. Sube el repo a GitHub (`git init`, `git add .`, `git commit`, `git push`). El
   proyecto aún no tiene `.git`.
2. En Vercel: **Add New → Project** → importa el repo (si la app está en una
   subcarpeta, configúrala como *Root Directory*).
3. En **Environment Variables** añade las tres variables del `.env.local`
   (`GEMINI_API_KEY` sin `NEXT_PUBLIC_`, marcada como *Sensitive*).
4. Deploy. El service worker y el manifest se sirven solos; la app es instalable
   en Android/iOS ("Añadir a pantalla de inicio").
5. Ajusta **Settings → Functions → Function Region** a `fra1`/`cdg1` (la misma que
   tu proyecto de Supabase) y programa la limpieza con GitHub Actions
   (`.github/workflows/cleanup.yml` ya está incluido).


---

## 4. Cómo funciona el flujo

```
[Cliente]  elige foto ──▶ sube a Supabase Storage ──▶ URL pública
     │                                                    │
     └── analyzeFridgeImage(url)  (Server Action) ────────┘
              │
              ├─ 1) descarga la foto (valida MIME + ≤8MB, anti-SSRF)
              ├─ 2) Gemini #1: imagen ➜ ["tomate", "huevo", ...]
              └─ 3) Gemini #2: ingredientes ➜ 3 recetas en JSON
                       │
[Cliente]  ◀───────────┘  pinta chips de ingredientes + tarjetas
```

**Por qué dos llamadas a Gemini y no una:** cada prompt tiene una sola
responsabilidad (percibir vs. crear), se puede usar una temperatura distinta en
cada una y el usuario ve la lista de ingredientes detectados, que es la promesa
del producto. El coste extra es mínimo porque la segunda llamada no lleva imagen.

**Por qué JSON + `responseSchema`:** Gemini 2.0 Flash soporta *controlled
generation*. Con `responseMimeType: "application/json"` + `responseSchema` el
modelo está obligado a devolver algo que encaje con el esquema, así que la UI
puede hacer `.map()` sin heurísticas ni expresiones regulares. Aun así el código
valida el payload en tiempo de ejecución (defensa en profundidad).

Los prompts viven en [`lib/gemini.ts`](./lib/gemini.ts) con comentarios extensos
explicando por qué se insiste en ignorar objetos no comestibles, por qué se pide
JSON y qué mejoras quedan pendientes.

---

## 5. Restricciones conocidas del MVP (a propósito)

- **Sin autenticación.** Cualquiera puede subir al bucket `nevera-images`.
- **Bucket público.** Cualquiera con la URL ve la foto. Las URLs no son
  enumerables (ruta `fecha/uuid.ext` y, a propósito, **sin policy de `SELECT`**,
  así que nadie puede hacer `list()` sobre el bucket), pero siguen siendo un
  enlace no autenticado que se puede filtrar. En producción: bucket privado +
  `createSignedUrl()` generada en el servidor (5 min de validez).
- **Exposición temporal, no permanente.** `npm run cleanup` borra las fotos con
  más de `NEVERA_MAX_AGE_DAYS` días (7 por defecto) → ver §6.
- **Sin base de datos.** No hay historial: al recargar se pierde todo.
- **Sin rate limiting.** La clave de Gemini es de quien despliega la app; en
  producción conviene limitar por IP (Upstash / Vercel KV) para evitar abuso.
- **Imágenes sin comprimir.** Una foto de móvil puede pesar 3-6 MB. Mejora obvia:
  redimensionar a ~1280 px en el cliente con `canvas` antes de subir (menos coste
  de Storage y subidas más rápidas).
- **Service worker sin caché.** Solo sirve para que la PWA sea instalable.

---

## 6. Limpieza del bucket (fotos antiguas)

Un bucket público significa que la URL de una foto sigue funcionando para
siempre. Para que la ventana de exposición sea **temporal**, el script
[`scripts/cleanup-storage.mjs`](./scripts/cleanup-storage.mjs) borra los objetos
con más de `NEVERA_MAX_AGE_DAYS` días (7 por defecto).

```bash
npm run cleanup:dry                          # simulación: dice qué borraría
npm run cleanup                              # borra de verdad
node scripts/cleanup-storage.mjs --days=30   # otro umbral, solo esta vez
```

Salida típica: recorre las "carpetas" `AAAA-MM-DD/`, informa de cuántos objetos
hay y cuántos va a borrar, y elimina en lotes de 100 mostrando el progreso.

Necesita `SUPABASE_SERVICE_ROLE_KEY` en `.env.local`
(*Project Settings → API Keys → `service_role`*). Esa clave **se salta todas las
policies**: solo se usa en el terminal, nunca en el navegador ni en el deploy. El
script lee el claim `role` del JWT y aborta si le pasas la `anon` key, porque con
ella RLS esconde los objetos y parecería que el bucket está vacío.

**Por qué un script con la Storage API y no `delete from storage.objects` en SQL:**
esa tabla solo guarda **metadatos**; borrar filas por SQL deja el fichero huérfano
en el backend de Storage (ocupa espacio y se sigue sirviendo por su URL).
`remove()` borra metadatos **y** objeto.

**Programarlo** (elige una):

- **Windows (Programador de tareas):** tarea diaria que ejecute `npm run cleanup`
  con "Iniciar en" = la carpeta del proyecto.
- **GitHub Actions:** workflow con `schedule: - cron: "0 4 * * *"` que haga
  `npm ci && npm run cleanup`, pasando la clave como secret del repo.
- **Linux/macOS:** `crontab -e` → `0 4 * * * cd /ruta/quecocino-app && npm run cleanup`.

En Vercel **no** hace falta: obligaría a inyectar la `service_role` en el runtime
de la app y a proteger una ruta nueva. Si algún día lo quieres ahí, crea una route
handler con `CRON_SECRET` y `Authorization: Bearer` en `vercel.json`.

---

## 7. Próximos pasos sugeridos

1. Comprimir la imagen en el cliente (`canvas.toBlob`) antes de subirla.
2. Botón "editar ingredientes" antes de generar recetas (corrige alucinaciones).
3. Guardar las últimas 5 búsquedas en `localStorage`.
4. Campo `missing` en las recetas ("te falta: orégano") añadido al prompt 2.
5. Rate limiting por IP y bucket privado con URLs firmadas.

---

## 8. Problemas frecuentes

| Síntoma | Causa | Solución |
| --- | --- | --- |
| `new row violates row-level security policy` | Falta la policy de INSERT para `anon` | Ejecuta `supabase/storage-policies.sql` |
| `Faltan NEXT_PUBLIC_SUPABASE_URL...` | No hay `.env.local` o no reiniciaste el servidor | Crea `.env.local` y reinicia `npm run dev` |
| `La imagen debe estar alojada en el bucket de Supabase del proyecto` | La URL no es del host de tu Supabase (protección anti-SSRF) | Sube la foto con la propia app, no pegues URLs ajenas |
| `La clave de Gemini no es válida...` | `GEMINI_API_KEY` mal copiada o sin permisos | Regenera la key en AI Studio |
| `Hemos alcanzado el límite gratuito de Gemini` | Cuota gratuita agotada (por minuto/día) | Espera o activa facturación |
| La vista previa sale en blanco con fotos de iPhone | El navegador no sabe renderizar HEIC | Es solo la previsualización: la subida y el análisis funcionan |
| El servidor de desarrollo no sube fotos desde el móvil | Contexto no seguro (`http://192.168.x.x`) | Se usa un fallback de nombre de archivo; para cámara y PWA prueba con HTTPS (Vercel) |
| `npm run cleanup` dice "Objetos en el bucket: 0" y el bucket no está vacío | Usaste la `anon` key o falta la `service_role` (RLS oculta los objetos) | Usa la clave `service_role` en `SUPABASE_SERVICE_ROLE_KEY` |
| `Faltan NEXT_PUBLIC_SUPABASE_URL y/o SUPABASE_SERVICE_ROLE_KEY` al limpiar | No existe `.env.local` o la clave está vacía | Rellena ambas en `.env.local` (§3.4) |

---

## 9. Checklist de la primera prueba real

- [ ] `npm install` sin errores
- [ ] `.env.local` con las 3 variables
- [ ] Bucket `nevera-images` creado, público y con policy de INSERT para `anon`
- [ ] `npm run dev` levanta en `http://localhost:3000`
- [ ] Subir una foto devuelve ingredientes + 3 recetas
- [ ] `npm run build` termina sin errores
- [ ] `npm run cleanup:dry` lista el bucket sin borrar nada (necesita la `service_role`)
- [ ] En el móvil aparece la opción "Añadir a pantalla de inicio"
