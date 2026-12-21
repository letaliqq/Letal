export function formatDate(date: Date){
    return new Intl.DateTimeFormat("en-US", {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
      }).format(date)
}

// Fotos antiguas del repositorio que pesaban varios MB: la web usa su versión liviana (.webp).
// Los originales siguen en su lugar, porque el panel los muestra como vista previa.
const LIVIANAS = new Set([
  "/images/discografia/2019_ep_trash_heavy_metal.png",
  "/images/discografia/FBHP.png",
  "/images/galeria/tocopilla/tocopilla1.jpg",
  "/images/galeria/tocopilla/tocopilla2.jpg",
  "/images/backgrounds/bg_1.jpg",
  "/images/backgrounds/bg_2.jpg",
]);

/**
 * Devuelve la URL final de un recurso (imagen o video).
 * - Si ya es una URL absoluta (por ejemplo https://media.letaliqq.com/...), la deja igual.
 * - Si es una ruta local (/images/...), le antepone BASE_URL.
 */
export function asset(src: string): string {
  if (!src) return "";
  if (/^(https?:)?\/\//i.test(src) || src.startsWith("data:")) return src;
  const ruta = LIVIANAS.has(src) ? src.replace(/\.(png|jpe?g)$/i, ".webp") : src;
  return `${import.meta.env.BASE_URL}${ruta.replace(/^\//, "")}`;
}
