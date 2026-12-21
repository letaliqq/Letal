/**
 * Worker de administración de LETAL.
 *
 * - Sirve el panel (/) desde la carpeta ./admin (binding ASSETS).
 * - API pública de solo lectura:      GET  /api/public/content
 * - API privada (Cloudflare Access):  /api/admin/*
 *     GET    /api/admin/me
 *     GET    /api/admin/content
 *     PUT    /api/admin/content/:key
 *     POST   /api/admin/upload?kind=image|video|audio
 *     GET    /api/admin/media?kind=image|video|audio&cursor=
 *     DELETE /api/admin/media?key=
 *     POST   /api/admin/publish
 *     GET    /api/admin/status
 */

export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  ASSETS: Fetcher;

  OWNER_EMAILS: string;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  MEDIA_BASE_URL: string;
  SITE_URL: string;
  GITHUB_REPO: string;
  GITHUB_WORKFLOW: string;
  GITHUB_REF: string;

  // Secretos
  GITHUB_TOKEN?: string;

  // Solo para desarrollo local (.dev.vars)
  DEV_BYPASS?: string;
  DEV_EMAIL?: string;
}

const SECTION_TYPES = ["noticias", "galeria", "discografia", "eventos", "biografia", "contacto", "musica"] as const;
const ALLOWED_KEYS = new Set<string>(["hero", ...SECTION_TYPES.map((t) => `section:${t}`)]);

const MAX_CONTENT_BYTES = 1_000_000;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
const PUBLISH_COOLDOWN_SECONDS = 60;

// Campos que contienen direcciones: solo se aceptan http(s)://, rutas que empiezan con / o vacío.
const URL_FIELDS = new Set([
  "image", "cover", "flyer", "link", "src", "imagen", "backgroundImage", "videoSrc",
  "primaryButtonLink", "secondaryButtonLink", "spotify", "youtube", "apple", "deezer",
]);

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      const url = new URL(request.url);
      const path = url.pathname;

      if (path === "/api/public/content" && request.method === "GET") {
        return await publicContent(env);
      }

      // Solo desarrollo local: sirve los archivos del almacenamiento local en /media/...
      if (path.startsWith("/media/") && env.DEV_BYPASS === "true" && request.method === "GET") {
        return await devMedia(request, env, decodeURIComponent(path.slice("/media/".length)));
      }

      if (path.startsWith("/api/admin/")) {
        const user = await requireOwner(request, env);
        // Defensa CSRF: toda petición que modifica datos debe llevar esta cabecera personalizada.
        if (request.method !== "GET" && request.headers.get("X-Admin") !== "1") {
          throw new HttpError(403, "Petición no permitida.");
        }
        return await adminRoutes(request, env, url, user);
      }

      if (path.startsWith("/api/")) {
        throw new HttpError(404, "No encontrado.");
      }

      // Cualquier otra ruta la atiende el panel estático.
      return env.ASSETS.fetch(request);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      console.error(err);
      return json({ error: "Error interno del servidor." }, 500);
    }
  },

  // Una vez por semana (ver "triggers" en wrangler.jsonc): GitHub apaga los procesos programados de los
  // repositorios públicos sin actividad por 60 días. Reactivarlo mantiene vivos la actualización diaria y el botón Publicar.
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    if (env.DEV_BYPASS === "true" || !env.GITHUB_TOKEN) return;
    await enableWorkflow(env);
  },
};

/* ------------------------------------------------------------------ */
/* Rutas                                                               */
/* ------------------------------------------------------------------ */

