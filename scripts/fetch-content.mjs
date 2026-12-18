// Descarga el contenido publicado desde el Worker y lo guarda en src/content/site.json.
// Se ejecuta antes de compilar la web (ver .github/workflows/deploy.yml).
//
// - Si CONTENT_URL no está definida, se usa el src/content/site.json que ya está en el repositorio.
// - Si la descarga falla o el contenido viene vacío, el script termina con error y NO se publica nada:
//   así la web actual nunca se reemplaza por una versión vacía.
import { writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

const url = process.env.CONTENT_URL;
const out = new URL("../src/content/site.json", import.meta.url);

if (!url) {
  console.log("CONTENT_URL no está definida: se usa src/content/site.json tal como está.");
  process.exit(0);
}

async function download(attempt) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

let data;
for (let attempt = 1; attempt <= 4; attempt++) {
  try {
    data = await download(attempt);
    break;
  } catch (err) {
    console.error(`Intento ${attempt} falló: ${err.message}`);
    if (attempt === 4) {
      console.error("No se pudo descargar el contenido. Se cancela la publicación.");
      process.exit(1);
    }
    await new Promise((r) => setTimeout(r, 3000 * attempt));
  }
}

const sections = Array.isArray(data?.sections) ? data.sections : [];
const hero = data?.hero && typeof data.hero === "object" ? data.hero : null;
if (!hero || !hero.title || sections.length === 0) {
  console.error("El contenido descargado está vacío o incompleto. Se cancela la publicación.");
  process.exit(1);
}

await mkdir(dirname(out.pathname), { recursive: true });
await writeFile(out, JSON.stringify({ hero, sections }, null, 2) + "\n", "utf8");
console.log(`Contenido actualizado: portada + ${sections.length} secciones.`);
