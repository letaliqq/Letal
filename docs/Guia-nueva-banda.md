# Guía: crear la web de otra banda a partir de este proyecto

Esta guía explica cómo duplicar la web de LETAL (sitio público + panel de administración) para otra banda, sin heredar nada de Letal: ni su contenido, ni sus fotos, ni sus cuentas.

Tiempo estimado: **2 a 3 horas** la primera vez, y **1 hora** cuando ya lo hayas hecho una vez.

---

## 1. Cómo funciona (resumen)

```
Dueño de la banda ──> admin.<dominio>    Panel (Worker de Cloudflare, login con Google)
                        ├─ textos y datos    ──> D1  (base de datos)
                        ├─ fotos y videos    ──> R2  (media.<dominio>)
                        └─ "Publicar cambios" ──> GitHub Actions reconstruye la web

Público ──> <dominio>                    Sitio estático en GitHub Pages
```

- El **sitio público** es estático (Astro). Es rápido y no cuesta nada alojarlo.
- El **panel** es un Worker de Cloudflare. Guarda el contenido en D1 y los archivos en R2.
- Al pulsar **Publicar cambios**, GitHub descarga el contenido del panel, recompila el sitio y lo publica. También se reconstruye solo cada día (para reordenar los eventos que ya pasaron).

**Regla de oro: cada banda tiene su propio repositorio y su propio conjunto de recursos en Cloudflare.** Así una banda nunca puede ver ni romper lo de otra.

---

## 2. Qué necesitas por cada banda

| Cosa | Detalle |
|---|---|
| Dominio | Por ejemplo `labanda.com` (unos USD 10–15 al año). Puede estar en cualquier registrador. |
| Cuenta de GitHub | Idealmente de la banda (o una organización). El repositorio debe ser **público** para usar GitHub Pages gratis. |
| Cuenta de Cloudflare | Plan gratuito. Idealmente a nombre de la banda. |
| Correos de Google de los dueños | Los que podrán entrar al panel. |
| Logo en PNG con fondo transparente | Unos 1200 px de ancho. |
| Un video corto de fondo (opcional) | MP4, 1080p, **menos de 25 MB**. |
| En tu PC | Node.js 22 y Git. |

**Costos:** el dominio, y nada más mientras la banda use el plan gratuito de Cloudflare (Workers, D1, R2, Access) y GitHub Pages. Para una banda sobra: el gratis de R2 son 10 GB, el de Workers 100 mil solicitudes al día y el de D1 5 millones de lecturas al día. Cloudflare a veces pide registrar una tarjeta para activar R2, aunque no cobra mientras estés dentro del límite gratuito.

> Antes de empezar, define estos nombres y úsalos siempre igual:
>
> | Variable | Ejemplo | Dónde se usa |
> |---|---|---|
> | `<banda>` | `Los Ejemplos` | Textos visibles |
> | `<slug>` | `losejemplos` | Nombres técnicos (sin espacios ni tildes) |
> | `<dominio>` | `losejemplos.com` | Sitio y subdominios |

---

## 3. Crear el proyecto nuevo (sin heredar nada de Letal)

### 3.1 Copiar el código **sin el historial**

Así no arrastras fotos, videos ni versiones antiguas de Letal.

```powershell
cd C:\Users\TU-USUARIO\Desktop
git clone --depth 1 https://github.com/letaliqq/Letal.git <slug>
cd <slug>
Remove-Item -Recurse -Force .git
git init -b master
```

En GitHub (cuenta de la banda) crea un repositorio **vacío y público** llamado `<slug>` (sin README ni .gitignore). Luego, desde la carpeta:

```powershell
git remote add origin https://github.com/<usuario-o-org>/<slug>.git
```

(No hagas `git push` todavía: primero hay que limpiar lo de Letal.)

### 3.2 Quitar todo lo propio de Letal

Estos archivos son arte y contenido de Letal. **No deben ir a otra banda.**

```powershell
Remove-Item -Recurse -Force public\images, public\videos, public\cursors, videos_web -ErrorAction SilentlyContinue
Remove-Item -Force src\assets\Letal_*.png, public\og-image.jpg, public\favicon.png, public\favicon.svg, public\apple-touch-icon.png -ErrorAction SilentlyContinue
Remove-Item -Force worker\.dev.vars, worker\seed.sql -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force worker\.wrangler, worker\node_modules, node_modules, dist, .astro -ErrorAction SilentlyContinue
```

