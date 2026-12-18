# Panel de administración de LETAL — puesta en marcha

Cómo funciona:

```
Dueño ──> admin.letaliqq.com (Worker de Cloudflare, protegido con login de Google)
            ├─ guarda textos y datos  ──> D1 (base de datos)
            ├─ guarda fotos y videos  ──> R2 (media.letaliqq.com)
            └─ "Publicar cambios"     ──> GitHub Actions reconstruye la web
                                          (descarga el contenido de D1 y la publica en GitHub Pages)
```

La web pública sigue en GitHub Pages. El panel vive aparte, en `worker/`.

## 0. Lo que ya está hecho en el código

- La web lee `src/content/site.json` (ya incluye todo el contenido actual).
- `worker/` contiene la API, las subidas a R2 y el panel `/admin` en español.
- `.github/workflows/deploy.yml` descarga el contenido antes de compilar y se reconstruye cada día.

## 1. Cuenta de Cloudflare y dominio

1. Crea una cuenta en cloudflare.com y agrega el sitio `letaliqq.com` (plan gratuito).
2. Cloudflare muestra los registros DNS que encontró. **Compáralos con los de Namecheap** (Advanced DNS) y verifica que estén todos, sobre todo los que apuntan a GitHub Pages (4 registros `A` y el `CNAME` de `www`). Los registros que apuntan a GitHub Pages deben quedar en **"Solo DNS" (nube gris)**.
3. En Namecheap, cambia los nameservers del dominio a los que te indica Cloudflare ("Custom DNS").
4. Espera a que Cloudflare marque el dominio como activo y comprueba que `https://letaliqq.com` siga abriendo.

## 2. Base de datos y archivos

Desde la carpeta `worker/`:

```bash
npm install
npx wrangler login
npx wrangler d1 create letal-db          # copia el database_id en wrangler.jsonc
npx wrangler r2 bucket create letal-media
npm run db:schema:remote
npm run db:seed:remote                   # carga el contenido actual de la web
```

Para servir los archivos: en el panel de Cloudflare, **R2 → letal-media → Settings → Custom Domains → Add**, con `media.letaliqq.com`.
(No uses la dirección `r2.dev` en producción: Cloudflare la limita y es solo para pruebas.)

## 3. Publicar el Worker

1. Edita `worker/wrangler.jsonc`:
   - `database_id`: el que dio el paso anterior.
   - `OWNER_EMAILS`: correo(s) de Google que podrán administrar.
   - Quita los `//` del bloque `routes` para usar `admin.letaliqq.com`.
2. `npm run deploy`

## 4. Login con Cloudflare Access (Zero Trust)

1. En Cloudflare: **Zero Trust → Access → Applications → Add → Self-hosted**.
2. Dominio: `admin.letaliqq.com`. Método de login: Google (o código por correo).
3. Política **Allow**: solo los correos del dueño (y el tuyo).
4. Crea una segunda aplicación o regla **Bypass** para la ruta `admin.letaliqq.com/api/public/*` (el build de GitHub necesita leer el contenido sin iniciar sesión; ese contenido es público).
5. Copia el **Application Audience (AUD) tag** y tu **team domain** (`algo.cloudflareaccess.com`) a `ACCESS_AUD` y `ACCESS_TEAM_DOMAIN` en `wrangler.jsonc` y vuelve a ejecutar `npm run deploy`.

## 5. Conexión con GitHub (botón "Publicar cambios")

1. En GitHub: Settings → Developer settings → **Fine-grained personal access tokens**.
   Repositorio: solo `letaliqq/Letal`. Permiso: **Actions → Read and write**. Sin otros permisos.
2. Guárdalo en el Worker (no lo pegues en ningún chat ni archivo):
   ```bash
   npx wrangler secret put GITHUB_TOKEN
   ```
3. En el repositorio: **Settings → Secrets and variables → Actions → Variables → New repository variable**
   - Nombre: `CONTENT_URL`
   - Valor: `https://admin.letaliqq.com/api/public/content`
4. Confirma que la rama del workflow (`master`) es la correcta, y `GITHUB_REF` en `wrangler.jsonc`.

## 6. Limpieza

Cuando todo funcione, puedes borrar el CMS anterior:

```bash
git rm -r public/admin src/pages/admin.astro src/content/secciones src/content/hero.json src/content/config.ts
pnpm remove decap-cms decap-cms-app
```

(Haz esto en una rama aparte y comprueba que la web compila.)

## Desarrollo local

```bash
cd worker
cp .dev.vars.example .dev.vars        # activa el acceso de desarrollo (solo en tu PC)
npm run db:schema:local && npm run db:seed:local
npm run dev                            # panel en http://localhost:8787
```

## Límites del panel

- Fotos: se reducen a 1600 px y se comprimen en el navegador (máximo 8 MB en el servidor).
- Videos de fondo: MP4 o WebM, máximo 25 MB (se avisa desde 15 MB o 30 s).
- Videos largos: van a YouTube; solo se pega el enlace donde corresponda.
