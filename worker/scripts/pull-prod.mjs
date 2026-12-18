// Copia el contenido REAL de la web (el que está publicado) a la base de datos LOCAL del panel.
// Uso:  npm run db:pull            -> desde https://admin.letaliqq.com/api/public/content
//       node scripts/pull-prod.mjs ruta/al/archivo.json   -> desde un archivo (por ejemplo ../src/content/site.json)
// Solo escribe en la base LOCAL. No toca la base real de Cloudflare.
import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const source = process.argv[2] || "https://admin.letaliqq.com/api/public/content";

let data;
if (/^https?:\/\//i.test(source)) {
  const res = await fetch(source);
  if (!res.ok) throw new Error(`No se pudo descargar el contenido (${res.status}).`);
  data = await res.json();
} else {
  data = JSON.parse(readFileSync(source, "utf8"));
}

if (!data || typeof data !== "object" || !Array.isArray(data.sections)) {
  throw new Error("El contenido recibido no tiene el formato esperado.");
}

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const rows = [["hero", data.hero ?? {}]];
for (const s of data.sections) {
  if (s && s.section_type) rows.push([`section:${s.section_type}`, s]);
}

const sql =
  "DELETE FROM content;\n" +
  rows
    .map(([key, value]) => `INSERT INTO content (key, value, updated_at, updated_by) VALUES (${q(key)}, ${q(JSON.stringify(value))}, datetime('now'), 'copia-local');`)
    .join("\n") +
  "\n";

const file = join(mkdtempSync(join(tmpdir(), "letal-")), "pull.sql");
writeFileSync(file, sql, "utf8");

execSync(`npx wrangler d1 execute letal-db --local --file="${file}"`, { stdio: "inherit" });
console.log(`\nListo: ${rows.length} bloques de contenido copiados a la base local.`);