Después crea las carpetas vacías que el sitio espera: `public\images` y `public\videos`.

---

## 4. Personalizar el código para la nueva banda

Usa esta lista de comprobación. Para encontrar lo que se te olvide, busca "letal" en todo el proyecto:

```powershell
git grep -n -i "letal"
git grep -n -i "iquique"
```

Cuando esos dos comandos no devuelvan nada del código, no queda nada de Letal.

### 4.1 Textos y datos de la banda

| Archivo | Qué cambiar |
|---|---|
| `astro.config.mjs` | `site: 'https://<dominio>'` |
| `public/CNAME` | Una sola línea: `<dominio>` |
| `public/robots.txt` | La línea `Sitemap: https://<dominio>/sitemap.xml` |
| `public/sitemap.xml` | `<loc>https://<dominio>/</loc>` |
| `package.json` | `"name": "<slug>"` |
| `src/pages/index.astro` | `title` y `description` del `<RootLayout>`. Pie de página: "© … <BANDA>" y el `alt` del logo. |
| `src/layouts/RootLayout.astro` | `imageAlt`, el bloque `jsonLd` (nombre, género, año de fundación, ciudad) y `og:site_name`. Son los datos que ve Google. |
| `src/components/secciones/galeria.astro` | El texto "Foto de LETAL" (aparece dos veces) |
| `worker/admin/index.html` | `<title>Panel de <BANDA></title>` |
| `worker/admin/app.js` | La primera línea (comentario), el texto `LETAL · PANEL` y los ejemplos con "LETAL" |
| `worker/src/index.ts` | Comentarios y `User-Agent: "letal-admin-worker"` |

### 4.2 Logo, iconos e imagen para compartir

1. **Logo:** guarda el PNG transparente como `src/assets/logo.png`. Si quieres el mismo efecto de metal gastado, guarda una segunda versión como `src/assets/logo-hero.png`; si no, usa el mismo archivo.
2. En `src/pages/index.astro` cambia `import LogoLetal from "../assets/Letal_Vector.png"` por `../assets/logo.png`.
3. En `src/components/hero.astro` cambia `import LogoLetal from "../assets/Letal_Grunge.png"` por `../assets/logo-hero.png`.
4. **Proporción del logo (importante):** en `hero.astro`, la línea `width: min(78vw, calc(50svh * 1.289), 760px)` usa `1.289`, que es ancho ÷ alto del logo de Letal. Cámbialo por el de tu logo (por ejemplo, un logo de 1500×600 px → `2.5`). Si no lo haces, el logo puede verse enorme o diminuto.
5. **Favicon:** `public/favicon.png` (64×64), `public/favicon.svg` y `public/apple-touch-icon.png` (180×180) con el logo o símbolo de la banda.
6. **Imagen para compartir:** `public/og-image.jpg`, de **1200×630 px**, fondo oscuro con el logo centrado y menos de 150 KB. Es la que aparece al pegar el link en WhatsApp, Facebook o Instagram.

### 4.3 Cursor personalizado (opcional)

Los cursores de `public/cursors/` son arte de Letal: **no los reutilices**. Tienes dos opciones:

- **Quitarlos:** en `src/styles/global.css`, cambia las dos variables de `:root` por `--cursor-default: auto;` y `--cursor-hover: pointer;`, y elimina `<CursorEdge />` (y su `import`) en `src/layouts/RootLayout.astro`.
- **Poner los de la banda:** crea cuatro PNG (`cursor-default.png`, `cursor-default@2x.png`, `cursor-hover.png`, `cursor-hover@2x.png`) con el mismo nombre y tamaño aproximado (59×76 px y 98×126 px, punto activo en 2,2).

### 4.4 Colores y tipografías

- **Tipografías:** `src/styles/global.css` usa *New Rocker* (títulos) y *Space Mono* (textos). Los archivos están en `public/fonts/`. Para cambiarlas, descarga los `.woff2` de la nueva fuente, ponlos en `public/fonts/` y cambia los `@font-face`.
- **Color de acento:** el rojo `#b3121d` aparece en `src/components/secciones/biografia.astro` (los puntos de la línea de tiempo). Búscalo con `git grep -n "b3121d\|179, 18, 29"`.
- **Logo más o menos transparente u oscuro:** en `hero.astro`, las variables `--logo-opacity` y `--logo-brightness`.