async function adminRoutes(request: Request, env: Env, url: URL, user: string): Promise<Response> {
  const path = url.pathname;
  const method = request.method;

  if (path === "/api/admin/me" && method === "GET") {
    return json({ email: user, mediaBaseUrl: env.MEDIA_BASE_URL, siteUrl: env.SITE_URL });
  }

  if (path === "/api/admin/content" && method === "GET") {
    return json(await loadContent(env, true));
  }

  const contentMatch = path.match(/^\/api\/admin\/content\/(.+)$/);
  if (contentMatch && method === "PUT") {
    const key = decodeURIComponent(contentMatch[1]);
    if (!ALLOWED_KEYS.has(key)) throw new HttpError(400, "Clave de contenido no válida.");

    const text = await request.text();
    if (text.length > MAX_CONTENT_BYTES) throw new HttpError(413, "El contenido es demasiado grande.");

    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw new HttpError(400, "JSON no válido.");
    }
    if (!isPlainObject(data)) throw new HttpError(400, "El contenido debe ser un objeto.");
    validateUrls(data);

    if (key.startsWith("section:")) {
      const type = key.slice("section:".length);
      if (data.section_type !== type) throw new HttpError(400, "El tipo de sección no coincide.");
    }

    await env.DB.prepare(
      `INSERT INTO content (key, value, updated_at, updated_by)
       VALUES (?1, ?2, datetime('now'), ?3)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    )
      .bind(key, JSON.stringify(data), user)
      .run();

    return json({ ok: true });
  }

  if (path === "/api/admin/upload" && method === "POST") {
    return await upload(request, env, url);
  }

  if (path === "/api/admin/media" && method === "GET") {
    return await listMedia(env, url);
  }

  if (path === "/api/admin/media" && method === "DELETE") {
    const key = url.searchParams.get("key") ?? "";
    if (!/^(images|videos|audios)\/[A-Za-z0-9._\/-]+$/.test(key) || key.includes("..")) {
      throw new HttpError(400, "Archivo no válido.");
    }
    await env.MEDIA.delete(key);
    return json({ ok: true });
  }

  if (path === "/api/admin/publish" && method === "POST") {
    return await publish(env);
  }

  if (path === "/api/admin/status" && method === "GET") {
    return await publishStatus(env);
  }

  throw new HttpError(404, "No encontrado.");
}

/* ------------------------------------------------------------------ */
/* Contenido                                                           */
/* ------------------------------------------------------------------ */

async function loadContent(env: Env, withMeta = false) {
  const { results } = await env.DB.prepare("SELECT key, value, updated_at FROM content").all<{
    key: string;
    value: string;
    updated_at: string;
  }>();

  let hero: unknown = {};
  const sections: Record<string, unknown>[] = [];
  let lastUpdate = "";

  for (const row of results ?? []) {
    let value: unknown;
    try {
      value = JSON.parse(row.value);
    } catch {
      continue;
    }
    if (row.updated_at > lastUpdate) lastUpdate = row.updated_at;
    if (row.key === "hero") hero = value;
    else if (row.key.startsWith("section:") && isPlainObject(value)) sections.push(value);
  }

  sections.sort((a, b) => Number(a.order ?? 999) - Number(b.order ?? 999));

  return withMeta ? { hero, sections, updatedAt: lastUpdate } : { hero, sections };
}

async function publicContent(env: Env): Promise<Response> {
  const data = await loadContent(env);
  return json(data, 200, { "Cache-Control": "public, max-age=30" });
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function validateUrls(node: unknown, depth = 0): void {
  if (depth > 8) throw new HttpError(400, "Contenido demasiado anidado.");
  if (Array.isArray(node)) {
    for (const item of node) validateUrls(item, depth + 1);
    return;
  }
  if (!isPlainObject(node)) return;
  for (const [k, v] of Object.entries(node)) {
    if (typeof v === "string" && URL_FIELDS.has(k)) {
      const s = v.trim();
      const ok = s === "" || /^https?:\/\//i.test(s) || (s.startsWith("/") && !s.startsWith("//")) || s.startsWith("#");
      if (!ok) throw new HttpError(400, `La dirección del campo "${k}" no es válida.`);
    } else if (typeof v === "object" && v !== null) {
      validateUrls(v, depth + 1);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Archivos (R2)                                                       */
/* ------------------------------------------------------------------ */

const MIME_TO_EXT: Record<string, { ext: string; kind: "image" | "video" | "audio" }> = {
  "image/jpeg": { ext: "jpg", kind: "image" },
  "image/png": { ext: "png", kind: "image" },
  "image/webp": { ext: "webp", kind: "image" },
  "image/avif": { ext: "avif", kind: "image" },
  "video/mp4": { ext: "mp4", kind: "video" },
  "video/webm": { ext: "webm", kind: "video" },
  "audio/mpeg": { ext: "mp3", kind: "audio" },
  "audio/mp4": { ext: "m4a", kind: "audio" },
};

function sniffMatches(mime: string, b: Uint8Array): boolean {
  const ascii = (from: number, len: number) => String.fromCharCode(...b.slice(from, from + len));
  switch (mime) {
    case "image/jpeg":
      return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case "image/png":
      return b[0] === 0x89 && ascii(1, 3) === "PNG";
    case "image/webp":
      return ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP";
    case "image/avif":
    case "video/mp4":
    case "audio/mp4":
      return ascii(4, 4) === "ftyp";
    case "audio/mpeg":
      // MP3: con etiqueta ID3 al inicio, o directo con la cabecera de un cuadro de audio
      return ascii(0, 3) === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
    case "video/webm":
      return b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3;
    default:
      return false;
  }
}

async function upload(request: Request, env: Env, url: URL): Promise<Response> {
  const kind = url.searchParams.get("kind");
  if (kind !== "image" && kind !== "video" && kind !== "audio") throw new HttpError(400, "Tipo de archivo no válido.");

  const mime = (request.headers.get("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
  const info = MIME_TO_EXT[mime];
  if (!info || info.kind !== kind) {
    throw new HttpError(415, "Formato no permitido. Usa JPG, PNG, WebP o AVIF para fotos, MP4 o WebM para videos, y MP3 o M4A para canciones.");
  }

  const limit = kind === "image" ? MAX_IMAGE_BYTES : kind === "audio" ? MAX_AUDIO_BYTES : MAX_VIDEO_BYTES;
  const declared = Number(request.headers.get("Content-Length") ?? "0");
  if (declared > limit) throw new HttpError(413, `El archivo supera el máximo de ${Math.round(limit / 1048576)} MB.`);

  const body = await request.arrayBuffer();
  if (body.byteLength === 0) throw new HttpError(400, "El archivo está vacío.");
  if (body.byteLength > limit) throw new HttpError(413, `El archivo supera el máximo de ${Math.round(limit / 1048576)} MB.`);
  if (!sniffMatches(mime, new Uint8Array(body, 0, Math.min(16, body.byteLength)))) {
    throw new HttpError(415, "El contenido del archivo no coincide con su formato.");
  }

  const year = new Date().getUTCFullYear();
  const key = `${kind}s/${year}/${crypto.randomUUID()}.${info.ext}`;

  await env.MEDIA.put(key, body, {
    httpMetadata: { contentType: mime, cacheControl: "public, max-age=31536000, immutable" },
  });

  return json({ ok: true, key, url: mediaUrl(env, key), size: body.byteLength });
}

async function listMedia(env: Env, url: URL): Promise<Response> {
  const kind = url.searchParams.get("kind");
  const prefix = kind === "video" ? "videos/" : kind === "image" ? "images/" : kind === "audio" ? "audios/" : "";
  const cursor = url.searchParams.get("cursor") ?? undefined;

  const listed = await env.MEDIA.list({ prefix, limit: 100, cursor });
  const items = listed.objects
    .map((o) => ({ key: o.key, url: mediaUrl(env, o.key), size: o.size, uploaded: o.uploaded.toISOString() }))
    .sort((a, b) => b.uploaded.localeCompare(a.uploaded));

  return json({ items, cursor: listed.truncated ? listed.cursor : null });
}

function mediaUrl(env: Env, key: string): string {
  return `${env.MEDIA_BASE_URL.replace(/\/$/, "")}/${key}`;
}

/** Solo local: entrega un archivo del R2 simulado, con soporte de Range (necesario para los videos). */
async function devMedia(request: Request, env: Env, key: string): Promise<Response> {
  if (!/^(images|videos|audios)\/[A-Za-z0-9._\/-]+$/.test(key) || key.includes("..")) throw new HttpError(404, "No encontrado.");
  const head = await env.MEDIA.head(key);
  if (!head) throw new HttpError(404, "No encontrado.");

  const size = head.size;
  const type = head.httpMetadata?.contentType ?? "application/octet-stream";
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("Range") ?? "");
  const base = { "Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": "no-store" };

  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : size - 1;
    start = Math.max(0, start);
    end = Math.min(size - 1, end);
    if (start > end) return new Response(null, { status: 416, headers: { ...base, "Content-Range": `bytes */${size}` } });
    const obj = await env.MEDIA.get(key, { range: { offset: start, length: end - start + 1 } });
    if (!obj) throw new HttpError(404, "No encontrado.");
    return new Response(obj.body, {
      status: 206,
      headers: { ...base, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) },
    });
  }

  const obj = await env.MEDIA.get(key);
  if (!obj) throw new HttpError(404, "No encontrado.");
  return new Response(obj.body, { headers: { ...base, "Content-Length": String(size) } });
}

/* ------------------------------------------------------------------ */
/* Publicar (reconstruir la web en GitHub)                             */
/* ------------------------------------------------------------------ */

function githubHeaders(env: Env): Record<string, string> {
  return {
    Authorization: `Bearer ${env.GITHUB_TOKEN}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "letal-admin-worker",
  };
}

