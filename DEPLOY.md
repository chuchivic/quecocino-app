# Desplegar Nevera gratis (Vercel + Supabase + Gemini)

Guía corta, en orden, con una comprobación al final de cada bloque. Tiempo total
la primera vez: **20-30 minutos**, y el coste es **0 €** (planes gratuitos).

> **Regla de oro:** despliega solo lo que ya funciona en local. Si `npm run dev`
> con tu foto no devuelve recetas, ningún hosting lo va a arreglar.

---

## 0. Antes de empezar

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
cd nevera
git init
git add .
git commit -m "Nevera MVP"
git branch -M main
git remote add origin https://github.com/TU_USUARIO/nevera.git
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
3. **Root Directory:** si en el repo la app está dentro de una carpeta (`nevera/`),
   pulsa *Edit* y selecciónala. Si subiste el contenido de `nevera/` a la raíz del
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

---

## 4. Deploy y región

1. Pulsa **Deploy**. Tarda 1-2 minutos y te da una URL
   `https://nevera-xxx.vercel.app` con **HTTPS automático** (imprescindible: sin
   HTTPS el navegador no deja usar la cámara ni instalar la PWA).
2. *Settings → Functions → **Function Region***: cambia la región por defecto
   (`Washington, D.C. — iad1`) por **`Frankfurt (fra1)`** o **`Paris (cdg1)`**, la
   misma que elegiste para el proyecto de Supabase. Si no, cada análisis hace dos
   viajes transatlánticos (descarga de la foto + 2 llamadas a Gemini).
3. Opcional: *Settings → Domains* para usar un dominio propio (de pago, ~10 €/año).
   Con el subdominio `*.vercel.app` la app funciona igual.

✅ **Comprobación:** la URL de producción responde y no muestra el error de
configuración de Supabase.

---

## 5. Verificación post-deploy (5 min)

- [ ] `https://TU-APP.vercel.app/` carga con el título «Nevera»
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
name: cleanup-nevera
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
2. Lánzalo una vez a mano (*Actions → cleanup-nevera → Run workflow*) y comprueba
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
| `504 Gateway Timeout` al analizar | La región de funciones está lejos o Gemini tarda | Cambia *Function Region* a `fra1`/`cdg1`; si persiste, sube el tiempo en *Settings → Functions* |
| `429` de Gemini | Cuota gratuita por minuto agotada | Espera un minuto o activa facturación |
| Las fotos se acumulan y crece el uso de Storage | El cron de limpieza no está corriendo | Revisa la pestaña *Actions* y los secrets (§7) |
| `npm ci` falla en Actions | `package-lock.json` no coincide con `package.json` | Ejecuta `npm install` en local y haz commit del lock |
| Cambio una `NEXT_PUBLIC_*` y no surte efecto | Se inlinean en build | *Deployments → ⋯ → Redeploy* |