---

## 5. Contenido inicial

El sitio lee su contenido de `src/content/site.json`. Ese archivo de Letal tiene datos reales de Letal, así que **reemplázalo** por uno mínimo con textos de ejemplo. Debe tener, como mínimo, `hero.title` y las secciones (si falta, el despliegue se cancela a propósito, para no publicar un sitio vacío).

Estructura de referencia:

```json
{
  "hero": {
    "title": "Frase corta bajo el logo",
    "videoSrc": "",
    "backgroundImage": ""
  },
  "sections": [
    { "title": "GALERÍA",          "section_type": "galeria",     "order": 1, "visible": true, "images": [] },
    { "title": "DISCOGRAFÍA",      "section_type": "discografia", "order": 2, "visible": true, "discos": [] },
    { "title": "PRÓXIMOS EVENTOS", "section_type": "eventos",     "order": 3, "visible": true, "eventos": [] },
    { "title": "BIOGRAFÍA",        "section_type": "biografia",   "order": 4, "visible": true, "body": "Escribe aquí la historia de la banda." },
    { "title": "REDES Y CORREO",   "section_type": "contacto",    "order": 5, "visible": true, "contacto": [], "contacto_directo": [] }
  ]
}
```

Después, genera el archivo que carga ese contenido en la base de datos. Crea `worker/scripts/make-seed.mjs` (si no existe) con este código:

```js
// Genera worker/seed.sql a partir de src/content/site.json (el contenido inicial de la web).
// Uso (desde la carpeta worker):  node scripts/make-seed.mjs
import { readFileSync, writeFileSync } from "node:fs";

const data = JSON.parse(readFileSync("../src/content/site.json", "utf8"));
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const rows = [["hero", data.hero ?? {}], ...data.sections.map((s) => [`section:${s.section_type}`, s])];

writeFileSync(
  "seed.sql",
  "-- Contenido inicial generado desde src/content/site.json\n" +
    rows
      .map(([k, v]) => `INSERT OR REPLACE INTO content (key, value, updated_at) VALUES (${q(k)}, ${q(JSON.stringify(v))}, datetime('now'));`)
      .join("\n") +
    "\n",
  "utf8"
);
console.log(`seed.sql listo: ${rows.length} bloques.`);
```

Y ejecútalo:

```powershell
cd worker
node scripts/make-seed.mjs
cd ..
```

---

## 6. Dominio y DNS (Cloudflare)