/** Reactiva el proceso de publicación en GitHub. Si ya está activo, no cambia nada. Nunca lanza error. */
async function enableWorkflow(env: Env): Promise<void> {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/${env.GITHUB_WORKFLOW}/enable`,
      { method: "PUT", headers: githubHeaders(env) },
    );
    if (!res.ok) console.error("No se pudo reactivar el proceso de GitHub", res.status, await res.text());
  } catch (err) {
    console.error("No se pudo reactivar el proceso de GitHub", err);
  }
}

async function publish(env: Env): Promise<Response> {
  // Desarrollo local: no hay nada que reconstruir; el sitio local lee los cambios directo del panel.
  if (env.DEV_BYPASS === "true") return json({ ok: true, local: true });

  if (!env.GITHUB_TOKEN) {
    throw new HttpError(503, "Falta configurar la conexión con GitHub (GITHUB_TOKEN).");
  }

  // Reserva el turno ANTES de avisar a GitHub, en una sola sentencia atómica:
  // si otra petición ya reservó en los últimos segundos, esta no cambia ninguna fila.
  const now = Date.now();
  const cutoff = now - PUBLISH_COOLDOWN_SECONDS * 1000;
  const previous = await env.DB.prepare("SELECT value FROM meta WHERE key = 'last_publish'").first<{ value: string }>();
  const claim = await env.DB.prepare(
    "INSERT INTO meta (key, value) VALUES ('last_publish', ?1) " +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE CAST(meta.value AS INTEGER) < ?2",
  )
    .bind(String(now), cutoff)
    .run();
  if (!claim.meta.changes) {
    throw new HttpError(429, "Ya se publicó hace un momento. Espera un minuto antes de publicar otra vez.");
  }

  await enableWorkflow(env); // por si GitHub lo apagó por falta de actividad

  const res = await fetch(
    `https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/${env.GITHUB_WORKFLOW}/dispatches`,
    {
      method: "POST",
      headers: { ...githubHeaders(env), "Content-Type": "application/json" },
      body: JSON.stringify({ ref: env.GITHUB_REF }),
    },
  );

  if (res.status !== 204) {
    console.error("GitHub dispatch falló", res.status, await res.text());
    // Libera la reserva para que se pueda reintentar enseguida.
    await env.DB.prepare("INSERT INTO meta (key, value) VALUES ('last_publish', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .bind(previous ? previous.value : "0")
      .run();
    throw new HttpError(502, "No se pudo iniciar la publicación en GitHub.");
  }

  return json({ ok: true });
}

async function cooldownRemaining(env: Env): Promise<number> {
  const row = await env.DB.prepare("SELECT value FROM meta WHERE key = 'last_publish'").first<{ value: string }>();
  if (!row) return 0;
  const left = PUBLISH_COOLDOWN_SECONDS - (Date.now() - Number(row.value)) / 1000;
  return left > 0 ? Math.ceil(left) : 0;
}

async function publishStatus(env: Env): Promise<Response> {
  if (env.DEV_BYPASS === "true") {
    const now = new Date().toISOString();
    return json({ configured: true, local: true, cooldown: 0, run: { status: "completed", conclusion: "success", createdAt: now, updatedAt: now } });
  }
  if (!env.GITHUB_TOKEN) return json({ configured: false });
  const cooldown = await cooldownRemaining(env);

  const res = await fetch(
    `https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/${env.GITHUB_WORKFLOW}/runs?per_page=1`,
    { headers: githubHeaders(env) },
  );
  if (!res.ok) return json({ configured: true, error: true, cooldown });

  const data = (await res.json()) as {
    workflow_runs?: { status: string; conclusion: string | null; created_at: string; updated_at: string }[];
  };
  const run = data.workflow_runs?.[0];
  if (!run) return json({ configured: true, run: null, cooldown });

  return json({
    configured: true,
    cooldown, // segundos que faltan para poder publicar de nuevo
    run: {
      status: run.status, // queued | in_progress | completed
      conclusion: run.conclusion, // success | failure | cancelled | null
      createdAt: run.created_at,
      updatedAt: run.updated_at,
    },
  });
}

/* ------------------------------------------------------------------ */
/* Autenticación con Cloudflare Access                                  */
/* ------------------------------------------------------------------ */

type Jwk = JsonWebKey & { kid?: string };
let jwksCache: { at: number; keys: Jwk[] } | null = null;

async function getAccessKeys(env: Env, force = false): Promise<Jwk[]> {
  if (!force && jwksCache && Date.now() - jwksCache.at < 3600_000) return jwksCache.keys;
  let res: Response;
  try {
    res = await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`);
  } catch {
    throw new HttpError(503, "No se pudo contactar a Cloudflare Access.");
  }
  if (!res.ok) throw new HttpError(503, "No se pudieron obtener las claves de Cloudflare Access.");
  const data = (await res.json()) as { keys: Jwk[] };
  jwksCache = { at: Date.now(), keys: data.keys };
  return data.keys;
}

