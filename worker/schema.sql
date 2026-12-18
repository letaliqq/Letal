-- Contenido de la web: un documento JSON por clave.
--   hero                 -> portada
--   section:galeria      -> sección de galería
--   section:discografia  -> sección de discografía
--   section:eventos      -> sección de eventos
--   section:biografia    -> sección de biografía
--   section:contacto     -> sección de contacto
CREATE TABLE IF NOT EXISTS content (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT
);

-- Datos varios (por ejemplo, la hora de la última publicación).
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