1. En [cloudflare.com](https://cloudflare.com) crea la cuenta de la banda y agrega el dominio (plan **Free**).
2. Cloudflare muestra los registros DNS que encontró. Compáralos con los del registrador y verifica que estén todos (sobre todo los de correo, `MX` y `TXT`, si la banda tiene correo con el dominio).
3. En el registrador, cambia los **nameservers** por los que indica Cloudflare. Espera a que Cloudflare marque el dominio como **Activo**.
4. Agrega los registros para GitHub Pages:
   - 4 registros `A` para `@` (raíz): `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
   - 1 registro `CNAME` para `www` apuntando a `<usuario-o-org>.github.io`
   - **Todos en "Solo DNS" (nube gris), no "Proxied".** Con la nube naranja GitHub Pages no puede emitir el certificado HTTPS.
5. **No borres** los registros `MX` ni `TXT` existentes.

---

## 7. Cloudflare: base de datos, archivos y panel

Todo desde la carpeta `worker`. Reemplaza `<slug>` por el nombre técnico de la banda.

### 7.1 Renombrar los recursos

Cambia `letal-db` por `<slug>-db` en estos tres lugares (si no, los comandos apuntarían a la base de Letal):

- `worker/wrangler.jsonc` → `database_name`
- `worker/package.json` → en los scripts `db:*` (aparece varias veces)
- `worker/scripts/pull-prod.mjs` → en el `npx wrangler d1 execute ...` y en la URL por defecto (`https://admin.<dominio>/api/public/content`)

Y en `worker/wrangler.jsonc`:

- `"name": "<slug>-admin"`
- `"bucket_name": "<slug>-media"`
- `routes` → `"pattern": "admin.<dominio>"`

### 7.2 Crear los recursos

```powershell
cd worker
npm install
npx wrangler login                              # inicia sesión con la cuenta de Cloudflare DE LA BANDA
npx wrangler d1 create <slug>-db                # copia el database_id que muestra en wrangler.jsonc
npx wrangler r2 bucket create <slug>-media
npm run db:schema:remote
npm run db:seed:remote                          # carga el contenido inicial
```

Verifica con `npx wrangler whoami` que estás en la cuenta correcta antes de crear nada.

### 7.3 Dominio de los archivos

En el panel de Cloudflare: **R2 → `<slug>-media` → Settings → Custom Domains → Add** → `media.<dominio>`.

No actives la dirección `r2.dev` en producción.

### 7.4 Variables del Worker

En `worker/wrangler.jsonc`, sección `vars`:

| Variable | Valor |
|---|---|
| `OWNER_EMAILS` | Correos de Google de los dueños, separados por coma |
| `MEDIA_BASE_URL` | `https://media.<dominio>` |
| `SITE_URL` | `https://<dominio>` |
| `GITHUB_REPO` | `<usuario-o-org>/<slug>` |
| `GITHUB_WORKFLOW` | `deploy.yml` |
| `GITHUB_REF` | `master` |
| `ACCESS_TEAM_DOMAIN` y `ACCESS_AUD` | Se completan en el paso 8 |

Primera publicación del Worker (todavía sin Access):

```powershell
npm run deploy
```

> Entre este paso y el siguiente, el panel quedaría accesible sin login. Por eso haz el paso 8 **enseguida**, y no cargues datos reales antes de terminarlo.

---

## 8. Login con Cloudflare Access (Zero Trust)

1. En Cloudflare: **Zero Trust → Access → Applications → Add an application → Self-hosted**.
2. **Dominio:** `admin.<dominio>`. **Método de login:** Google (o código por correo).
3. **Política Allow:** solo los correos de los dueños (y el tuyo, si vas a ayudar).
4. Crea una segunda aplicación (o regla **Bypass**) solo para la ruta `admin.<dominio>/api/public/content`. El build de GitHub necesita leer el contenido sin iniciar sesión, y ese contenido es público de todos modos.
5. Copia el **Application Audience (AUD) tag** y el **team domain** (`algo.cloudflareaccess.com`) y pégalos en `ACCESS_AUD` y `ACCESS_TEAM_DOMAIN` de `wrangler.jsonc`.
6. Vuelve a publicar:
   ```powershell
   npm run deploy
   ```

**Comprueba la seguridad** (esto es obligatorio):

- Abre `https://admin.<dominio>` en una ventana de incógnito: debe pedirte iniciar sesión.
- `curl.exe -i https://admin.<dominio>/api/admin/content` **no** debe devolver datos.
- `https://admin.<dominio>/api/public/content` sí debe devolver el contenido (JSON).
- `Select-String -Path wrangler.jsonc -Pattern "DEV_BYPASS"` no debe encontrar nada.

---

## 9. GitHub: publicar el sitio y conectar "Publicar cambios"

### 9.1 Token para el botón "Publicar cambios"

1. En GitHub, con la cuenta **dueña del repositorio**: Settings → Developer settings → **Fine-grained personal access tokens → Generate new token**.
2. **Repositorio:** solo `<slug>`. **Permiso:** *Actions → Read and write*. Ningún otro.
3. Guárdalo en el Worker (nunca lo pegues en un chat ni en un archivo):
   ```powershell
   cd worker
   npx wrangler secret put GITHUB_TOKEN
   ```

### 9.2 Variable del repositorio

En el repositorio: **Settings → Secrets and variables → Actions → Variables → New repository variable**:

- Nombre: `CONTENT_URL`
- Valor: `https://admin.<dominio>/api/public/content`

### 9.3 Activar GitHub Pages

**Settings → Pages → Source: GitHub Actions.** En **Custom domain** escribe `<dominio>` y activa **Enforce HTTPS** cuando esté disponible (puede tardar unos minutos tras configurar el DNS).

### 9.4 Primera subida

Antes del `git add`, revisa que no se vaya nada que no corresponde:

```powershell
cd ..
git status --short
```

No debe aparecer `.dev.vars`, `node_modules`, ni nada con claves. Si todo está bien:

```powershell
npm install
npm run build        # debe terminar en "Complete!"
git add -A
git commit -m "Sitio inicial"
git push -u origin master
```

En la pestaña **Actions** del repositorio, el despliegue debe quedar en verde. Si falla, la web anterior (si la había) no se reemplaza.

> El workflow `.github/workflows/deploy.yml` no necesita cambios: usa la variable `CONTENT_URL`. Si la rama principal no se llama `master`, cámbiala allí y en `GITHUB_REF`.

---

## 10. Cargar el contenido real (lo hace la banda)

Entra a `https://admin.<dominio>` y completa, en este orden:

1. **Portada:** frase bajo el logo y video de fondo (MP4 de menos de 25 MB).
2. **Redes y correo:** Instagram, Facebook, YouTube, Spotify, correo de contacto.
3. **Biografía:** texto, hitos de la línea de tiempo, frase destacada y foto.
4. **Discografía:** discos con portada y enlaces. Los tiempos de las canciones se pegan en el reproductor.
5. **Eventos:** próximos shows con su flyer.
6. **Galería:** fotos por álbum (un álbum por evento).
7. **Orden de secciones** y **fondo** de cada sección (imagen o video: se detecta solo).
8. Pulsar **Publicar cambios**. La web se actualiza en 1 o 2 minutos.

Recomendaciones para la banda:

- Los videos largos van a **YouTube**: se pega el enlace, no se sube el archivo.
- Las fotos se comprimen solas al subirlas. Los videos de fondo **no**: deben venir ya comprimidos (1080p, menos de 25 MB).
- El botón de publicar se bloquea 60 segundos después de cada uso.

---

## 11. Salida a Google

1. Entra a [Search Console](https://search.google.com/search-console) con la **cuenta de la banda** (no la personal).
2. **Agregar propiedad → Dominio** → `<dominio>`.
3. Copia el registro `TXT` que muestra y agrégalo en Cloudflare DNS (Tipo `TXT`, Nombre `@`). No borres los `TXT` que ya existan.
4. Pulsa **Verificar**.
5. En **Sitemaps**, escribe la dirección **completa**: `https://<dominio>/sitemap.xml`.
6. En la barra de arriba pega `https://<dominio>/` y pulsa **Solicitar indexación**.
7. Pega el link en el [depurador de Facebook](https://developers.facebook.com/tools/debug/) y pulsa *Scrape Again* para que tome la imagen para compartir.

Para aparecer mejor en las búsquedas: pon el link de la web en las biografías de Instagram, Facebook, YouTube y Spotify, y registra la banda en directorios de metal/música (Metal Archives, Bandcamp, Last.fm, MusicBrainz).

---

## 12. Desarrollo local (para ti, no para la banda)

```powershell
cd worker
copy .dev.vars.example .dev.vars        # activa el acceso de desarrollo (solo en tu PC)
npm run setup:local                     # crea la base local y copia el contenido real
npm run dev                             # panel en http://localhost:8787
```

En otra terminal, desde la raíz: `npm run dev` (sitio en `http://localhost:4321`).

**Nunca** subas `.dev.vars` a GitHub ni pongas `DEV_BYPASS` en `wrangler.jsonc`.

---

## 13. Checklist final (para marcar por banda)

- [ ] `git grep -n -i "letal"` no encuentra nada en el código.
- [ ] No queda ningún archivo de Letal: logo, cursores, fotos, videos, `og-image.jpg`, favicon.
- [ ] `worker/wrangler.jsonc`: nombre, base de datos, bucket, dominio y variables son de la banda nueva.
- [ ] `npx wrangler whoami` mostró la cuenta correcta al crear los recursos.
- [ ] Access protege `admin.<dominio>`; solo `/api/public/content` es público.
- [ ] `GITHUB_TOKEN` es de la banda, solo para su repositorio, con *Actions: Read and write*.
- [ ] Variable `CONTENT_URL` creada en el repositorio.
- [ ] GitHub Pages con dominio propio y HTTPS activo.
- [ ] Los registros DNS de GitHub Pages están en "Solo DNS" (nube gris).
- [ ] El despliegue en Actions está en verde.
- [ ] El dueño entró al panel, cambió algo y pulsó **Publicar cambios** con éxito.
- [ ] Search Console verificado y sitemap enviado.

---

## 14. Entrega y traspaso

- Idealmente, la cuenta de Cloudflare y el repositorio son **de la banda** desde el principio. Si los creaste tú, agrega a un dueño de la banda como administrador y compártele las instrucciones.
- Entrégale a la banda **solo** la dirección del panel (`https://admin.<dominio>`) y qué correo debe usar para entrar. No necesita nada más.
- Anota en un lugar seguro (por ejemplo, un gestor de contraseñas): cuenta de Cloudflare, cuenta de GitHub, registrador del dominio y correos autorizados en `OWNER_EMAILS`.
- Para sumar o quitar a alguien del panel: edita `OWNER_EMAILS` en `wrangler.jsonc`, actualiza la política de Access y ejecuta `npm run deploy` en `worker`.

---

## 15. Problemas frecuentes

| Síntoma | Causa probable | Solución |
|---|---|---|
| El despliegue de GitHub falla con "contenido vacío o incompleto" | El panel aún no tiene portada ni secciones, o `CONTENT_URL` está mal | Revisa `https://admin.<dominio>/api/public/content` en el navegador; debe mostrar JSON con `hero` y `sections` |
| "Publicar cambios" da error | Token ausente, vencido o sin permiso | Crea otro token (*Actions: Read and write*) y repite `npx wrangler secret put GITHUB_TOKEN` |
| El HTTPS del dominio no se activa | Los registros de GitHub Pages están con nube naranja | Ponlos en "Solo DNS" (gris) y espera unos minutos |
| El panel pide iniciar sesión y no deja entrar | El correo no está en `OWNER_EMAILS` o en la política de Access | Agrégalo en ambos y vuelve a hacer `npm run deploy` |
| Las fotos del panel no se ven en el sitio | `MEDIA_BASE_URL` o el dominio `media.<dominio>` mal configurado | Comprueba el dominio personalizado del bucket R2 |
| El logo se ve enorme o diminuto | No se actualizó la proporción (`1.289`) en `hero.astro` | Ver 4.2, punto 4 |
| El sitio se ve lento en el teléfono | Videos de fondo sin comprimir | 1080p, menos de 25 MB; los de sección solo se cargan al acercarse |
| Un comando de `wrangler` falla con "database not found" | Quedó `letal-db` en algún script | Revisar el paso 7.1 |
| La vista previa al compartir muestra la imagen vieja | Facebook y WhatsApp guardan la vista en memoria | Usar el depurador de Facebook (*Scrape Again*) |

---

## 16. Dónde mirar el uso del plan gratuito

- **R2:** Dashboard → R2 → Overview / Metrics.
- **D1:** Dashboard → D1 → tu base → Metrics.
- **Workers:** Dashboard → Workers & Pages → tu Worker → Metrics.
- **Facturación:** Dashboard → Billing → Billable usage. Conviene activar alertas en *Notifications*.

---

## Anexo: mapa de archivos importantes

| Ruta | Para qué sirve |
|---|---|
| `src/pages/index.astro` | Página principal, título y descripción, orden de secciones |
| `src/layouts/RootLayout.astro` | `<head>`: SEO, vista previa al compartir, datos para Google |
| `src/components/hero.astro` | Portada (video, logo, frase) |
| `src/components/secciones/*.astro` | Galería, discografía, eventos y biografía |
| `src/components/Motion.astro` | Efectos de movimiento (se desactivan con "reducir movimiento") |
| `src/components/VideoGuard.astro` | Pausa los videos fuera de pantalla (ahorra batería y datos) |
| `src/components/CursorEdge.astro` | Cursor personalizado en los bordes de la ventana |
| `src/styles/global.css` | Tipografías y cursores |
| `src/content/site.json` | Copia del contenido (la que usa el sitio si no hay `CONTENT_URL`) |
| `scripts/fetch-content.mjs` | Descarga el contenido del panel antes de compilar |
| `.github/workflows/deploy.yml` | Compila y publica; se dispara con push, con el botón y cada día |
| `worker/src/index.ts` | API del panel (contenido, subidas, publicar) |
| `worker/admin/app.js` y `styles.css` | La pantalla del panel |
| `worker/schema.sql` / `seed.sql` | Tablas de la base y contenido inicial |
| `worker/wrangler.jsonc` | Configuración del Worker, base, bucket y variables |
