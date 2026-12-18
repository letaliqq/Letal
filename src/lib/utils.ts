export function formatDate(date: Date){
    return new Intl.DateTimeFormat("en-US", {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
      }).format(date)
}

/**
 * Devuelve la URL final de un recurso (imagen o video).
 * - Si ya es una URL absoluta (por ejemplo https://media.letaliqq.com/...), la deja igual.
 * - Si es una ruta local (/images/...), le antepone BASE_URL.
 */
export function asset(src: string): string {
  if (!src) return "";
  if (/^(https?:)?\/\//i.test(src) || src.startsWith("data:")) return src;
  return `${import.meta.env.BASE_URL}${src.replace(/^\//, "")}`;
}