function b64urlToBytes(s: string): Uint8Array {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function requireOwner(request: Request, env: Env): Promise<string> {
  // Solo para desarrollo local con `wrangler dev` y un archivo .dev.vars.
  if (env.DEV_BYPASS === "true") return env.DEV_EMAIL || "dev@localhost";

  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) throw new HttpError(401, "Inicia sesión para continuar.");

  const parts = token.split(".");
  if (parts.length !== 3) throw new HttpError(401, "Sesión no válida.");

  type Payload = { aud?: string[] | string; iss?: string; exp?: number; nbf?: number; email?: string };
  let header: { kid?: string; alg?: string };
  let payload: Payload;
  let signature: Uint8Array;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[0])));
    payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1])));
    signature = b64urlToBytes(parts[2]);
  } catch {
    throw new HttpError(401, "Sesión no válida.");
  }
  if (!header || !payload || header.alg !== "RS256") throw new HttpError(401, "Sesión no válida.");

  let keys = await getAccessKeys(env);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await getAccessKeys(env, true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) throw new HttpError(401, "Sesión no válida.");

  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    signature,
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  if (!valid) throw new HttpError(401, "Sesión no válida.");

  const now = Math.floor(Date.now() / 1000);
  const aud = Array.isArray(payload.aud) ? payload.aud : payload.aud ? [payload.aud] : [];
  if (!payload.exp || payload.exp < now) throw new HttpError(401, "La sesión expiró. Vuelve a entrar.");
  if (payload.nbf && payload.nbf > now + 60) throw new HttpError(401, "Sesión no válida.");
  if (!aud.includes(env.ACCESS_AUD)) throw new HttpError(401, "Sesión no válida.");
  if (payload.iss !== `https://${env.ACCESS_TEAM_DOMAIN}`) throw new HttpError(401, "Sesión no válida.");

  const email = (payload.email ?? "").toLowerCase();
  const allowed = env.OWNER_EMAILS.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (!email || !allowed.includes(email)) throw new HttpError(403, "Esta cuenta no tiene permiso para administrar la web.");

  return email;
}

/* ------------------------------------------------------------------ */

function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...extra },
  });
}
