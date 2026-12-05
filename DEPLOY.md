# Desplegar QuéCocino gratis (Vercel + Supabase + Gemini)

Guía corta, en orden, con una comprobación al final de cada bloque. Tiempo total
la primera vez: **20-30 minutos**, y el coste es **0 €** (planes gratuitos).

> **Regla de oro:** despliega solo lo que ya funciona en local. Si `npm run dev`
> con tu foto no devuelve recetas, ningún hosting lo va a arreglar.

---

## 0. Antes de empezar

> ¿No sabes de dónde sacar la URL, las claves o el bucket? → **Anexo A**.
> ¿Ya tienes el proyecto en Vercel y quieres que se actualice con cada push? → **Anexo B**.

- [ ] Proyecto en [Supabase](https://supabase.com) con el bucket `nevera-images`
      (público, límite 8 MB) y `supabase/storage-policies.sql` ejecutado → README §3.3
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

*Settings → Environment Variables* → crea **tres**, marcando los tres entornos
(**Production**, **Preview**, **Development**):

| Nombre | Valor | ¿Sensible? |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://tu-proyecto.supabase.co` | no |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `eyJhbGciOi...` (anon public) | no |
| `GEMINI_API_KEY` | `AIza...` | **sí** (marca *Sensitive*) |

Tres avisos que ahorran disgustos:

- **`GEMINI_API_KEY` va sin `NEXT_PUBLIC_`.** Con el prefijo acabaría dentro del
  JavaScript que descarga el navegador y cualquiera podría gastar tu cuota.
- **No pongas `SUPABASE_SERVICE_ROLE_KEY`** en Vercel. La app no la usa: solo la
  necesita `npm run cleanup` en tu máquina o en GitHub Actions (§7).
- Las variables `NEXT_PUBLIC_*` se **inyectan en tiempo de build**. Si las cambias,
  hay que hacer *Deployments → ⋯ → Redeploy*, no basta con guardar.
- **`GEMINI_MODEL` es opcional**: si no la creas, la app usa
  `gemini-4-hydrogen`, que ya está en la **capa gratuita** de Google (no hay
  factura mientras el proyecto siga en *Free tier*). Crearla solo sirve para
  bajar a `gemini-3.5-flash-lite` (también gratuita, y la más barata si algún
  día pasas a pago) sin tocar código.
- **`GEMINI_FALLBACK_MODEL` también es opcional** y no hace falta crearla: sin
  ella, la app reintenta una vez con `gemini-3.5-flash-lite` cuando el modelo
  principal devuelve `429` (cuota gratuita agotada), `404` (modelo retirado) o
  `503` (saturado). La cuota gratuita es **por modelo**, así que el reintento
  suele salvar la petición. Pon `off` si algún día quieres desactivarlo.

---

## 4. Deploy y región

1. Pulsa **Deploy**. Tarda 1-2 minutos y te da una URL
   `https://quecocino-app.vercel.app` con **HTTPS automático** (imprescindible: sin
   HTTPS el navegador no deja usar la cámara ni instalar la PWA).
2. *Settings → Functions → **Function Region***: cambia la región por defecto
   (`Washington, D.C. — iad1`) por **`Frankfurt (fra1)`** o **`Paris (cdg1)`**, la
   misma que elegiste para el proyecto de Supabase. Si no, cada análisis hace dos
   viajes transatlánticos (descarga de la foto + 2 llamadas a Gemini).
3. *Settings → General → **Node.js Version***: pon **22.x**. El SDK de Gemini
   (`@google/genai` 3.x) declara `engines: node >=22`; con Node 20 la instalación
   avisa (`EBADENGINE`) y el análisis puede fallar en producción.
4. Opcional: *Settings → Domains* para usar un dominio propio (de pago, ~10 €/año).
   Con el subdominio `*.vercel.app` la app funciona igual.

✅ **Comprobación:** la URL de producción responde y no muestra el error de
configuración de Supabase.

---

## 5. Verificación post-deploy (5 min)

- [ ] `https://TU-APP.vercel.app/` carga con el título «QuéCocino»
- [ ] `/manifest.json` devuelve 200 y `/sw.js` devuelve 200
- [ ] DevTools → *Application → Manifest*: nombre, `theme-color` e iconos 192/512
- [ ] Subir una foto → aparecen ingredientes y 3 recetas
- [ ] Supabase → *Storage → nevera-images*: la foto está ahí
- [ ] En el móvil: «Añadir a pantalla de inicio» y la cámara se abre directamente
- [ ] `npm run cleanup:dry` en local lista esa foto (con la `service_role`)

---

## 6. Cuánto cuesta (y cuándo dejaría de ser gratis)

| Servicio | Plan | Coste | Límite que te afecta |
| --- | --- | --- | --- |
| Vercel | Hobby | 0 € | ~100 GB de transferencia/mes; **uso personal no comercial** |
| Supabase | Free | 0 € | ~1 GB de Storage y unos GB de egress/mes |
| Gemini 2.0 Flash | Free tier | 0 € | cuota por minuto y por día (`429` si te pasas) |
| GitHub | Free | 0 € | Actions: 2000 min/mes en repos privados, gratis en públicos |

Qué te haría pagar:

- **Fotos acumuladas** → con `npm run cleanup` (7 días) no llegas nunca a 1 GB.
- **Mucho tráfico** (>100 GB/mes) → Vercel Pro (20 $/mes) o mover a Cloudflare.
- **Uso comercial** → los términos de Vercel Hobby piden plan Pro si facturas.
- **Cuota de Gemini** → activar facturación en AI Studio (2.0 Flash cuesta
  céntimos por miles de peticiones).

---

## 7. Limpieza automática de fotos (gratis, fuera de Vercel)

El bucket es público (README §5), así que las fotos deben caducar. `npm run cleanup`
necesita la `service_role`, que **no** queremos en Vercel: el sitio natural es
GitHub Actions (cron diario).

**Ya viene incluido** en el repo: `.github/workflows/cleanup.yml` (es este mismo):

```yaml
name: cleanup-quecocino-app
on:
  schedule:
    - cron: '0 4 * * *'   # 04:00 UTC todos los días
  workflow_dispatch: {}    # también a mano desde la pestaña Actions
jobs:
  cleanup:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '22'
          cache: npm
      - run: npm ci
      - run: npm run cleanup
        env:
          NEXT_PUBLIC_SUPABASE_URL: ${{ secrets.NEVERA_SUPABASE_URL }}
          SUPABASE_SERVICE_ROLE_KEY: ${{ secrets.NEVERA_SERVICE_ROLE_KEY }}
          NEVERA_MAX_AGE_DAYS: '7'
```

1. En GitHub: *Settings → Secrets and variables → Actions → New repository secret*
   → crea `NEVERA_SUPABASE_URL` y `NEVERA_SERVICE_ROLE_KEY`.
2. Lánzalo una vez a mano (*Actions → cleanup-quecocino-app → Run workflow*) y comprueba
   que dice «Objetos en el bucket: N | a borrar: 0».

✅ **Comprobación:** el run termina en verde y el bucket sigue cuadrando.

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
| La app carga pero al subir dice que falta configuración de Supabase | `NEXT_PUBLIC_*` vacías **en el build** | Añádelas y haz *Redeploy* (no basta guardar) |
| `new row violates row-level security policy` solo en producción | El bucket de producción no tiene la policy de INSERT | Ejecuta `supabase/storage-policies.sql` en ese proyecto |
| La cámara no se abre en el móvil | Estás entrando por `http://` o por la IP de la LAN | Usa la URL `https://…vercel.app` |
| `504 Gateway Timeout` al analizar | La región de funciones está lejos o Gemini tarda | Cambia *Function Region* a `fra1`/`cdg1`; el tiempo de la función ya está subido a 60 s en `app/layout.tsx` (`maxDuration`) |
| Se queda en «Analizando ingredientes…» y no termina nunca | La función moría por el `maxDuration` por defecto (10 s) antes de que Gemini respondiera | Ya corregido en el código: 60 s en `app/layout.tsx`, presupuesto de 45 s en `app/actions.ts` y 20 s por intento en `lib/gemini.ts`. Si aún así pasa, mira *Logs* y revisa la *Function Region* |
| Log `503 UNAVAILABLE ... high demand` seguido de `Reintentando con gemini-3.5-flash-lite` | El modelo gratuito está saturado un momento (normal en Free tier) | Nada que hacer: es el respaldo automático. Si el respaldo también falla, la UI muestra «Gemini está saturado» y basta reintentar |
| `429` de Gemini | Cuota gratuita por minuto agotada | Espera un minuto o activa facturación |
| Las fotos se acumulan y crece el uso de Storage | El cron de limpieza no está corriendo | Revisa la pestaña *Actions* y los secrets (§7) |
| `npm ci` falla en Actions | `package-lock.json` no coincide con `package.json` | Ejecuta `npm install` en local y haz commit del lock |
| Cambio una `NEXT_PUBLIC_*` y no surte efecto | Se inlinean en build | *Deployments → ⋯ → Redeploy* |

---

## Anexo A — De dónde saco cada dato

### A.1 Supabase: los tres valores

Entra en [supabase.com/dashboard](https://supabase.com/dashboard) y abre tu proyecto.

| Dato | Ruta exacta | Va en |
| --- | --- | --- |
| **Project URL** | ⚙ *Project Settings* → **Data API** → «Project URL» | `NEXT_PUBLIC_SUPABASE_URL` |
| **anon public key** | ⚙ *Project Settings* → **API Keys** → pestaña *Legacy API keys* → fila `anon` `public` | `NEXT_PUBLIC_SUPABASE_ANON_KEY` |
| **service_role key** | misma página → fila `service_role` `secret` → *Reveal* | solo `npm run cleanup` (**nunca** en Vercel) |

Detalles que evitan errores de copia:

- La URL siempre tiene la forma `https://<project-ref>.supabase.co`, **sin barra final**
  y sin `/rest/v1`. El `<project-ref>` son los ~20 caracteres del subdominio.
- La `anon` es un JWT de ~200 caracteres que empieza por `eyJ`. Cópiala **entera**,
  sin comillas ni espacios. Es **pública** por diseño: acaba en el JavaScript del
  navegador y la seguridad real la dan las policies del bucket.
- Si tu panel solo muestra las claves nuevas (`sb_publishable_…` / `sb_secret_…`),
  busca la pestaña *Legacy API keys*: este proyecto está probado con la **anon
  legacy** (`eyJ…`), que es la que espera `@supabase/supabase-js` 2.x.
- La `service_role` se salta todas las policies. No la pegues en Vercel, no la
  compartas y no la uses en el navegador.

### A.2 Supabase: bucket y policy (si aún no están)

1. *Storage* → **New bucket** → **Name:** `nevera-images` → **Public bucket:** ✅ →
   *File size limit:* 8 MB → *Save*.
2. *SQL Editor* → **New query** → pega el contenido de
   [`supabase/storage-policies.sql`](./supabase/storage-policies.sql) → **Run**.
3. Comprobación: *Storage → nevera-images → Policies* debe mostrar **una** policy
   `INSERT` para el rol `anon` (y ninguna de `SELECT`: es a propósito, README §5).

### A.3 Gemini: la API key

1. Abre [aistudio.google.com/apikey](https://aistudio.google.com/apikey) con la
   cuenta de Google que vayas a usar (no la cambies después: las claves son por
   cuenta/proyecto).
2. **Create API key** → *Create API key in new project* (o elige un proyecto
   existente) → copia la cadena `AIza…` (~39 caracteres).
3. No hay que habilitar nada más: esa clave sirve para la Gemini API y la app usa
   el modelo `gemini-4-hydrogen` (por defecto en `lib/gemini.ts`).

   > **Modelo: qué poner y qué no.** La app usa `gemini-4-hydrogen` por defecto y
   > **está incluido en la capa gratuita**: la tabla de precios de Google marca
   > *Free Tier: Free of charge* en entrada y salida, así que mientras el
   > proyecto siga en *Free tier* no hay factura. Los 1,50 / 7,50 USD por millón
   > solo se aplican si algún día pasas a un tier de pago.
   >
   > `gemini-2.0-flash` está **apagado** por Google (la API responde 404) y
   > `gemini-3.8-flash` está en la lista de modelos a migrar: su relevo oficial
   > es `gemini-4-hydrogen`. `gemini-4-neon` y `gemini-4-carbon` **no tienen capa
   > gratuita** (solo pago), así que no los uses para este MVP.
   >
   > Si quieres el modelo más rápido y el más barato de todos define
   > `GEMINI_MODEL=gemini-3.5-flash-lite` (también gratuito; 0,30 / 2,50 USD por
   > millón si algún día pasas a pago). Para cambiarlo **no hace falta desplegar
   > código**: basta editar la variable en Vercel y hacer *Redeploy*.
   >
   > Además, sin configurar nada, la app reintenta una sola vez con
   > `gemini-3.5-flash-lite` si el modelo principal devuelve `429` (cuota
   > gratuita agotada), `404` (modelo retirado) o `503` (saturado). La cuota
   > gratuita se cuenta **por modelo**, así que el reintento suele salvar la
   > petición; en los logs de Vercel verás
   > `[gemini] gemini-4-hydrogen fallo (...). Reintentando con gemini-3.5-flash-lite...`.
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
- El cron de limpieza (`.github/workflows/cleanup.yml`) necesita los dos secrets de
  GitHub (§7); sin ellos el run sale en rojo (no afecta a la web).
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
