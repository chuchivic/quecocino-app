# Desplegar QuéCocino gratis (Vercel + Gemini)

Guía corta, en orden, con una comprobación al final de cada bloque. Tiempo total
la primera vez: **20-30 minutos**, y el coste es **0 €** (planes gratuitos).

> **Regla de oro:** despliega solo lo que ya funciona en local. Si `npm run dev`
> con tu foto no devuelve recetas, ningún hosting lo va a arreglar.

---

## 0. Antes de empezar

> ¿No sabes de dónde sacar la API key? → **Anexo A**.
> ¿Ya tienes el proyecto en Vercel y quieres que se actualice con cada push? → **Anexo B**.

- [ ] API key de [Google AI Studio](https://aistudio.google.com/app/apikey)
- [ ] Cuenta en [GitHub](https://github.com) y en [Vercel](https://vercel.com) (plan **Hobby**)
- [ ] `npm run dev` funciona con una foto real

✅ **Comprobación:** foto → ingredientes + 3 recetas en `http://localhost:3000`.

---

## 1. Subir el código a GitHub

Vercel despliega desde un repo Git, y este proyecto **todavía no tiene `.git`**:

```bash
cd quecocino-app
git init
git add .
git commit -m "QuéCocino MVP"
git branch -M main
git remote add origin https://github.com/TU_USUARIO/quecocino-app.git
git push -u origin main
```

`.gitignore` ya excluye `.env.local`, `.next/` y `node_modules/`. **No subas nunca
`.env.local`**: las claves se configuran en el panel de Vercel (§3).

✅ **Comprobación:** `git ls-files | findstr /i env` solo muestra
`.env.local.example`.

---

## 2. Vercel: importar el proyecto (3 min)

1. [vercel.com/new](https://vercel.com/new) → importa el repo de GitHub.
2. **Framework Preset:** `Next.js` (se detecta solo). No toques *Build Command*
   (`npm run build`), *Output Directory* ni *Install Command*.
3. **Root Directory:** si en el repo la app está dentro de una carpeta (`quecocino-app/`),
   pulsa *Edit* y selecciónala. Si subiste el contenido de `quecocino-app/` a la raíz del
   repo, déjalo vacío.
4. **No** pulses Deploy todavía: primero las variables (§3).
   (Si ya desplegaste, no pasa nada: al añadirlas harás *Redeploy*.)

---

## 3. Variables de entorno (5 min)

*Settings → Environment Variables* → crea **una**, marcando los tres entornos
(**Production**, **Preview**, **Development**):

| Nombre | Valor | ¿Sensible? |
| --- | --- | --- |
| `GEMINI_API_KEY` | `AIza...` | **sí** (marca *Sensitive*) |

Tres avisos que ahorran disgustos:

- **`GEMINI_API_KEY` va sin `NEXT_PUBLIC_`.** Con el prefijo acabaría dentro del
  JavaScript que descarga el navegador y cualquiera podría gastar tu cuota.
- **Si te quedan variables viejas de Supabase**, bórralas
  (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
  `SUPABASE_SERVICE_ROLE_KEY`). La app ya no las lee y solo confunden.
- Las variables de entorno se **inyectan en tiempo de build**: si cambias una,
  hay que hacer *Deployments → ⋯ → Redeploy*, no basta con guardar.
- **`GEMINI_MODEL` es opcional**: si no la creas, la app usa
  `gemini-3.5-flash-lite`, el modelo **más barato** del catálogo y también de la
  **capa gratuita** de Google (no hay factura mientras el proyecto siga en
  *Free tier*). Crearla solo sirve para subir a `gemini-4-hydrogen` (mejor
  redacción, 5x más caro: 1,50 / 7,50 frente a 0,30 / 2,50 USD por millón) sin
  tocar código.
- **`GEMINI_FALLBACK_MODEL` también es opcional** y no hace falta crearla: sin
  ella, la app reintenta una vez con `gemini-4-hydrogen` cuando el modelo
  principal devuelve `429` (cuota gratuita agotada), `404` (modelo retirado) o
  `503` (saturado). La cuota gratuita es **por modelo**, así que el reintento
  suele salvar la petición. Pon `off` si algún día quieres desactivarlo.

### 3 bis. Buzón de sugerencias (opcional, 2 min, 0 €)

La app tiene un **botón flotante «Sugerencias»** (abajo a la derecha): quien la
use puede escribir una idea y te llega **por WhatsApp**. Sin configurar nada el
botón existe pero no prepara nada (el texto solo queda en los logs), así que si
lo has difundido, configúralo antes.

**Cómo funciona, para que no te sorprenda:** la app **no envía mensajes sola**.
El servidor valida el texto y devuelve un enlace `https://wa.me/<tu-numero>?text=…`
con la sugerencia ya escrita; el usuario pulsa *Continuar en WhatsApp* y luego le
da a enviar en su propia app. Llega como un mensaje normal de una persona.

¿Por qué así y no automático? Porque WhatsApp **prohíbe** escribir a un número
que no te ha escrito antes: eso exige cuenta de empresa verificada (Meta
Business), plantillas aprobadas y pago por mensaje (~0,02-0,08 € en España). El
enlace hace el mismo trabajo a coste cero, sin cuenta ni verificación.

1. Añade esta variable en *Settings → Environment Variables*, marcando los tres
   entornos, y luego haz *Redeploy*:

| Nombre | Valor | ¿Sensible? |
| --- | --- | --- |
| `SUGGESTIONS_WHATSAPP` | tu número con prefijo de país y **sin `+`**: `34600111222` | no, pero es un dato personal |

Cuatro cosas que ahorran disgustos:

- **Sin `+`, sin espacios y sin el `0` delante.** `+34 600 11 12 22` →
  `34600111222`. Con `600111222` a secas el enlace abre un chat que no existe.
- **No lleva `NEXT_PUBLIC_`**, y es a propósito: así el número no aparece en el
  HTML ni en el JavaScript que se descarga el navegador. Solo existe en el
  servidor y viaja en la respuesta a un formulario enviado, con honeypot y cupo
  por delante; los bots que rastrean números de WhatsApp en el código no lo
  encuentran. **Si no quieres asociar tu móvil personal**, usa un número
  secundario (una eSIM de prepago) y no hay que tocar nada más.
- **Los frenos ya están en el código** (`lib/suggestions.ts`): 3 sugerencias al
  día por IP, 45 s entre envíos y un campo trampa (*honeypot*) que descarta a los
  bots sin gastar cupo.
- **El número del usuario no se pide.** Al escribirte desde su propio WhatsApp,
  el chat te queda abierto y puedes responderle ahí mismo.

✅ **Comprobación:** antes de desplegar, abre
`https://wa.me/34600111222?text=hola` (con tu número) en el navegador: debe
abrirse WhatsApp con «hola» ya escrito. En producción pulsa el botón, escribe una
sugerencia y comprueba que, tras *Continuar en WhatsApp* y enviar, te llega a tu
chat. En *Logs* de Vercel aparece `[sugerencia] enlace generado` con el número
enmascarado. Si aparece `[sugerencia] sin numero de WhatsApp configurado`, falta
la variable o el *Redeploy*; si aparece
`[sugerencia] SUGGESTIONS_WHATSAPP no parece un numero valido`, al valor le
sobran o le faltan dígitos (deben ser entre 8 y 15).

---

## 4. Deploy y región

1. Pulsa **Deploy**. Tarda 1-2 minutos y te da una URL
   `https://quecocino-app.vercel.app` con **HTTPS automático** (imprescindible: sin
   HTTPS el navegador no deja usar la cámara ni instalar la PWA).
2. *Settings → Functions → **Function Region***: cambia la región por defecto
   (`Washington, D.C. — iad1`) por **`Frankfurt (fra1)`** o **`Paris (cdg1)`**.
   Si no, cada análisis cruza el Atlántico dos veces (ida de la foto + 2 llamadas
   a Gemini).
3. *Settings → General → **Node.js Version***: pon **22.x**. El SDK de Gemini
   (`@google/genai` 3.x) declara `engines: node >=22`; con Node 20 la instalación
   avisa (`EBADENGINE`) y el análisis puede fallar en producción.
4. Opcional: *Settings → Domains* para usar un dominio propio (de pago, ~10 €/año).
   Con el subdominio `*.vercel.app` la app funciona igual.

✅ **Comprobación:** la URL de producción responde y el análisis de una foto
funciona sin errores de configuración.

---

## 5. Verificación post-deploy (5 min)

- [ ] `https://TU-APP.vercel.app/` carga con el título «QuéCocino»
- [ ] `/manifest.json` devuelve 200 y `/sw.js` devuelve 200
- [ ] DevTools → *Application → Manifest*: nombre, `theme-color` e iconos 192/512
- [ ] Una foto → ingredientes + 3 recetas con "te falta" y "para realzar"
- [ ] DevTools → *Network*: la petición de la Server Action pesa menos de 1 MB
- [ ] Recargar conserva las recetas y **no** guarda ninguna imagen
      (*Application → Local Storage* solo muestra `quecocino:last-result:v1`)
- [ ] El botón **«Sugerencias»** abre el panel, prepara el enlace y el mensaje llega a tu WhatsApp (§3 bis)
- [ ] En el móvil: «Añadir a pantalla de inicio» y la cámara se abre directamente

---

## 5 bis. Antes de difundir el enlace (30-40 min, 0 €)

Esto **no es código**: son ajustes en Google y Vercel que multiplican la
capacidad y evitan sustos. Hazlos el día que vayas a compartir la app.

**Capacidad real, para que no haya sorpresas:** la capa gratuita son **20
peticiones al día por modelo y proyecto**, y un análisis gasta **2** (foto →
ingredientes, ingredientes → recetas). O sea, **~10 análisis al día en total**,
no por usuario. Con 5 personas son 2 análisis cada una y el resto del cupo se
queda para ti. Si quieres el doble de margen:

- [ ] **Clave de producción separada de la de desarrollo.** Crea otro proyecto de
      Google (`quecocino-prod`) y usa su clave en Vercel. La cuota es *por
      proyecto*, así que tu `npm run dev` deja de comerse el cupo de producción.
- [ ] **Tope de RPD puesto a mano** en
      <https://aistudio.google.com/rate-limit>. No confíes en el valor por
      defecto: deja escrito cuántas peticiones/día quieres como máximo.
- [ ] **Restringe la clave** a `generativelanguage.googleapis.com` (*API
      restrictions* en Google Cloud). Si se filtra, no sirve para nada más.
- [ ] **Alertas de presupuesto** en Google Cloud Billing: 1 € y 5 €. Aunque sigas
      en Free tier, si algún día activas facturación **Google NO pone tope de
      gasto por defecto**: sin tope, un bucle cuesta dinero de verdad.
- [ ] **Deployment Protection** en Vercel (`ssoProtection`): público si lo
      difundes, protegido si es solo para ti.
- [ ] **Confirma el cupo de los dos modelos**: `node scripts/gemini-check.mjs
      --probe` después del reset de cuota. El principal es
      `gemini-3.5-flash-lite` (barato y rápido) y el respaldo
      `gemini-4-hydrogen`; cada uno gasta **su propio contador**, así que el
      reintento dobla la capacidad, pero solo si de verdad hay cupo ese día.

La app ya frena por sí misma a **2 análisis / 5 min por IP**, **4 al día por IP**
y **10 al día en total** (`lib/limits.ts`), así que un bucle no puede vaciarte el
día. Lo que ese límite **no** puede hacer es darte más cuota: eso es lo de arriba.

**Si la clave se filtra** (runbook, en este orden):

1. **Revócala** en <https://aistudio.google.com/app/apikey> (revocar, no borrar:
   así conservas el histórico).
2. Crea una nueva y actualiza `GEMINI_API_KEY` en Vercel (*Settings → Environment
   Variables*, los tres entornos).
3. **Redeploy** (*Deployments → ⋯ → Redeploy*). Las variables se inyectan en
   build: sin redeploy, la app sigue con la clave vieja.
4. Revisa los logs buscando `[limite]` y `429` para ver si hubo abuso real.

---

## 6. Cuánto cuesta (y cuándo dejaría de ser gratis)

| Servicio | Plan | Coste | Límite que te afecta |
| --- | --- | --- | --- |
| Vercel | Hobby | 0 € | ~100 GB de transferencia/mes; **uso personal no comercial** |
| Gemini `gemini-4-hydrogen` | Free tier | 0 € | cuota por minuto y por día (`429` si te pasas) |

Qué te haría pagar:

- **Mucho tráfico** (>100 GB/mes) → Vercel Pro (20 $/mes) o mover a Cloudflare.
- **Uso comercial** → los términos de Vercel Hobby piden plan Pro si facturas.
- **Cuota de Gemini** → activar facturación en AI Studio (céntimos por miles de
  peticiones). Mientras el proyecto siga en *Free tier* no hay factura.

Lo que **ya no** cuesta nada porque no existe: no hay bucket, ni base de datos,
ni cron que limpie fotos.

---

## 7. Almacenamiento: no hay nada que limpiar

La foto no se guarda en ningún sitio, así que **no hay bucket, ni cron, ni
secretos de limpieza**. Este apartado existe solo para dejar constancia de que
se quitó a propósito: antes había un `npm run cleanup` + un workflow de GitHub
Actions que borraba fotos viejas de Supabase Storage (`NEVERA_MAX_AGE_DAYS`).

Si en tu GitHub quedan los secretos `NEVERA_SUPABASE_URL` /
`NEVERA_SERVICE_ROLE_KEY`, bórralos: ya no los usa nada.

✅ **Comprobación:** en *Actions* no aparece ningún workflow de limpieza y el
repo no tiene carpeta `supabase/`.

---

## 8. Alternativas si no quieres Vercel

| Plataforma | Coste | Ventaja | Pega para este proyecto |
| --- | --- | --- | --- |
| **Vercel Hobby** | 0 € | Next.js nativo, cero config, HTTPS y dominio al instante | Uso personal/no comercial |
| **Cloudflare Workers** (OpenNext) | 0 € sin restricción comercial | Sin *cold starts*, cuota generosa | ~20-30 min de setup: `@opennextjs/cloudflare` + `wrangler.jsonc` + `nodejs_compat` |
| **Netlify Starter** | 0 € | Deploy desde Git, plugin de Next.js | Server Actions funcionan, pero el soporte de Next 15 va por detrás |
| **Render Free** | 0 € | Es un servidor Node normal (`npm start`) | Se suspende sin tráfico: el primer usuario espera ~50 s |
| **Railway / Fly.io** | ya no hay *free* real | — | Solo si aceptas pagar unos euros |

**Cloudflare, en corto** (si te lanzas):

```bash
npm i -D @opennextjs/cloudflare wrangler
npx opennextjs-cloudflare build      # genera .open-next/
npx wrangler deploy                  # publica en workers.dev
```

Necesita un `wrangler.jsonc` con `nodejs_compat` y las variables como *secrets*
(`npx wrangler secret put GEMINI_API_KEY`). Después, verificaciones de §5.

### Probar en el móvil sin desplegar (2 minutos, hoy mismo)

Si lo único que quieres es que la cámara funcione en el móvil ya:

```bash
npm run dev
npx cloudflared tunnel --url http://localhost:3000   # o: npx ngrok http 3000
```

Te da una URL `https://...` temporal hacia tu portátil. No es producción, pero
sirve para validar la idea sin cuenta en ningún sitio.

---

## 9. Problemas típicos en el deploy

| Síntoma | Causa | Solución |
| --- | --- | --- |
| La app carga pero al generar dice que falta `GEMINI_API_KEY` | La variable no está en el entorno de ese deployment | Añádela en *Settings → Environment Variables* y haz *Redeploy* |
| `La foto es demasiado grande` | HEIC grande que el navegador no pudo reducir (payload > 4 MB) | Haz la foto en JPG: el límite es del cuerpo de la Server Action, no de la app |
| La cámara no se abre en el móvil | Estás entrando por `http://` o por la IP de la LAN | Usa la URL `https://…vercel.app` |
| `504 Gateway Timeout` al analizar | La región de funciones está lejos o Gemini tarda | Cambia *Function Region* a `fra1`/`cdg1`; el tiempo de la función ya está subido a 60 s en `app/layout.tsx` (`maxDuration`) |
| Se queda en «Analizando tu foto…» y no termina nunca | La función moría por el `maxDuration` por defecto (10 s) antes de que Gemini respondiera | Ya corregido en el código: 60 s en `app/layout.tsx`, presupuesto de 45 s en `app/actions.ts` y 20 s por intento en `lib/gemini.ts`. Si aún así pasa, mira *Logs* y revisa la *Function Region* |
| Log `503 UNAVAILABLE ... high demand` seguido de `Reintentando con gemini-4-hydrogen` | El modelo gratuito está saturado un momento (normal en Free tier) | Nada que hacer: es el respaldo automático. Si el respaldo también falla, la UI muestra «Gemini está saturado» y basta reintentar |
| `429` de Gemini | Cuota gratuita por minuto agotada | Espera un minuto o activa facturación |
| El build falla con `npm ci` | `package-lock.json` no coincide con `package.json` | Ejecuta `npm install` en local y haz commit del lock |
| Cambio una variable de entorno y no surte efecto | Vercel sigue usando la del deployment anterior | *Deployments → ⋯ → Redeploy* |
| Al recargar aparecen recetas de antes | Están en `localStorage` del usuario (a propósito) | "Nueva foto" las borra; en el servidor no hay nada guardado |
| El botón «Sugerencias» dice que el buzón no está disponible | Falta `SUGGESTIONS_WHATSAPP` o no se ha hecho *Redeploy* | Añádela en *Settings → Environment Variables* y redespliega (§3 bis). El texto queda en *Logs* con `[sugerencia]` |
| El enlace de WhatsApp abre un chat que no existe | Al número le falta el prefijo de país o le sobra el `0` delante | `34600111222`: sin `+`, sin espacios y sin el 0 inicial |
| Log `[sugerencia] SUGGESTIONS_WHATSAPP no parece un numero valido` | El valor tiene menos de 8 o más de 15 dígitos | Corrige la variable y *Redeploy* (§3 bis) |
| Llega el mensaje pero no sé quién es | Es lo esperado: no se pide ningún dato | Responde en el mismo chat de WhatsApp; el mensaje le llegará |

---

## Anexo A — De dónde saco los datos

### A.1 Gemini: la API key

1. Abre [aistudio.google.com/apikey](https://aistudio.google.com/apikey) con la
   cuenta de Google que vayas a usar (no la cambies después: las claves son por
   cuenta/proyecto).
2. **Create API key** → *Create API key in new project* (o elige un proyecto
   existente) → copia la cadena `AIza…` (~39 caracteres).
3. No hay que habilitar nada más: esa clave sirve para la Gemini API y la app usa
   el modelo `gemini-3.5-flash-lite` (por defecto en `lib/gemini.ts`).

   > **Modelo: qué poner y qué no.** La app usa `gemini-3.5-flash-lite` por
   > defecto: es el **más barato** del catálogo (0,30 / 2,50 USD por millón) y
   > **está incluido en la capa gratuita** (la tabla de precios de Google marca
   > *Free Tier: Free of charge* en entrada y salida), así que mientras el
   > proyecto siga en *Free tier* no hay factura.
   >
   > `gemini-2.0-flash` está **apagado** por Google (la API responde 404) y
   > `gemini-3.8-flash` está en la lista de modelos a migrar: su relevo oficial
   > es `gemini-4-hydrogen`. `gemini-4-neon` y `gemini-4-carbon` **no tienen capa
   > gratuita** (solo pago), así que no los uses para este MVP.
   >
   > Si un día quieres **mejor redacción** y te da igual pagar 5x más (o sigues
   > en Free tier y quieres probar), define `GEMINI_MODEL=gemini-4-hydrogen`.
   > Para cambiarlo **no hace falta desplegar código**: basta editar la variable
   > en Vercel y hacer *Redeploy*.
   >
   > Además, sin configurar nada, la app reintenta una sola vez con
   > `gemini-4-hydrogen` si el modelo principal devuelve `429` (cuota gratuita
   > agotada), `404` (modelo retirado) o `503` (saturado). La cuota gratuita se
   > cuenta **por modelo**, así que el reintento suele salvar la petición; en los
   > logs de Vercel verás
   > `[gemini] gemini-3.5-flash-lite fallo (...). Reintentando con gemini-4-hydrogen...`.
   >
   > **Tiempos (no lo toques salvo que sepas lo que haces).** El SDK de Google
   > reintenta 5 veces por su cuenta ante `429`/`5xx` (backoff de 1 s, 2 s, 4 s,
   > 8 s…). Eso, sumado a nuestro respaldo, hacía que la función de Vercel se
   > quedara sin tiempo y la web pareciera colgada. Ahora el SDK va con
   > `retryOptions.attempts: 1` y `httpOptions.timeout: 20 s` por intento; el
   > servidor se pone un presupuesto de 45 s para las dos llamadas
   > (`app/actions.ts`) y Vercel corta a los 60 s (`maxDuration` en
   > `app/layout.tsx`). Si algo falla, el usuario ve un error en castellano y
   > puede reintentar: nunca una ruleta infinita.
4. En esa misma página ves el plan: si dice **Free tier**, tienes cuota gratuita
   con límite por minuto y por día. Un `429` al probar significa «espera un minuto».
5. Si algún día se filtra: *Delete* la clave y crea otra (en Vercel, actualiza la
   variable y haz *Redeploy*).

---

## Anexo B — Auto-deploy: que cada cambio se publique solo

> **Estado actual (ya hecho):** el repo existe en `git@github.com:chuchivic/quecocino-app.git`,
> la rama es `main` y el primer push ya se hizo. Te queda solo B.1 (comprobar que
> Vercel ve ese repo) y B.3 (el flujo diario).

Tu proyecto de Vercel ya existe; lo que falta es que **esté conectado a Git**. A
partir de ahí, `git push` = deploy, sin tocar el panel.

### B.1 Comprueba el estado del proyecto en Vercel

*Tu proyecto → **Settings → Git***:

- **«Connected Git Repository: usuario/repo»** → ya está conectado, salta a B.3.
- **Botón «Connect Git Repository»** → se creó sin Git (con `vercel` CLI, drag &
  drop o plantilla): conéctalo eligiendo GitHub y el repo.
- Si el proyecto no ofrece conectarse, la vía rápida es borrarlo y volver a
  importarlo desde GitHub (§2). Antes, copia los valores de las variables: se
  reintroducen en un minuto.

### B.2 Sube el código a GitHub (una sola vez)

Primero crea el repo **vacío** en [github.com/new](https://github.com/new): sin
README, sin `.gitignore`, sin licencia (ya los tenemos aquí). Comprueba que tienes
Git: `git --version`.

```bash
cd "C:\Users\chuchivic\.cline\data\workspaces\chat\quecocino-app"
git init
git add .
git commit -m "QuéCocino MVP"
git branch -M main
git remote add origin https://github.com/TU_USUARIO/quecocino-app.git
git push -u origin main
```

- El repo tendrá la app en la **raíz**, así que en Vercel *Root Directory* debe
  quedar **vacío**. Si prefieres un monorepo, guárdala en `quecocino-app/` y pon
  `quecocino-app` como *Root Directory*.
- `.gitignore` ya excluye `.env.local`, `.next/` y `node_modules/`: no subas claves.
- Si Git pide identidad: `git config --global user.name "Tu Nombre"` y
  `git config --global user.email "tu@email"`.

### B.3 El flujo diario (esto es todo)

```bash
git add -A
git commit -m "descripcion del cambio"
git push
```

- `push` a `main` → deployment de **Production** automático (~1-2 min).
- `push` a otra rama o un Pull Request → **Preview** con su propia URL, sin tocar producción.
- ¿Te has equivocado? *Deployments → ⋯ → **Promote to Production*** sobre un deploy
  anterior: rollback instantáneo, sin revertir commits.

### B.4 Reglas que ahorran sustos

- **`.env.local` nunca va al repo.** Las variables viven solo en Vercel (§3).
- Cambiar una variable de entorno **no** redespliega: *Deployments → ⋯ → Redeploy*.
- Ya no hay cron de limpieza: como la foto no se guarda, no hay nada que borrar (§7).
- Vercel construye desde cero en cada push: si añades una dependencia, sube también
  `package-lock.json` (`npm install` lo actualiza).

### B.5 Comprobación de que el circuito funciona

1. Haz un cambio trivial (un comentario en `README.md`) y `git push`.
2. En Vercel → **Deployments** aparece un deployment nuevo con tu mensaje de commit
   en estado *Building* → *Ready*.
3. En GitHub, junto al SHA del commit, sale un ✅ verde de Vercel.
4. Abre la URL de producción y recarga: el cambio está ahí.

Cuando esto se cumple una vez, ya no vuelves a tocar el panel de Vercel para
publicar código.

### B.6 Si el `push` pide la passphrase de la clave SSH

Tu clave `~/.ssh/id_ed25519` (WSL) está protegida con passphrase. En una terminal
interactiva `git push` la pide y funciona; en un proceso no interactivo (scripts,
agentes) falla con:

```
git@github.com: Permission denied (publickey).
fatal: Could not read from remote repository.
```

Solución recomendada: un agente SSH reutilizable entre terminales. Añade esto al
final de `~/.bashrc`:

```bash
# Agente SSH persistente: reutiliza el mismo socket entre terminales
export SSH_AUTH_SOCK="$HOME/.ssh/agent.sock"
if ! ssh-add -l >/dev/null 2>&1; then
  rm -f "$SSH_AUTH_SOCK"
  eval "$(ssh-agent -a "$SSH_AUTH_SOCK")" >/dev/null
fi
```

Luego, **una vez por arranque de WSL**:

```bash
ssh-add ~/.ssh/id_ed25519    # pide la passphrase (solo aquí)
ssh-add -l                   # debe listar la clave
```

A partir de ahí cualquier `git push`, en cualquier terminal, no vuelve a pedirla
(el agente sobrevive al cierre de la terminal; muere al reiniciar Windows/WSL).

Alternativas, por orden de preferencia:

1. **Clave específica sin passphrase para este repo** (más cómodo, menos seguro).
   En GitHub: *repo → Settings → Deploy keys → Add deploy key*, con **Allow write
   access** marcado, y usa esa clave en `~/.ssh/config` para `github.com`.
2. **HTTPS + token** en lugar de SSH:
   `git remote set-url origin https://github.com/chuchivic/quecocino-app.git` y usa un
   *fine-grained token* como contraseña. Si lo guardas con
   `git config --global credential.helper store`, queda en claro en
   `~/.git-credentials`: trátalo como una contraseña más.
3. **GitHub CLI**: `sudo apt install gh && gh auth login && gh auth setup-git`
   configura el helper por ti (flujo por navegador, sin claves).

Comprobación rápida de que la autenticación está resuelta:

```bash
ssh -T git@github.com          # "Hi chuchivic! You've successfully authenticated..."
git ls-remote origin main      # debe devolver el SHA de main sin preguntar nada
```
