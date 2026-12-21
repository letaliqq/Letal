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
