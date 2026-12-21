/* Panel de administración de LETAL — sin dependencias, sin paso de compilación. */
(() => {
  "use strict";

  /* ------------------------------ Configuración ------------------------------ */
  const SECTIONS = [
    { type: "noticias", label: "Noticias" },
    { type: "galeria", label: "Galería" },
    { type: "discografia", label: "Discografía" },
    { type: "eventos", label: "Eventos" },
    { type: "biografia", label: "Biografía" },
    { type: "contacto", label: "Redes y correo" },
    { type: "musica", label: "Música" },
  ];
  const TABS = [
    { id: "portada", label: "Portada" },
    ...SECTIONS.filter((s) => s.type !== "musica").map((s) => ({ id: s.type, label: s.label })), // la música se edita dentro de Portada
    { id: "orden", label: "Orden de secciones" },
  ];
  const MONTHS = ["ENE", "FEB", "MAR", "ABR", "MAY", "JUN", "JUL", "AGO", "SEP", "OCT", "NOV", "DIC"];
  const PHOTO_CATEGORIES = ["conciertos", "backstage", "fans", "estudio", "promo"];
  const MAX_VIDEO_MB = 25;
  const MAX_AUDIO_MB = 15;
  const WARN_VIDEO_MB = 15;
  const WARN_VIDEO_SECONDS = 30;

  const DEFAULTS = {
    noticias: { title: "NOTICIAS", noticias: [] },
    galeria: { title: "GALERÍA", images: [] },
    discografia: { title: "DISCOGRAFÍA", discos: [] },
    eventos: { title: "PRÓXIMOS EVENTOS", eventos: [] },
    biografia: { title: "BIOGRAFÍA", body: "", imagen: "", imagen_titulo: "", imagen_posicion: "derecha" },
    contacto: { title: "CONTACTO", contacto: [], contacto_directo: [] },
    musica: { title: "MÚSICA", autoplay: true, volumen: "50", tracks: [] },
  };

  const state = {
    me: null,
    hero: {},
    sections: {},
    dirty: new Set(),
    tab: "portada",
    status: null,
    busy: false,
    // Estado de la pestaña Galería (filtros, foto abierta y valores para las próximas subidas)
    // Qué elemento de cada lista está abierto (acordeón), qué bloques y "Más opciones" están abiertos
    open: {},
    openBlock: {},
    more: {},
    focusNew: null,
    gal: { q: "", cat: "", album: "", open: null, limit: 40, up: { cat: "", album: "", date: new Date().toISOString().slice(0, 10) } },
  };

  /* ------------------------------ Utilidades ------------------------------ */
  // Las imágenes antiguas usan rutas como /images/x.jpg, que viven en la web principal.
  // Algunas antiguas (.png/.jpg de varios MB) se reemplazaron por su versión liviana .webp, con el mismo nombre (igual que en src/lib/utils.ts).
  const LIVIANAS = /^(\/images\/(?:discografia\/(?:2019_ep_trash_heavy_metal|FBHP)|galeria\/tocopilla\/tocopilla[12]|backgrounds\/bg_[12]))\.(?:png|jpe?g)$/;
  const previewSrc = (u) =>
    typeof u === "string" && u.startsWith("/") && !u.startsWith("//") && state.me && state.me.siteUrl
      ? state.me.siteUrl.replace(/\/$/, "") + u.replace(LIVIANAS, "$1.webp")
      : u;
  const $app = document.getElementById("app");
  const $toasts = document.getElementById("toasts");

  const esc = (v) =>
    String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function getPath(obj, path) {
    return path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
  }
  function setPath(obj, path, value) {
    const keys = path.split(".");
    let o = obj;
    for (let i = 0; i < keys.length - 1; i++) {
      if (o[keys[i]] == null) o[keys[i]] = /^\d+$/.test(keys[i + 1]) ? [] : {};
      o = o[keys[i]];
    }
    o[keys[keys.length - 1]] = value;
  }
  // Las rutas empiezan por "hero" o por "sections.<tipo>"
  const root = () => ({ hero: state.hero, sections: state.sections });
  const get = (path) => getPath(root(), path);
  const set = (path, value) => {
    setPath(root(), path, value);
    markDirty(path);
  };
  function dirtyKeyFor(path) {
    if (path.startsWith("hero")) return "hero";
    const m = path.match(/^sections\.([a-z]+)/);
    return m ? `section:${m[1]}` : null;
  }
  function markDirty(path) {
    const k = dirtyKeyFor(path);
    if (k) state.dirty.add(k);
    updateSaveBar();
    updateTabDots();
  }

  function toast(msg, kind = "ok", ms = 4500, action) {
    const el = document.createElement("div");
    el.className = `toast ${kind === "ok" ? "" : kind}`;
    const span = document.createElement("span");
    span.textContent = msg;
    el.appendChild(span);
    if (action) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "toast-action";
      b.textContent = action.label;
      b.addEventListener("click", () => {
        el.remove();
        action.run();
      });
      el.appendChild(b);
    }
    $toasts.appendChild(el);
    setTimeout(() => el.remove(), ms);
  }

  async function api(path, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (opts.method && opts.method !== "GET") headers["X-Admin"] = "1";
    const res = await fetch(path, { ...opts, headers });
    let data = null;
    try {
      data = await res.json();
    } catch (_) {}
    if (!res.ok) {
      const err = new Error((data && data.error) || `Error ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  /* ------------------------------ Imágenes y videos ------------------------------ */
  /* ---- Tamaño de los archivos ----
     Los subidos desde el panel vienen en la lista del almacenamiento; los antiguos del proyecto (/images/…) se consultan a la web. */
  const sizes = new Map(); // dirección -> bytes (null: se está consultando o no se pudo saber)
  // Desde qué peso conviene avisar, en MB
  const HEAVY_MB = { image: 1, video: 8, audio: 8 };
  const sizeTxt = (url) => {
    const b = sizes.get(url);
    if (!b) return "";
    return b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1).replace(".", ",")} MB`;
  };
  const isHeavy = (url, kind) => (sizes.get(url) || 0) > HEAVY_MB[kind] * 1048576;
  function sizeInner(url, kind, long) {
    const txt = sizeTxt(url);
    if (!txt) return "";
    const heavy = isHeavy(url, kind);
    return `<span class="fsize ${heavy ? "heavy" : ""}">${long ? "Tamaño: " : ""}${txt}${heavy ? (long ? " · pesado para celulares, conviene comprimirlo" : " · pesado") : ""}</span>`;
  }
  // "long": línea completa bajo la vista previa; si no, versión corta para las filas
  const sizeHtml = (url, kind, long = true) => (url ? `<span data-size="${esc(url)}" data-size-kind="${kind}" ${long ? "data-size-long" : ""}>${sizeInner(url, kind, long)}</span>` : "");
  function fillSizes() {
    $app.querySelectorAll("[data-size]").forEach((el) => {
      const url = el.dataset.size;
      el.innerHTML = sizeInner(url, el.dataset.sizeKind, "sizeLong" in el.dataset);
      if (url.startsWith("/") && !sizes.has(url)) void askSize(url);
    });
    refreshBlockMeta();
  }
  async function askSize(url) {
    sizes.set(url, null);
    try {
      const r = await fetch(previewSrc(url), { method: "HEAD" });
      const n = r.ok ? Number(r.headers.get("Content-Length")) : 0;
      if (n > 0) {
        sizes.set(url, n);
        fillSizes();
      }
    } catch (_) {} // sin conexión con la web: simplemente no se muestra
  }
  async function loadSizes() {
    try {
      let cursor = "";
      do {
        const r = await api(`/api/admin/media${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
        for (const f of r.items) sizes.set(f.url, f.size);
        cursor = r.cursor;
      } while (cursor);
    } catch (_) {} // es solo informativo: si falla, el panel sigue igual
    fillSizes();
  }

  async function compressImage(file, maxSide = 1600, quality = 0.82) {
    if (!file.type.startsWith("image/")) throw new Error("Elige un archivo de imagen.");
    let bmp;
    try {
      bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch (_) {
      throw new Error("No se pudo leer esa imagen. Prueba con otra foto (JPG, PNG o WebP).");
    }
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d").drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();
    const toBlob = (type) => new Promise((r) => canvas.toBlob(r, type, quality));
    let blob = await toBlob("image/webp");
    if (!blob || blob.type !== "image/webp") blob = await toBlob("image/jpeg");
    if (!blob) throw new Error("No se pudo preparar la imagen.");
    return blob;
  }

  function uploadBlob(blob, kind, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `/api/admin/upload?kind=${kind}`);
      xhr.setRequestHeader("Content-Type", blob.type);
      xhr.setRequestHeader("X-Admin", "1");
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
      };
      xhr.onload = () => {
        let data = null;
        try {
          data = JSON.parse(xhr.responseText);
        } catch (_) {}
        if (xhr.status >= 200 && xhr.status < 300 && data && data.url) {
          sizes.set(data.url, data.size);
          resolve(data.url);
        }
        else reject(new Error((data && data.error) || `Error ${xhr.status} al subir el archivo.`));
      };
      xhr.onerror = () => reject(new Error("Se cortó la conexión al subir el archivo."));
      xhr.send(blob);
    });
  }

  function pickFiles(accept, multiple = false) {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = accept;
      input.multiple = multiple;
      input.onchange = () => resolve(Array.from(input.files || []));
      input.oncancel = () => resolve([]);
      input.click();
    });
  }

  function videoDuration(file) {
    return new Promise((resolve) => {
      const v = document.createElement("video");
      v.preload = "metadata";
      v.onloadedmetadata = () => {
        URL.revokeObjectURL(v.src);
        resolve(v.duration);
      };
      v.onerror = () => resolve(NaN);
      v.src = URL.createObjectURL(file);
    });
  }

  async function uploadImageFor(maxSide, picked) {
    const [file] = picked ? [picked] : await pickFiles("image/*");
    if (!file) return null;
    toast("Preparando la imagen…", "warn", 2500);
    const blob = await compressImage(file, maxSide);
    return uploadBlob(blob, "image");
  }

  async function uploadVideoFor(picked) {
    const [file] = picked ? [picked] : await pickFiles("video/mp4,video/webm");
    if (!file) return null;
    if (!/^video\/(mp4|webm)$/.test(file.type)) throw new Error("Usa un video en formato MP4 o WebM.");
    const mb = file.size / 1048576;
    if (mb > MAX_VIDEO_MB) {
      throw new Error(
        `Ese video pesa ${mb.toFixed(0)} MB y el máximo es ${MAX_VIDEO_MB} MB. Recórtalo a 10–20 segundos desde la galería de tu celular y vuelve a intentarlo.`,
      );
    }
    const dur = await videoDuration(file);
    if (mb > WARN_VIDEO_MB || dur > WARN_VIDEO_SECONDS) {
      const ok = confirm(
        `Este video es pesado (${mb.toFixed(1)} MB${isFinite(dur) ? `, ${Math.round(dur)} s` : ""}). Los fondos largos hacen lenta la web, sobre todo en celulares.\n\n¿Quieres subirlo de todos modos?`,
      );
      if (!ok) return null;
    }
    const pg = document.createElement("div");
    pg.className = "toast warn";
    pg.innerHTML = `Subiendo video… <progress max="1" value="0"></progress>`;
    $toasts.appendChild(pg);
    try {
      return await uploadBlob(file, "video", (p) => (pg.querySelector("progress").value = p));
    } finally {
      pg.remove();
    }
  }

  async function uploadAudioFor() {
    const [file] = await pickFiles("audio/mpeg,audio/mp4,.mp3,.m4a");
    if (!file) return null;
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    const mime = ext === "mp3" ? "audio/mpeg" : ext === "m4a" ? "audio/mp4" : "";
    if (!mime) throw new Error("Usa una canción en formato MP3 o M4A.");
    const mb = file.size / 1048576;
    if (mb > MAX_AUDIO_MB) {
      throw new Error(`Esa canción pesa ${mb.toFixed(0)} MB y el máximo es ${MAX_AUDIO_MB} MB. Expórtala como MP3 a 128 o 192 kbps y vuelve a intentarlo.`);
    }
    const pg = document.createElement("div");
    pg.className = "toast warn";
    pg.innerHTML = `Subiendo canción… <progress max="1" value="0"></progress>`;
    $toasts.appendChild(pg);
    try {
      const url = await uploadBlob(new Blob([file], { type: mime }), "audio", (p) => (pg.querySelector("progress").value = p));
      return { url, name: file.name.replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").trim() };
    } finally {
      pg.remove();
    }
  }

  /* ------------------------------ Componentes de formulario ------------------------------ */
  const field = (label, path, { type = "text", hint = "", placeholder = "", kind = "" } = {}) => `
    <label class="field">${esc(label)}
      ${hint ? `<span class="hint">${esc(hint)}</span>` : ""}
      <input type="${type}" data-bind="${esc(path)}" ${kind ? `data-kind="${kind}"` : ""}
        value="${esc(get(path) ?? "")}" placeholder="${esc(placeholder)}" autocomplete="off" />
    </label>`;

  const textarea = (label, path, { hint = "", rows = 10 } = {}) => `
    <label class="field">${esc(label)}
      ${hint ? `<span class="hint">${esc(hint)}</span>` : ""}
      <textarea data-bind="${esc(path)}" rows="${rows}">${esc(get(path) ?? "")}</textarea>
    </label>`;

  const select = (label, path, options) => `
    <label class="field">${esc(label)}
      <select data-bind="${esc(path)}">
        ${options.map(([v, l]) => `<option value="${esc(v)}" ${get(path) === v ? "selected" : ""}>${esc(l)}</option>`).join("")}
      </select>
    </label>`;

  const checkbox = (label, path) => `
    <label class="check"><input type="checkbox" data-bind="${esc(path)}" data-kind="checkbox" ${get(path) !== false ? "checked" : ""} />${esc(label)}</label>`;

  function imageField(label, path, { max = 1600, square = false, hint = "" } = {}) {
    const url = get(path);
    return `
    <div class="img-field">
      <span class="label">${esc(label)}</span>
      ${hint ? `<span class="muted">${esc(hint)}</span>` : ""}
      ${url ? `<img class="preview ${square ? "square" : ""}" src="${esc(previewSrc(url))}" alt="" loading="lazy" />` : `<div class="preview empty ${square ? "square" : ""}">Sin imagen</div>`}
      ${sizeHtml(url, "image")}
      <div class="row">
        <button type="button" class="btn small" data-action="upload-image" data-path="${esc(path)}" data-max="${max}">${url ? "Cambiar imagen" : "Subir imagen"}</button>
        ${url ? `<button type="button" class="btn small danger" data-action="clear" data-path="${esc(path)}">Quitar</button>` : ""}
      </div>
    </div>`;
  }

  function videoField(label, path, hint = "") {
    const url = get(path);
    return `
    <div class="img-field">
      <span class="label">${esc(label)}</span>
      ${hint ? `<span class="muted">${esc(hint)}</span>` : ""}
      ${url ? `<video class="preview" src="${esc(previewSrc(url))}" muted loop playsinline controls preload="metadata"></video>` : `<div class="preview empty">Sin video</div>`}
      ${sizeHtml(url, "video")}
      <div class="row">
        <button type="button" class="btn small" data-action="upload-video" data-path="${esc(path)}">${url ? "Cambiar video" : "Subir video"}</button>
        ${url ? `<button type="button" class="btn small danger" data-action="clear" data-path="${esc(path)}">Quitar</button>` : ""}
      </div>
    </div>`;
  }

  function backgroundCard(base) {
    const p = `${base}.background`;
    const src = get(`${p}.src`);
    const type = src ? (get(`${p}.type`) === "image" ? "image" : "video") : "none";
    const opacity = get(`${p}.opacity`) ?? 0.5;
    const preview = !src
      ? `<div class="preview empty">Sin fondo</div>`
      : type === "video"
        ? `<video class="preview" src="${esc(previewSrc(src))}" muted loop playsinline controls preload="metadata"></video>`
        : `<img class="preview" src="${esc(previewSrc(src))}" alt="" loading="lazy" />`;
    return `
    <div class="subblock">
      <h4>Fondo de la sección</h4>
      ${help(`Es la imagen o el video que se ve detrás de esta sección. Sube cualquiera de los dos: el panel detecta cuál es. Los videos se repiten sin parar y sin sonido (MP4 o WebM, menos de ${MAX_VIDEO_MB} MB); las imágenes se ajustan solas. “Intensidad del fondo” lo aclara u oscurece para que el texto se lea bien. Si cambias el fondo, el anterior deja de usarse pero sigue guardado en el almacenamiento.`, "Cómo funciona el fondo")}
      <div class="img-field">
        ${preview}
        ${src ? `<span class="muted">Detectado: ${type === "video" ? "video" : "imagen"}</span>${sizeHtml(src, type)}` : ""}
        <div class="row">
          <button type="button" class="btn small" data-action="upload-bg" data-path="${esc(p)}">${src ? "Cambiar fondo" : "Subir imagen o video"}</button>
          ${src ? `<button type="button" class="btn small danger" data-action="clear-bg" data-path="${esc(p)}">Quitar</button>` : ""}
        </div>
      </div>
      ${src ? `<label class="field">Intensidad del fondo: <strong>${Math.round(opacity * 100)}%</strong>
        <input type="range" min="0" max="1" step="0.05" value="${esc(opacity)}" data-bind="${esc(p)}.opacity" data-kind="number" />
      </label>` : ""}
    </div>`;
  }

  const moveButtons = (listPath, i, len) => `
    <button type="button" class="btn small" data-action="move" data-path="${esc(listPath)}" data-i="${i}" data-dir="-1" ${i === 0 ? "disabled" : ""} aria-label="Subir">↑</button>
    <button type="button" class="btn small" data-action="move" data-path="${esc(listPath)}" data-i="${i}" data-dir="1" ${i === len - 1 ? "disabled" : ""} aria-label="Bajar">↓</button>
    <button type="button" class="btn small danger" data-action="remove" data-path="${esc(listPath)}" data-i="${i}">Borrar</button>`;

  /* ------------------------------ Vistas ------------------------------ */
  const SECTION_LABEL = Object.fromEntries(SECTIONS.map((s) => [s.type, s.label]));
  const foldMeta = (s) => (s ? `<span class="fold-meta">${s}</span>` : "");

  // Resumen que se ve aun con el bloque cerrado (se vuelve a calcular al cambiar los datos)
  function blockMetaFor(key) {
    if (key.startsWith("settings.")) {
      const b = `sections.${key.slice(9)}`;
      const src = get(`${b}.background.src`);
      const fondo = src ? (get(`${b}.background.type`) === "image" ? "imagen" : "video") + (sizeTxt(src) ? ` (${sizeTxt(src)})` : "") : "sin fondo";
      return `${get(`${b}.visible`) !== false ? "Visible en la web" : "Oculta"} · Fondo: ${fondo}`;
    }
    if (key === "hero.texto") return get("hero.bloquear") !== false ? "Con bloqueo hasta tocar el logo" : "Sin bloqueo";
    if (key === "hero.fondo") return get("hero.videoSrc") ? "Video" + (sizeTxt(get("hero.videoSrc")) ? ` (${sizeTxt(get("hero.videoSrc"))}${isHeavy(get("hero.videoSrc"), "video") ? ", pesado" : ""})` : "") : get("hero.backgroundImage") ? "Imagen" : "Sin fondo";
    if (key === "musica") {
      const b = "sections.musica";
      const n = (get(`${b}.tracks`) || []).length;
      return `${n} ${n === 1 ? "canción" : "canciones"} · ${get(`${b}.visible`) !== false ? "Visible" : "Oculto"} · ${get(`${b}.autoplay`) !== false ? "Suena al entrar" : "Solo al tocar play"}`;
    }
    return "";
  }
  function refreshBlockMeta() {
    $app.querySelectorAll("details.block").forEach((d) => {
      const m = d.querySelector("summary .fold-meta");
      if (m) m.innerHTML = esc(blockMetaFor(d.dataset.block));
    });
  }

  // Tarjeta plegable: el título y un resumen quedan siempre visibles; el contenido se abre al tocar.
  function block(key, title, body, defaultOpen = false) {
    const open = state.openBlock[key] ?? defaultOpen;
    return `
    <details class="card block" data-block="${esc(key)}" ${open ? "open" : ""}>
      <summary><h3>${esc(title)}</h3>${foldMeta(esc(blockMetaFor(key)))}<span class="fold-chev" aria-hidden="true"></span></summary>
      <div class="block-body">${body}</div>
    </details>`;
  }

  // Datos de la sección que casi nunca se tocan (título, visible, fondo): cerrados para que el contenido quede arriba.
  function sectionSettings(type) {
    const b = `sections.${type}`;
    return block(`settings.${type}`, "Ajustes de la sección", `${help("El título es el encabezado grande de la sección en la web. Si desmarcas “Mostrar esta sección”, desaparece de la web y de los puntos laterales, pero no se borra nada: puedes volver a mostrarla cuando quieras. El orden de las secciones se cambia en la pestaña “Orden de secciones”.", "Para qué sirven estos ajustes")}
      ${field("Título de la sección", `${b}.title`)}
      ${checkbox("Mostrar esta sección en la web", `${b}.visible`)}
      ${backgroundCard(b)}`);
  }

  // Campos poco usados: se guardan igual, pero no ocupan lugar hasta que se abren.
  function more(key, label, body, filled = 0) {
    const open = !!state.more[key];
    return `<details class="more" data-more="${esc(key)}" ${open ? "open" : ""}>
      <summary>${esc(label)}${filled ? ` <span class="fold-count">${filled} con datos</span>` : ""}</summary>
      <div class="more-body">${body}</div>
    </details>`;
  }

  const hoyIso = () => new Date().toISOString().slice(0, 10);
  const estadoNoticia = (n) =>
    n.hasta_iso && n.hasta_iso < hoyIso()
      ? ["Vencida: ya no se muestra", "past"]
      : !(n.titulo || "").trim()
        ? ["Sin título: no se muestra", "past"]
        : ["Se muestra en la web", "next"];
  const estadoEvento = (e) =>
    !e.fecha_iso ? ["Sin fecha: se muestra como próximo", "off"] : e.fecha_iso < hoyIso() ? ["Ya pasó: va a “Eventos anteriores”", "past"] : ["Próximo", "next"];
  // A dónde lleva una noticia al hacer clic (las antiguas, con solo "link", cuentan como enlace externo)
  const NEWS_SECTIONS = [["discografia", "Discografía"], ["eventos", "Próximos eventos"], ["galeria", "Galería"], ["biografia", "Biografía"]];
  const newsDest = (n) => n.destino || ((n.link || "").trim() ? "enlace" : "");
  function destinoTxt(n) {
    const d = newsDest(n);
    if (d === "enlace") return (n.link || "").trim() ? "↗ Enlace" : "";
    if (d === "seccion") {
      const s = NEWS_SECTIONS.find(([v]) => v === n.seccion);
      if (!s) return "";
      return `→ ${s[1]}${n.seccion === "discografia" && n.disco ? `: ${n.disco}` : ""}`;
    }
    return "";
  }
  const chip = ([txt, cls]) => `<span class="chip ${cls === "next" ? "" : "off"}">${esc(txt)}</span>`;

  // Título y resumen de cada elemento plegable (ya escapados)
  function foldInfo(kind, list, i) {
    const it = (get(list) || [])[i] || {};
    if (kind === "noticia") {
      const dst = destinoTxt(it);
      return { title: esc(it.titulo || "Noticia sin título"), meta: `${esc(dateTxt(it.fecha_iso))} · ${chip(estadoNoticia(it))}${dst ? ` · ${esc(dst)}` : ""}`, thumb: it.imagen };
    }
    if (kind === "evento") return { title: `${esc(it.fecha || "Sin fecha")} — ${esc(it.lugar || "Sin lugar")}`, meta: chip(estadoEvento(it)), thumb: it.flyer };
    if (kind === "disco") return { title: esc(it.titulo || `Disco ${i + 1}`), meta: `${esc(it.año || "Sin año")} · ${it.plataformas && it.plataformas.youtube ? "Con reproductor" : "Sin enlace de YouTube"}`, thumb: it.cover };
    // canción
    const n = contarTiempos(it.canciones);
    const origen = it.tipo === "youtube" ? (it.youtube ? "YouTube" : "YouTube sin enlace") : it.src ? "Archivo" : "Sin archivo";
    const tramo = n ? ` · ${n} canciones` : it.inicio || it.fin ? ` · ${esc(it.inicio || "0:00")}–${esc(it.fin || "final")}` : "";
    return { title: `${i + 1}. ${esc(it.titulo || "Canción sin título")}`, meta: origen + tramo + (it.tipo !== "youtube" && it.src ? ` ${sizeHtml(it.src, "audio", false)}` : ""), thumb: "" };
  }

  // Elemento de una lista: una fila compacta que se abre al tocarla (se abre uno a la vez).
  function foldItem({ kind, list, i, actions = "", body }) {
    const info = foldInfo(kind, list, i);
    const open = state.open[list] === i;
    const thumb = kind === "track" ? "" : info.thumb ? `<img class="fold-thumb" src="${esc(previewSrc(info.thumb))}" alt="" loading="lazy" />` : `<span class="fold-thumb empty" aria-hidden="true"></span>`;
    return `
    <details class="item fold" data-kind="${kind}" data-list="${esc(list)}" data-i="${i}" ${open ? "open" : ""}>
      <summary>
        ${thumb}
        <span class="fold-title"><strong>${info.title}</strong>${foldMeta(info.meta)}</span>
        ${actions ? `<span class="item-actions">${actions}</span>` : ""}
        <span class="fold-chev" aria-hidden="true"></span>
      </summary>
      <div class="fold-body">
        ${body}
        <div class="fold-foot"><button type="button" class="btn small danger" data-action="remove" data-path="${esc(list)}" data-i="${i}">Borrar</button></div>
      </div>
    </details>`;
  }
  const moveOnly = (listPath, i, len) => `
    <button type="button" class="btn small" data-action="move" data-path="${esc(listPath)}" data-i="${i}" data-dir="-1" ${i === 0 ? "disabled" : ""} aria-label="Subir">↑</button>
    <button type="button" class="btn small" data-action="move" data-path="${esc(listPath)}" data-i="${i}" data-dir="1" ${i === len - 1 ? "disabled" : ""} aria-label="Bajar">↓</button>`;

  // Frase corta bajo el título de cada pestaña: qué es esa parte de la web y qué se hace aquí
  const intro = (text) => `<p class="intro">${text}</p>`;

  // Texto de ayuda largo: queda plegado para no empujar el formulario hacia abajo.
  const help = (text, title = "¿Cómo funciona?") => `<details class="help"><summary>${esc(title)}</summary><p class="muted">${text}</p></details>`;

  function viewPortada() {
    return `
    <h2>Portada</h2>
    ${intro("Es lo primero que ve quien entra a la web: la frase sobre el logo, el video de fondo y la música.")}
    ${help("1. Cambia lo que necesites. 2. Toca “Guardar cambios” (barra de abajo). 3. Toca “Publicar cambios” (arriba a la derecha): la web se actualiza en unos minutos. Hasta que publiques, la web sigue como estaba. Si borras algo sin querer, usa “Deshacer” en el aviso que aparece.", "Cómo se actualiza la web")}
    ${block("hero.texto", "Texto", `${field("Frase sobre el logo", "hero.title", { hint: "Va pequeña y en mayúsculas, justo encima del logo." })}
      ${checkbox("Bloquear la portada hasta que toquen el logo", "hero.bloquear")}
      ${help("Al entrar, la página no se puede desplazar hasta que la persona toque el logo de LETAL; un texto bajo el logo se lo indica. Ese toque también hace que empiece a sonar la música (los navegadores solo lo permiten después de una interacción). Al tocar el logo, además, la página baja a Noticias. Si lo desmarcas, la web se desplaza libremente.", "Sobre el bloqueo")}
      <p class="muted">Los íconos de redes y el correo se editan en la pestaña “Redes y correo”.</p>`, true)}
    ${block("hero.fondo", "Fondo de la portada", `${help(`El video se ve detrás del logo, se repite sin parar y no tiene sonido. Formato MP4 o WebM, hasta ${MAX_VIDEO_MB} MB. Funciona mejor corto (10 a 20 segundos) y comprimido: los más livianos cargan más rápido en el celular. La imagen de respaldo se ve mientras el video carga o si no hay video. Si cambias el video, el anterior deja de usarse pero sigue guardado en el almacenamiento.`, "Cómo preparar el fondo")}
      ${videoField("Video de fondo", "hero.videoSrc", `Se repite sin parar y sin sonido.`)}
      ${imageField("Imagen de respaldo", "hero.backgroundImage", { max: 2000, hint: "Se usa solo mientras el video carga o si no hay video." })}`)}
    ${musicaCards()}`;
  }

  /* ------------------------------ Galería ------------------------------ */
  // Las categorías y álbumes no distinguen mayúsculas, tildes ni espacios sobrantes.
  const norm = (s) => String(s ?? "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  // Mapa clave-normalizada -> primera escritura encontrada ("Conciertos" y "conciertos" son lo mismo)
  function uniqueLabels(values) {
    const m = new Map();
    for (const v of values) {
      const t = String(v ?? "").trim();
      if (t && !m.has(norm(t))) m.set(norm(t), t);
    }
    return m;
  }
  const photoList = () => get("sections.galeria.images") || [];
  const photoCats = () => uniqueLabels(photoList().map((i) => i.category));
  const photoAlbums = () => uniqueLabels(photoList().map((i) => i.album));
  const dateTxt = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
    return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : "Sin fecha";
  };

  function galFiltered() {
    const { q, cat, album } = state.gal;
    const nq = norm(q);
    const match = (val, want) => (want === "__none" ? !norm(val) : !want || norm(val) === want);
    return photoList()
      .map((img, i) => ({ img, i }))
      .filter(({ img }) => {
        if (!match(img.category, cat) || !match(img.album, album)) return false;
        if (nq && !norm([img.title, img.description, img.album, img.category].join(" ")).includes(nq)) return false;
        return true;
      })
      .sort((x, y) => (Date.parse(y.img.date) || 0) - (Date.parse(x.img.date) || 0) || x.i - y.i);
  }

  function galRowHtml({ img, i }) {
    const b = "sections.galeria";
    const open = state.gal.open === i;
    const head = `
      <button type="button" class="prow-head" data-action="gal-toggle" data-i="${i}" aria-expanded="${open}">
        ${img.image ? `<img class="prow-thumb" src="${esc(previewSrc(img.image))}" alt="" loading="lazy" />` : `<span class="prow-thumb empty"></span>`}
        <span class="prow-main">
          <strong>${esc(img.title || "Sin título")}</strong>
          <span class="muted">${esc(img.album || "Sin álbum")} ${sizeHtml(img.image, "image", false)}</span>
        </span>
        <span class="prow-date">${esc(dateTxt(img.date))}</span>
        <span class="chip ${img.category ? "" : "off"}">${esc(img.category || "sin categoría")}</span>
        <span class="prow-chev" aria-hidden="true">${open ? "▴" : "▾"}</span>
      </button>`;
    if (!open) return `<div class="prow">${head}</div>`;
    return `<div class="prow is-open">${head}
      <div class="prow-detail">
        <div class="photo-layout">
          ${imageField("Foto", `${b}.images.${i}.image`)}
          <div style="display:grid;gap:12px">
            ${field("Título", `${b}.images.${i}.title`)}
            ${textarea("Descripción (opcional)", `${b}.images.${i}.description`, { rows: 2 })}
            <div class="grid2">
              <label class="field">Fecha
                <input type="date" data-bind="${b}.images.${i}.date" data-kind="date-iso" value="${esc((img.date || "").slice(0, 10))}" />
              </label>
              <label class="field">Categoría
                <input type="text" list="cats" data-bind="${b}.images.${i}.category" value="${esc(img.category || "")}" placeholder="conciertos" autocomplete="off" />
              </label>
            </div>
            <label class="field">Álbum o evento
              <span class="hint">Las fotos con el mismo álbum se agrupan en la web. Ejemplo: Tocopilla Summer from Hell.</span>
              <input type="text" list="albums" data-bind="${b}.images.${i}.album" value="${esc(img.album || "")}" placeholder="Nombre del evento" autocomplete="off" />
            </label>
            <div class="row"><button type="button" class="btn small danger" data-action="gal-remove" data-i="${i}">Borrar foto</button></div>
          </div>
        </div>
      </div>
    </div>`;
  }

  function galListHtml() {
    const all = galFiltered();
    const shown = all.slice(0, state.gal.limit);
    if (!photoList().length) return `<div class="empty-list">Todavía no hay fotos.</div>`;
    if (!all.length) return `<div class="empty-list">Ninguna foto coincide con la búsqueda.</div>`;
    return (
      shown.map(galRowHtml).join("") +
      (all.length > shown.length ? `<div class="row" style="justify-content:center"><button type="button" class="btn" data-action="gal-more">Mostrar más (${all.length - shown.length})</button></div>` : "")
    );
  }
  function galCountText() {
    const total = photoList().length;
    const n = galFiltered().length;
    return n === total ? `${total} foto${total === 1 ? "" : "s"}` : `${n} de ${total}`;
  }
  // Actualiza solo la lista (sin tocar el cuadro de búsqueda, para no perder el cursor)
  function galRefresh() {
    const list = document.getElementById("gal-list");
    const count = document.getElementById("gal-count");
    if (list) list.innerHTML = galListHtml();
    if (count) count.textContent = galCountText();
  }

  function viewGaleria() {
    const b = "sections.galeria";
    const g = state.gal;
    const cats = photoCats();
    const albums = photoAlbums();
    const catOpts = uniqueLabels([...PHOTO_CATEGORIES, ...cats.values()]);
    return `
    <h2>Galería</h2>
    ${intro("Las fotos de la banda, agrupadas por álbum o evento. Agrega varias a la vez y toca cada una para editarla.")}
    ${sectionSettings("galeria")}
    <section class="card">
      <div class="card-head">
        <h3>Fotos <span class="muted" id="gal-count">${esc(galCountText())}</span></h3>
        <button type="button" class="btn primary" data-action="add-photos">Agregar fotos</button>
      </div>
      <datalist id="cats">${[...catOpts.values()].map((c) => `<option value="${esc(c)}">`).join("")}</datalist>
      <datalist id="albums">${[...albums.values()].map((c) => `<option value="${esc(c)}">`).join("")}</datalist>

      ${help("1. Escribe la categoría, el álbum y la fecha que quieres para las próximas fotos. 2. Toca “Agregar fotos” y elige todas las que quieras: entran con esos datos y se comprimen solas. 3. Toca una foto de la lista para cambiar su título, descripción, categoría o álbum, o para borrarla. En la web, las fotos con el mismo álbum se agrupan, y las que no tienen álbum van a “Otras fotos”. Las categorías sirven de filtro cuando hay varias. No importa si escribes con mayúsculas o minúsculas.", "Cómo agregar y ordenar fotos")}
      <div class="preset">
        <strong>Al agregar fotos, ponerles:</strong>
        <div class="preset-grid">
          <label class="field">Categoría
            <input type="text" list="cats" data-gal="up-cat" value="${esc(g.up.cat)}" placeholder="conciertos" autocomplete="off" />
          </label>
          <label class="field">Álbum o evento
            <input type="text" list="albums" data-gal="up-album" value="${esc(g.up.album)}" placeholder="Tocopilla Summer from Hell" autocomplete="off" />
          </label>
          <label class="field">Fecha
            <input type="date" data-gal="up-date" value="${esc(g.up.date)}" />
          </label>
        </div>
      </div>

      <div class="toolbar">
        <input type="search" class="search" data-gal="q" value="${esc(g.q)}" placeholder="Buscar por título, descripción o álbum…" autocomplete="off" />
        <select data-gal="cat" aria-label="Filtrar por categoría">
          <option value="">Todas las categorías</option>
          ${[...cats].map(([k, l]) => `<option value="${esc(k)}" ${g.cat === k ? "selected" : ""}>${esc(l)}</option>`).join("")}
          <option value="__none" ${g.cat === "__none" ? "selected" : ""}>Sin categoría</option>
        </select>
        <select data-gal="album" aria-label="Filtrar por álbum">
          <option value="">Todos los álbumes</option>
          ${[...albums].map(([k, l]) => `<option value="${esc(k)}" ${g.album === k ? "selected" : ""}>${esc(l)}</option>`).join("")}
          <option value="__none" ${g.album === "__none" ? "selected" : ""}>Sin álbum</option>
        </select>
      </div>

      <div id="gal-list" class="plist">${galListHtml()}</div>
    </section>`;
  }

  function viewDiscografia() {
    const b = "sections.discografia";
    const discos = get(`${b}.discos`) || [];
    return `
    <h2>Discografía</h2>
    ${intro("Los discos de la banda. En la web, al tocar una portada se abre un reproductor con el video de YouTube y los enlaces a las plataformas.")}
    ${sectionSettings("discografia")}
    <section class="card">
      <div class="card-head">
        <h3>Discos (${discos.length})</h3>
        <button type="button" class="btn primary" data-action="add-disco">Agregar disco</button>
      </div>
      ${help("Las portadas salen en fila, de la más nueva a la más antigua según el año. Para que un disco se pueda escuchar necesita el enlace de YouTube o, al menos, un enlace de plataforma (Spotify, Apple Music o Deezer); sin ninguno, la portada se ve pero no se puede abrir. Con “Canciones con tiempos”, el reproductor muestra un botón por canción para saltar a ese minuto del video. Las noticias pueden llevar directo a un disco: lo eligen por su título.", "Cómo funciona un disco")}
      ${discos.length === 0 ? `<div class="empty-list">Todavía no hay discos.</div>` : ""}
      ${discos
        .map((d, i) => {
          const p = `${b}.discos.${i}`;
          const pl = d.plataformas || {};
          const otras = [pl.spotify, pl.apple, pl.deezer].filter(Boolean).length;
          return foldItem({
            kind: "disco",
            list: `${b}.discos`,
            i,
            body: `<div class="photo-layout">
          ${imageField("Portada", `${p}.cover`, { max: 1200, square: true, hint: "Cuadrada, de 1000 px o más." })}
          <div class="stack">
            ${field("Título del disco", `${p}.titulo`)}
            ${field("Año", `${p}.año`, { placeholder: "2023", hint: "Define el orden en la web." })}
            ${field("Enlace de YouTube (reproductor)", `${p}.plataformas.youtube`, { type: "url", placeholder: "https://www.youtube.com/watch?v=…", hint: "Sin este enlace no hay reproductor." })}
            ${textarea("Canciones con tiempos (opcional)", `${p}.canciones`, { rows: 5, hint: "Una por línea, con el tiempo al inicio: 0:00 Intro. Puedes pegar los capítulos de la descripción del video." })}
            ${more(p, "Otras plataformas (Spotify, Apple Music, Deezer)", `${field("Enlace de Spotify", `${p}.plataformas.spotify`, { type: "url", placeholder: "https://open.spotify.com/…" })}
            <div class="grid2">
              ${field("Apple Music", `${p}.plataformas.apple`, { type: "url", placeholder: "https://music.apple.com/…" })}
              ${field("Deezer", `${p}.plataformas.deezer`, { type: "url", placeholder: "https://www.deezer.com/…" })}
            </div>`, otras)}
          </div>
        </div>`,
          });
        })
        .join("")}
    </section>`;
  }

  function viewEventos() {
    const b = "sections.eventos";
    const list = get(`${b}.eventos`) || [];
    return `
    <h2>Eventos</h2>
    ${intro("Los conciertos de la banda. Cada evento necesita su fecha: con ella se muestra como próximo o pasa solo a “Eventos anteriores”.")}
    ${sectionSettings("eventos")}
    <section class="card">
      <div class="card-head">
        <h3>Eventos (${list.length})</h3>
        <button type="button" class="btn primary" data-action="add-evento">Nuevo evento</button>
      </div>
      ${help(`Los próximos se muestran grandes. Los que ya pasaron se guardan solos en “Eventos anteriores”, un cuadro desplegable al final de la sección. La web se actualiza sola cada día, así que un evento pasa a “anteriores” sin que hagas nada. Si un evento tiene “Enlace de entradas” (en “Enlace de entradas” de cada evento), muestra el botón “Comprar boletos”, que abre ese enlace; si no, dice “Próximamente”.`, "Cómo funcionan los eventos")}
      ${list.length === 0 ? `<div class="empty-list">Todavía no hay eventos.</div>` : ""}
      ${list
        .map((e, i) => {
          const p = `${b}.eventos.${i}`;
          return foldItem({
            kind: "evento",
            list: `${b}.eventos`,
            i,
            body: `<div class="photo-layout">
          ${imageField("Flyer", `${p}.flyer`, { hint: "Se ve grande en la web y se amplía al tocarlo." })}
          <div class="stack">
            <label class="field">Fecha
              <input type="date" data-bind="${p}" data-kind="event-date" value="${esc(e.fecha_iso || "")}" />
            </label>
            ${field("Lugar", `${p}.lugar`, { placeholder: "Ciudad o recinto" })}
            ${more(p, "Enlace de entradas", field("Enlace de entradas (opcional)", `${p}.link`, { type: "url", placeholder: "https://…", hint: "Si lo pones, aparece “Comprar boletos”. Si no, dice “Próximamente”." }), e.link ? 1 : 0)}
          </div>
        </div>`,
          });
        })
        .join("")}
    </section>`;
  }

  function viewNoticias() {
    const b = "sections.noticias";
    const list = get(`${b}.noticias`) || [];
    list.forEach((n) => {
      if (n.destino === undefined && (n.link || "").trim()) n.destino = "enlace"; // noticias antiguas: sin marcar cambios
    });
    const discos = (get("sections.discografia.discos") || []).map((d) => (d.titulo || "").trim()).filter(Boolean);
    return `
    <h2>Noticias</h2>
    ${intro("Anuncios, lanzamientos y novedades en un carrusel. Cada noticia puede llevar a una sección de la web (por ejemplo, abrir un disco) o a un enlace externo.")}
    ${sectionSettings("noticias")}
    <section class="card">
      <div class="card-head">
        <h3>Noticias (${list.length})</h3>
        <button type="button" class="btn primary" data-action="add-noticia">Nueva noticia</button>
      </div>
      ${help(`Se muestran en un carrusel que avanza solo, de la más nueva a la más antigua según su fecha (máximo 12). Quien visita puede moverlo con las flechas, los puntos o deslizando. Con 1 noticia se ve fija; con 2 o 3 ocupan todo el ancho y rotan; con más, se ven varias a la vez. Si una noticia tiene “Mostrar hasta”, se oculta sola después de ese día. Si no queda ninguna visible, la sección no aparece en la web.<br><br><strong>Al hacer clic</strong> una noticia puede llevar a una sección de la página (por ejemplo, a Discografía y abrir justo el disco que se lanzó, o a Próximos eventos) o abrir un enlace externo (por ejemplo, la publicación oficial de un evento).`, "Cómo funcionan las noticias")}
      ${list.length === 0 ? `<div class="empty-list">Todavía no hay noticias.</div>` : ""}
      ${list
        .map((n, i) => {
          const p = `${b}.noticias.${i}`;
          const d = newsDest(n);
          const extra = [n.etiqueta, n.boton, n.hasta_iso].filter(Boolean).length;
          const secOk = (s) => state.sections[s] && state.sections[s].visible !== false;
          let destino = "";
          if (d === "seccion") {
            const discoActual = (n.disco || "").trim();
            const opcionesDisco = [["", "Solo ir a la sección"], ...discos.map((x) => [x, x])];
            if (discoActual && !discos.includes(discoActual)) opcionesDisco.push([discoActual, `${discoActual} (ya no existe)`]);
            destino = `${select("Sección", `${p}.seccion`, [["", "Elige una sección…"], ...NEWS_SECTIONS])}
            ${n.seccion === "discografia" ? select("Abrir este disco", `${p}.disco`, opcionesDisco) : ""}
            ${!n.seccion ? `<p class="note warn">Elige a qué sección lleva. Mientras tanto, la noticia no tiene enlace.</p>` : !secOk(n.seccion) ? `<p class="note warn">Esa sección está oculta o no existe, así que la noticia se mostrará sin enlace.</p>` : n.seccion === "discografia" && n.disco && !discos.includes((n.disco || "").trim()) ? `<p class="note warn">Ese disco ya no existe. La noticia llevará solo a la sección.</p>` : ""}`;
          } else if (d === "enlace") {
            destino = `${field("Dirección del enlace", `${p}.link`, { type: "url", placeholder: "https://…", hint: "Se abre en otra pestaña. Por ejemplo, la publicación oficial del evento." })}
            ${!(n.link || "").trim() ? `<p class="note warn">Falta la dirección. Mientras tanto, la noticia no tiene enlace.</p>` : ""}`;
          }
          const botonHint = d === "seccion" ? "Si lo dejas vacío dice: Escuchar, Ver eventos, Ver fotos o Conocer la historia, según la sección." : "Si lo dejas vacío dice: Leer más.";
          return foldItem({
            kind: "noticia",
            list: `${b}.noticias`,
            i,
            body: `<div class="photo-layout">
          ${imageField("Imagen (opcional)", `${p}.imagen`, { max: 1400, hint: "Mejor en horizontal (16:9)." })}
          <div class="stack">
            ${field("Título", `${p}.titulo`, { placeholder: "Nuevo show en Iquique" })}
            ${field("Fecha", `${p}.fecha_iso`, { type: "date", hint: "La más nueva va primero." })}
            ${textarea("Texto", `${p}.texto`, { rows: 4, hint: "Corto: en la web se ven unas 4 líneas." })}
            ${select("Al hacer clic en la noticia", `${p}.destino`, [["", "No hace nada"], ["seccion", "Llevar a una sección de la web"], ["enlace", "Abrir un enlace externo"]])}
            ${destino}
            ${more(p, "Etiqueta, texto del botón y fecha de término", `${field("Etiqueta (opcional)", `${p}.etiqueta`, { placeholder: "Show, Lanzamiento, Prensa…" })}
            ${d ? field("Texto del botón (opcional)", `${p}.boton`, { placeholder: d === "seccion" ? "Escuchar" : "Leer más", hint: botonHint }) : ""}
            ${field("Mostrar hasta (opcional)", `${p}.hasta_iso`, { type: "date", hint: "Después de ese día se oculta sola." })}`, extra)}
          </div>
        </div>`,
          });
        })
        .join("")}
    </section>`;
  }

  // Cuenta las líneas con formato "0:00 Nombre" (mismo formato que usa la web)
  const contarTiempos = (texto) =>
    String(texto || "")
      .split(/\r?\n/)
      .map((l) => l.replace(/^\s*\[([^\]]+)\]\([^)]*\)/, "$1"))
      .filter((l) => /^\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\s*[-–—.)]?\s*(.+?)\s*$/.test(l)).length;

  // Tiempos de las canciones: "1:23", "83", "1h2m3s" o "1:02:03". Vacío = sin límite; NaN = no se entiende.
  function parseTime(v) {
    v = String(v ?? "").trim().toLowerCase();
    if (!v) return null;
    if (/^\d+$/.test(v)) return Number(v);
    let m = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(v);
    if (m) return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(v);
    if (m && (m[1] || m[2] || m[3])) return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
    return NaN;
  }
  const ytId = (url) => String(url || "").match(/(?:youtube\.com\/watch\?(?:[^#]*&)?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/|youtube\.com\/live\/)([a-zA-Z0-9_-]{11})/)?.[1] || "";
  function ytThumbHtml(t) {
    const id = ytId(t.youtube);
    if (!t.youtube) return "";
    if (!id) return `<div class="note warn">Ese enlace no parece de un video de YouTube. Pega la dirección del video (por ejemplo https://www.youtube.com/watch?v=…).</div>`;
    const s = parseTime(t.inicio);
    const open = `https://www.youtube.com/watch?v=${id}${s ? `&t=${s}s` : ""}`;
    return `<div class="yt-thumb"><img src="https://i.ytimg.com/vi/${id}/mqdefault.jpg" alt="" loading="lazy" /><a href="${esc(open)}" target="_blank" rel="noopener">Abrir en YouTube${s ? " en ese minuto" : ""} ↗</a></div>`;
  }
  function timeWarnHtml(t) {
    const a = parseTime(t.inicio);
    const b = parseTime(t.fin);
    if (Number.isNaN(a) || Number.isNaN(b)) return `<div class="note warn">No entendí un tiempo. Escríbelo como minutos:segundos, por ejemplo 1:23.</div>`;
    if (a != null && b != null && b <= a) return `<div class="note warn">“Hasta” tiene que ser mayor que “Desde”; si no, se ignora.</div>`;
    return "";
  }
  async function autoTitle(base) {
    const url = get(`${base}.youtube`);
    if (!ytId(url) || (get(`${base}.titulo`) || "").trim()) return;
    try {
      const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`);
      if (!r.ok) return;
      const j = await r.json();
      if (j && j.title && !(get(`${base}.titulo`) || "").trim()) {
        set(`${base}.titulo`, String(j.title).slice(0, 120));
        const inp = document.querySelector(`input[data-bind="${base}.titulo"]`);
        if (inp) inp.value = String(j.title).slice(0, 120);
      }
    } catch (_) {
      /* sin conexión o sin permiso: el nombre se escribe a mano */
    }
  }
  function refreshTrackHints(base) {
    const t = get(base) || {};
    const th = document.querySelector(`[data-yt-thumb="${base}"]`);
    if (th) th.innerHTML = ytThumbHtml(t);
    const w = document.querySelector(`[data-time-warn="${base}"]`);
    if (w) w.innerHTML = timeWarnHtml(t);
  }

  function musicaCards() {
    const b = "sections.musica";
    const tracks = get(`${b}.tracks`) || [];
    const player = `${help("Es un reproductor pequeño, arriba a la izquierda de la web. Las canciones suenan en orden y vuelven a empezar al terminar. Los navegadores no permiten sonido automático hasta que la persona toca o hace clic en la página: si no puede sonar al entrar, empieza con el primer toque. Quien visita puede subir o bajar el volumen con el control del reproductor; “Volumen inicial” es solo el punto de partida.", "Cómo funciona la música")}
      ${checkbox("Mostrar el reproductor en la web", `${b}.visible`)}
      ${checkbox("Empezar a sonar al entrar", `${b}.autoplay`)}
      ${select("Volumen inicial", `${b}.volumen`, [["25", "Bajo"], ["50", "Medio"], ["75", "Alto"], ["100", "Máximo"]])}`;
    return block("musica", "Música de la web", `${player}
    <div class="subblock">
      <div class="card-head">
        <h4>Canciones (${tracks.length})</h4>
        <button type="button" class="btn primary" data-action="add-track">Agregar canción</button>
      </div>
      ${help(`Cada canción puede ser un archivo MP3 o M4A (hasta ${MAX_AUDIO_MB} MB; un MP3 a 128–192 kbps pesa unos 3 a 6 MB) o un video de YouTube: con YouTube no subes nada, pegas la dirección. Si un video no permite insertarse en otras páginas, esa canción se salta sola. Usa solo música de la banda o que tengas permiso de usar.`, "Sobre los archivos y YouTube")}
      ${tracks.length === 0 ? `<div class="empty-list">Sin canciones: el reproductor no se muestra.</div>` : ""}
      ${tracks
        .map((t, i) => {
          const p = `${b}.tracks.${i}`;
          const yt = t.tipo === "youtube";
          const varias = !!contarTiempos(t.canciones);
          const conTiempos = [t.inicio, t.fin, t.canciones].filter(Boolean).length;
          return foldItem({
            kind: "track",
            list: `${b}.tracks`,
            i,
            actions: moveOnly(`${b}.tracks`, i, tracks.length),
            body: `${select("Origen", `${p}.tipo`, [["audio", "Archivo MP3 o M4A"], ["youtube", "Video de YouTube"]])}
        ${field("Nombre que se muestra", `${p}.titulo`, { placeholder: "Letal - Nombre de la canción", hint: varias ? "Si abajo pones canciones con tiempos, se muestran sus nombres en vez de este." : "" })}
        ${
          yt
            ? `${field("Enlace de YouTube", `${p}.youtube`, { type: "url", placeholder: "https://www.youtube.com/watch?v=…", hint: "Pega la dirección del video." })}
        <div data-yt-thumb="${p}">${ytThumbHtml(t)}</div>`
            : `<div class="img-field">
          <span class="label">Archivo</span>
          ${t.src ? `<audio class="audio-preview" src="${esc(previewSrc(t.src))}" controls preload="none" style="width:100%"></audio>` : `<div class="preview empty">Sin archivo</div>`}
          ${sizeHtml(t.src, "audio")}
          <div class="row"><button type="button" class="btn small" data-action="upload-audio" data-path="${p}">${t.src ? "Cambiar archivo" : "Subir canción"}</button></div>
        </div>`
        }
        <div data-time-warn="${p}">${timeWarnHtml(t)}</div>
        ${more(p, "Desde, hasta y varias canciones en un archivo", `<div class="grid2">
          ${field("Desde (opcional)", `${p}.inicio`, { placeholder: "0:45", hint: varias ? "Se ignora si pones canciones con tiempos." : "Vacío = desde el principio." })}
          ${field("Hasta (opcional)", `${p}.fin`, { placeholder: "3:10", hint: varias ? "Limita dónde termina la última canción." : "Vacío = hasta el final." })}
        </div>
        <details class="help" ${t.canciones ? "open" : ""}>
          <summary>Varias canciones en un solo archivo${contarTiempos(t.canciones) ? ` · ${contarTiempos(t.canciones)} canciones` : ""}</summary>
          <div style="padding:0 12px 12px;display:grid;gap:8px">
            <p class="muted" style="padding:0">Si subiste un disco o una mezcla completa en un solo archivo, anota dónde empieza cada canción: una por línea, con el tiempo al inicio. Cada línea será una canción del reproductor. Puedes pegar tal cual los capítulos de un video de YouTube.</p>
            ${textarea("Canciones con tiempos", `${p}.canciones`, { rows: 6, hint: "Ejemplo: 0:00 Intro, 3:45 Segunda canción, 1:02:10 Tercera." })}
            ${t.canciones && !contarTiempos(t.canciones) ? `<p class="note warn">No se reconoció ninguna línea. Cada una debe empezar con el tiempo, como “0:00 Nombre”.</p>` : ""}
          </div>
        </details>`, conTiempos)}`,
          });
        })
        .join("")}
    </div>`, true);
  }

  function viewBiografia() {
    const b = "sections.biografia";
    const hitos = get(`${b}.hitos`) || [];
    return `
    <h2>Biografía</h2>
    ${intro("La historia de la banda: una línea de tiempo, una frase destacada, el texto completo y una foto.")}
    ${sectionSettings("biografia")}
    <section class="card">
      <div class="card-head">
        <h3>Línea de tiempo (${hitos.length})</h3>
        <button type="button" class="btn primary" data-action="add-hito">Agregar hito</button>
      </div>
      ${help("Los hitos aparecen arriba de la biografía, en una línea con el año en grande. Funcionan mejor entre 3 y 5, con el texto corto. Ejemplo: 2016 · Nace en Iquique. Usa las flechas para ordenarlos.", "Cómo funciona la línea de tiempo")}
      ${hitos.length === 0 ? `<div class="empty-list">Sin hitos: la línea de tiempo no se muestra.</div>` : ""}
      ${hitos.map((h, i) => `
      <div class="item">
        <div class="item-head"><strong>${esc(h.anio || "Año")} ${h.texto ? "· " + esc(h.texto) : ""}</strong><div class="item-actions">${moveButtons(`${b}.hitos`, i, hitos.length)}</div></div>
        <div class="grid2">
          ${field("Año", `${b}.hitos.${i}.anio`, { placeholder: "2019" })}
          ${field("Texto corto", `${b}.hitos.${i}.texto`, { placeholder: "Debut en Bolivia" })}
        </div>
      </div>`).join("")}
    </section>
    <section class="card">
      <h3>Texto</h3>
      ${textarea("Frase destacada (opcional)", `${b}.destacado`, { rows: 3, hint: "Una o dos líneas que salen grandes sobre el texto. Resume quiénes son." })}
      ${textarea("Biografía completa", `${b}.body`, { rows: 16, hint: "Deja una línea en blanco entre párrafos. Revisa que esté al día (por ejemplo, los lanzamientos)." })}
    </section>
    <section class="card">
      <h3>Foto</h3>
      <p class="muted">Se amplía al tocarla. En el celular aparece antes del texto.</p>
      ${imageField("Foto de la biografía", `${b}.imagen`, { max: 1800 })}
      ${field("Texto bajo la foto", `${b}.imagen_titulo`, { placeholder: "LETAL en concierto, 2024" })}
      ${select("Posición de la foto", `${b}.imagen_posicion`, [["derecha", "A la derecha del texto"], ["izquierda", "A la izquierda del texto"], ["centro", "Arriba, centrada"], ["abajo", "Debajo del texto"]])}
    </section>`;
  }

  function viewContacto() {
    const b = "sections.contacto";
    const redes = get(`${b}.contacto`) || [];
    const directo = get(`${b}.contacto_directo`) || [];
    return `
    <h2>Redes y correo</h2>
    ${intro("Los íconos de redes sociales y el correo que aparecen en el costado de la web.")}
    <section class="card">
      ${help(`Estos datos aparecen como íconos redondos en el costado derecho de la web (y bajo el logo en el celular). No hay una sección “Contacto” aparte: el ícono del sobre abre el correo de abajo.`, "Cómo se muestran las redes")}
    </section>
    <datalist id="redes">${["Instagram", "Facebook", "YouTube", "Spotify", "TikTok", "X", "Apple Music", "Bandcamp", "SoundCloud", "Deezer", "WhatsApp"].map((r) => `<option value="${r}">`).join("")}</datalist>
    <section class="card">
      <div class="card-head"><h3>Redes sociales</h3><button type="button" class="btn primary" data-action="add-red">Agregar red</button></div>
      <p class="muted">El orden de esta lista es el orden de los íconos. El ícono se elige solo según el nombre o el enlace.</p>
      ${redes.length === 0 ? `<div class="empty-list">No hay redes.</div>` : ""}
      ${redes.map((r, i) => `
      <div class="item">
        <div class="item-head"><strong>${esc(r.tipo || `Red ${i + 1}`)}</strong><div class="item-actions">${moveButtons(`${b}.contacto`, i, redes.length)}</div></div>
        <div class="grid2">
          <label class="field">Red
            <input type="text" list="redes" data-bind="${b}.contacto.${i}.tipo" value="${esc(r.tipo || "")}" placeholder="Instagram" autocomplete="off" />
          </label>
          ${field("Enlace", `${b}.contacto.${i}.link`, { type: "url", placeholder: "https://…" })}
        </div>
      </div>`).join("")}
    </section>
    <section class="card">
      <div class="card-head"><h3>Correo de contacto</h3><button type="button" class="btn primary" data-action="add-directo">Agregar correo</button></div>
      <p class="muted">El ícono del sobre abre un correo a la primera dirección de esta lista.</p>
      ${directo.length === 0 ? `<div class="empty-list">No hay correo: el ícono del sobre no aparece.</div>` : ""}
      ${directo.map((r, i) => `
      <div class="item">
        <div class="item-head"><strong>${esc(r.valor || `Correo ${i + 1}`)}</strong><div class="item-actions">${moveButtons(`${b}.contacto_directo`, i, directo.length)}</div></div>
        <div class="grid2">
          ${field("Nombre", `${b}.contacto_directo.${i}.tipo`, { placeholder: "Email" })}
          ${field("Correo", `${b}.contacto_directo.${i}.valor`, { type: "email", placeholder: "correo@ejemplo.com" })}
        </div>
      </div>`).join("")}
    </section>`;
  }

  function sortedSections() {
    // “Contacto” ya no es una sección de la página (sus datos van en los íconos), así que no se ordena.
    return SECTIONS.filter((s) => s.type !== "contacto" && s.type !== "musica")
      .map((s) => ({ ...s, doc: state.sections[s.type] }))
      .filter((s) => s.doc)
      .sort((a, b) => Number(a.doc.order ?? 999) - Number(b.doc.order ?? 999));
  }

  function viewOrden() {
    const list = sortedSections();
    return `
    <h2>Orden de secciones</h2>
    ${intro("En qué orden aparecen las secciones debajo de la portada, y cuáles se muestran.")}
    <section class="card">
      ${help("Sube o baja una sección con las flechas. Los puntos de la barra lateral de la web siguen este mismo orden. Desmarca “Mostrar en la web” para ocultar una sección sin borrar su contenido: cuando la vuelvas a marcar, reaparece como estaba.", "Cómo funciona")}
      ${list.map((s, i) => `
      <div class="item">
        <div class="item-head"><strong>${i + 1}. ${esc(s.doc.title || s.label)}</strong>
          <div class="item-actions">
            <button type="button" class="btn small" data-action="order-move" data-type="${s.type}" data-dir="-1" ${i === 0 ? "disabled" : ""} aria-label="Subir">↑</button>
            <button type="button" class="btn small" data-action="order-move" data-type="${s.type}" data-dir="1" ${i === list.length - 1 ? "disabled" : ""} aria-label="Bajar">↓</button>
          </div></div>
        ${checkbox("Mostrar en la web", `sections.${s.type}.visible`)}
      </div>`).join("")}
    </section>`;
  }

  const VIEWS = {
    portada: viewPortada,
    noticias: viewNoticias,
    galeria: viewGaleria,
    discografia: viewDiscografia,
    eventos: viewEventos,
    biografia: viewBiografia,
    contacto: viewContacto,
    orden: viewOrden,
  };

  /* ------------------------------ Render ------------------------------ */
  function statusPill() {
    const s = state.status;
    if (!s || !s.configured) return `<span class="pill warn" id="pill">Publicación no configurada</span>`;
    if (s.error) return `<span class="pill err" id="pill">No se pudo ver el estado</span>`;
    if (!s.run) return `<span class="pill" id="pill">Sin publicaciones</span>`;
    if (s.run.status !== "completed") return `<span class="pill warn" id="pill">Publicando… (1–2 min)</span>`;
    if (s.run.conclusion === "success") return `<span class="pill ok" id="pill">Web al día</span>`;
    return `<span class="pill err" id="pill">La última publicación falló</span>`;
  }

  function render() {
    const y = window.scrollY;
    const view = VIEWS[state.tab] || viewPortada;
    $app.innerHTML = `
    <div class="head">
    <header class="topbar">
      <span class="brand">LETAL · PANEL</span>
      <div class="topbar-right">
        ${statusPill()}
        ${state.me && state.me.siteUrl ? `<a class="btn small viewsite" href="${esc(state.me.siteUrl)}" target="_blank" rel="noopener">Ver la web ↗</a>` : ""}
        <button type="button" class="btn primary" data-action="publish">Publicar cambios</button>
      </div>
    </header>
    <nav class="tabs" aria-label="Secciones del panel">
      ${TABS.map((t) => `<button type="button" class="tab" data-action="tab" data-tab="${t.id}" ${t.id === state.tab ? 'aria-current="page"' : ""}>${esc(t.label)}${tabDirty(t.id) ? '<span class="dot" title="Cambios sin guardar"></span>' : ""}</button>`).join("")}
    </nav>
    </div>
    <main>${view()}</main>
    <div class="savebar">
      <span class="msg" id="savemsg"></span>
      <button type="button" class="btn primary" data-action="save" id="savebtn">Guardar cambios</button>
    </div>`;
    updateSaveBar();
    updatePublishButton();
    const cur = $app.querySelector('.tab[aria-current="page"]');
    if (cur) {
      const nav = cur.parentElement;
      nav.scrollLeft = cur.offsetLeft - (nav.clientWidth - cur.offsetWidth) / 2;
    }
    window.scrollTo(0, y);
    fillSizes();
    if (state.focusNew) {
      const { list, i } = state.focusNew;
      state.focusNew = null;
      const d = $app.querySelector(`details.fold[data-list="${list}"][data-i="${i}"]`);
      if (d) {
        d.scrollIntoView({ behavior: "smooth", block: "start" });
        d.querySelector('input[type="text"], input[type="url"], textarea')?.focus({ preventScroll: true });
      }
    }
  }

  function tabDirty(id) {
    if (id === "portada") return state.dirty.has("hero") || state.dirty.has("section:musica");
    if (id === "orden") return false;
    return state.dirty.has(`section:${id}`);
  }
  function updateTabDots() {
    document.querySelectorAll(".tab").forEach((el) => {
      const id = el.dataset.tab;
      const dot = el.querySelector(".dot");
      if (tabDirty(id) && !dot) el.insertAdjacentHTML("beforeend", '<span class="dot" title="Cambios sin guardar"></span>');
      if (!tabDirty(id) && dot) dot.remove();
    });
  }
  function updateSaveBar() {
    const msg = document.getElementById("savemsg");
    const btn = document.getElementById("savebtn");
    if (!msg || !btn) return;
    const n = state.dirty.size;
    if (n) {
      msg.textContent = n === 1 ? "Tienes 1 sección con cambios sin guardar." : `Tienes ${n} secciones con cambios sin guardar.`;
    } else if (state.unpublished) {
      msg.textContent = "Guardado. Falta publicar para verlo en la web.";
    } else {
      msg.textContent = "Todo guardado.";
    }
    msg.className = `msg ${n ? "dirty" : state.unpublished ? "pending" : ""}`;
    btn.disabled = !n || state.busy;
    btn.textContent = state.busy ? "Guardando…" : "Guardar cambios";
    document.title = `${n ? "● " : ""}Panel de LETAL`;
    updatePublishButton();
  }

  /* ------------------------------ Acciones ------------------------------ */
  function cleanDoc(doc) {
    // Elimina fondos incompletos para no guardar datos vacíos.
    const d = JSON.parse(JSON.stringify(doc));
    if (d.background && (!d.background.type || d.background.type === "none")) {
      d.background = { type: "none", src: "", opacity: d.background.opacity ?? 0.5 };
    }
    return d;
  }

  async function saveAll() {
    if (!state.dirty.size) return true;
    state.busy = true;
    updateSaveBar();
    try {
      for (const key of [...state.dirty]) {
        const doc = key === "hero" ? state.hero : state.sections[key.slice("section:".length)];
        await api(`/api/admin/content/${encodeURIComponent(key)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(key === "hero" ? doc : cleanDoc(doc)),
        });
        state.dirty.delete(key);
      }
      state.unpublished = true;
      toast("Cambios guardados. Toca “Publicar cambios” para verlos en la web.");
      return true;
    } catch (err) {
      toast(`No se pudo guardar: ${err.message}`, "err", 8000);
      return false;
    } finally {
      state.busy = false;
      render();
    }
  }

  // Bloqueo del botón: 60 s tras publicar (el Worker aplica el mismo límite).
  const PUBLISH_LOCK_MS = 60000;
  let lockUntil = 0;
  let lockTimer = null;
  let publishing = false;

  function lockSeconds() {
    return Math.max(0, Math.ceil((lockUntil - Date.now()) / 1000));
  }

  function updatePublishButton() {
    const btn = document.querySelector('[data-action="publish"]');
    if (!btn) return;
    const left = lockSeconds();
    btn.disabled = left > 0 || publishing;
    btn.textContent = left > 0 ? `Publicado · espera ${left} s` : state.dirty.size ? "Guardar y publicar" : "Publicar cambios";
    btn.classList.toggle("attention", left === 0 && !publishing && !state.dirty.size && !!state.unpublished);
  }

  function startLock(ms) {
    lockUntil = Date.now() + ms;
    clearInterval(lockTimer);
    updatePublishButton();
    lockTimer = setInterval(() => {
      updatePublishButton();
      if (lockSeconds() <= 0) clearInterval(lockTimer);
    }, 1000);
  }

  async function publish() {
    if (publishing || lockSeconds() > 0) return;
    publishing = true;
    updatePublishButton();
    try {
      await publishInner();
    } finally {
      publishing = false;
      updatePublishButton();
    }
  }

  async function publishInner() {
    if (state.dirty.size && !(await saveAll())) return;
    try {
      const res = await api("/api/admin/publish", { method: "POST" });
      if (res && res.local) {
        state.unpublished = false;
        toast("Guardado. En modo local el sitio ya se actualiza: recarga localhost:4321.", "ok", 6000);
        return;
      }
      state.unpublished = false;
      startLock(PUBLISH_LOCK_MS);
      toast("Publicando… la web se actualizará en 1 o 2 minutos.");
      await refreshStatus();
      pollStatus();
    } catch (err) {
      if (err.status === 429) startLock(PUBLISH_LOCK_MS);
      toast(err.message, "err", 8000);
    }
  }

  async function refreshStatus() {
    try {
      state.status = await api("/api/admin/status");
    } catch (_) {
      state.status = { configured: true, error: true };
    }
    const pill = document.getElementById("pill");
    if (pill) pill.outerHTML = statusPill();
    const left = Number(state.status && state.status.cooldown) || 0;
    if (left > lockSeconds()) startLock(left * 1000);
  }
  let polling = null;
  function pollStatus() {
    clearInterval(polling);
    let tries = 0;
    polling = setInterval(async () => {
      tries++;
      await refreshStatus();
      const run = state.status && state.status.run;
      if ((run && run.status === "completed") || tries > 40) {
        clearInterval(polling);
        if (run && run.status === "completed") {
          toast(run.conclusion === "success" ? "¡Listo! La web ya está actualizada." : "La publicación falló. Avísale a quien mantiene la web.", run.conclusion === "success" ? "ok" : "err", 8000);
        }
      }
    }, 8000);
  }

  function ensureSection(type) {
    if (!state.sections[type]) {
      // Las noticias van primero (arriba de todo); el resto, al final. Se puede cambiar en "Orden de secciones".
      const order = type === "noticias" || type === "musica" ? 0 : Math.max(0, ...Object.values(state.sections).map((s) => Number(s.order) || 0)) + 1;
      state.sections[type] = { section_type: type, order, visible: true, background: { type: "none", src: "", opacity: 0.5 }, ...structuredClone(DEFAULTS[type]) };
    }
    const s = state.sections[type];
    s.section_type = type;
    if (!s.background) s.background = { type: "none", src: "", opacity: 0.5 };
    if (s.visible === undefined) s.visible = true;
    return s;
  }

  function eventDateText(iso) {
    const [y, m, d] = iso.split("-");
    return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
  }

  // Un elemento recién agregado aparece abierto, a la vista y con el cursor en su primer campo
  function openNew(list, i) {
    state.open[list] = i;
    state.more = {};
    state.focusNew = { list, i };
  }

  async function handleAction(el) {
    const a = el.dataset.action;
    const path = el.dataset.path;
    const i = Number(el.dataset.i);

    if (a === "tab") {
      state.tab = el.dataset.tab;
      render();
      window.scrollTo(0, 0);
      return;
    }
    if (a === "save") return void (await saveAll());
    if (a === "publish") return void (await publish());

    if (a === "upload-image") {
      const url = await uploadImageFor(Number(el.dataset.max) || 1600);
      if (url) {
        set(path, url);
        render();
        toast("Imagen subida.");
      }
      return;
    }
    if (a === "upload-video") {
      const url = await uploadVideoFor();
      if (url) {
        set(path, url);
        render();
        toast("Video subido.");
      }
      return;
    }
    if (a === "upload-bg") {
      const [file] = await pickFiles("image/*,video/mp4,video/webm");
      if (!file) return;
      const isVid = file.type.startsWith("video/");
      if (!isVid && !file.type.startsWith("image/")) throw new Error("Sube una imagen o un video (MP4 o WebM).");
      const url = isVid ? await uploadVideoFor(file) : await uploadImageFor(2000, file);
      if (url) {
        set(`${path}.src`, url);
        set(`${path}.type`, isVid ? "video" : "image");
        if (get(`${path}.opacity`) == null) set(`${path}.opacity`, 0.5);
        render();
        toast(isVid ? "Video de fondo subido." : "Imagen de fondo subida.");
      }
      return;
    }
    if (a === "clear-bg") {
      set(`${path}.src`, "");
      set(`${path}.type`, "none");
      render();
      return;
    }
    if (a === "clear") {
      set(path, "");
      render();
      return;
    }
    if (a === "remove") {
      // Se borra al instante y se ofrece "Deshacer" unos segundos (más cómodo que un cuadro de confirmación).
      const list = get(path);
      const [removed] = list.splice(i, 1);
      delete state.open[path];
      state.more = {};
      markDirty(path);
      render();
      toast("Elemento borrado.", "warn", 9000, {
        label: "Deshacer",
        run: () => {
          const l = get(path);
          l.splice(Math.min(i, l.length), 0, removed);
          markDirty(path);
          render();
        },
      });
      return;
    }
    if (a === "move") {
      const list = get(path);
      const j = i + Number(el.dataset.dir);
      if (j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      state.open[path] = j; // el elemento movido sigue abierto
      state.more = {};
      markDirty(path);
      render();
      return;
    }
    if (a === "order-move") {
      const list = sortedSections();
      const idx = list.findIndex((s) => s.type === el.dataset.type);
      const j = idx + Number(el.dataset.dir);
      if (j < 0 || j >= list.length) return;
      [list[idx], list[j]] = [list[j], list[idx]];
      list.forEach((s, n) => {
        s.doc.order = n + 1;
        state.dirty.add(`section:${s.type}`);
      });
      render();
      return;
    }

    if (a === "add-photos") {
      const files = await pickFiles("image/*", true);
      if (!files.length) return;
      const s = ensureSection("galeria");
      s.images = s.images || [];
      const up = state.gal.up;
      const cat = (photoCats().get(norm(up.cat)) || uniqueLabels(PHOTO_CATEGORIES).get(norm(up.cat)) || up.cat || "").trim();
      const album = (photoAlbums().get(norm(up.album)) || up.album || "").trim();
      const date = up.date ? `${up.date}T12:00:00.000Z` : new Date().toISOString();
      let ok = 0;
      for (const [n, file] of files.entries()) {
        toast(`Subiendo foto ${n + 1} de ${files.length}…`, "warn", 3000);
        try {
          const blob = await compressImage(file, 1600);
          const url = await uploadBlob(blob, "image");
          s.images.unshift({ image: url, title: "", description: "", date, category: cat, album });
          ok++;
        } catch (err) {
          toast(`${file.name}: ${err.message}`, "err", 8000);
        }
      }
      if (ok) {
        state.dirty.add("section:galeria");
        state.gal.q = "";
        state.gal.cat = "";
        state.gal.album = "";
        state.gal.open = null;
        toast(`${ok} foto${ok > 1 ? "s" : ""} subida${ok > 1 ? "s" : ""}. Agrega los títulos y guarda.`);
      }
      render();
      return;
    }
    if (a === "gal-toggle") {
      state.gal.open = state.gal.open === i ? null : i;
      galRefresh();
      return;
    }
    if (a === "gal-more") {
      state.gal.limit += 40;
      galRefresh();
      return;
    }
    if (a === "gal-remove") {
      if (!confirm("¿Seguro que quieres borrar esta foto de la galería? Esta acción no se puede deshacer.")) return;
      photoList().splice(i, 1);
      state.gal.open = null;
      markDirty("sections.galeria.images");
      render();
      return;
    }
    if (a === "add-disco") {
      const s = ensureSection("discografia");
      s.discos = s.discos || [];
      s.discos.unshift({ titulo: "", año: String(new Date().getFullYear()), cover: "", canciones: "", plataformas: { spotify: "", youtube: "" } });
      openNew("sections.discografia.discos", 0);
      state.dirty.add("section:discografia");
      render();
      return;
    }
    if (a === "add-hito") {
      const s = ensureSection("biografia");
      s.hitos = s.hitos || [];
      s.hitos.push({ anio: "", texto: "" });
      state.dirty.add("section:biografia");
      render();
      return;
    }
    if (a === "add-track") {
      const s = ensureSection("musica");
      s.tracks = s.tracks || [];
      s.tracks.push({ tipo: "audio", titulo: "", src: "", youtube: "", inicio: "", fin: "", canciones: "" });
      openNew("sections.musica.tracks", s.tracks.length - 1);
      state.dirty.add("section:musica");
      render();
      return;
    }
    if (a === "upload-audio") {
      const r = await uploadAudioFor();
      if (r) {
        set(`${path}.src`, r.url);
        if (!(get(`${path}.titulo`) || "").trim()) set(`${path}.titulo`, r.name);
        render();
        toast("Canción subida. Recuerda guardar los cambios.");
      }
      return;
    }
    if (a === "add-noticia") {
      const s = ensureSection("noticias");
      s.noticias = s.noticias || [];
      s.noticias.unshift({ fecha_iso: new Date().toISOString().slice(0, 10), titulo: "", texto: "", imagen: "", link: "", etiqueta: "", hasta_iso: "", destino: "", seccion: "", disco: "", boton: "" });
      openNew("sections.noticias.noticias", 0);
      state.dirty.add("section:noticias");
      render();
      return;
    }
    if (a === "add-evento") {
      const s = ensureSection("eventos");
      s.eventos = s.eventos || [];
      s.eventos.unshift({ fecha: "", fecha_iso: "", lugar: "", flyer: "", link: "" });
      openNew("sections.eventos.eventos", 0);
      state.dirty.add("section:eventos");
      render();
      return;
    }
    if (a === "add-red") {
      const s = ensureSection("contacto");
      (s.contacto = s.contacto || []).push({ tipo: "", valor: "", link: "" });
      state.dirty.add("section:contacto");
      render();
      return;
    }
    if (a === "add-directo") {
      const s = ensureSection("contacto");
      (s.contacto_directo = s.contacto_directo || []).push({ tipo: "Email", valor: "" });
      state.dirty.add("section:contacto");
      render();
      return;
    }
  }

  function handleInput(el) {
    const path = el.dataset.bind;
    const kind = el.dataset.kind;
    if (kind === "checkbox") {
      set(path, el.checked);
    } else if (kind === "number") {
      set(path, Number(el.value));
      const strong = el.closest("label")?.querySelector("strong");
      if (strong) strong.textContent = `${Math.round(Number(el.value) * 100)}%`;
    } else if (kind === "date-iso") {
      set(path, el.value ? `${el.value}T12:00:00.000Z` : "");
    } else if (kind === "event-date") {
      const ev = get(path);
      ev.fecha_iso = el.value;
      ev.fecha = el.value ? eventDateText(el.value) : "";
      markDirty(path);
    } else {
      set(path, el.value);
    }
  }

  // Acordeón: abrir un elemento cierra el otro de la misma lista; el estado se recuerda al redibujar
  document.addEventListener(
    "toggle",
    (e) => {
      const d = e.target;
      if (!(d instanceof HTMLDetailsElement)) return;
      if (d.classList.contains("fold")) {
        const { list } = d.dataset;
        const i = Number(d.dataset.i);
        if (d.open) {
          state.open[list] = i;
          $app.querySelectorAll("details.fold").forEach((o) => {
            if (o !== d && o.dataset.list === list && o.open) o.open = false;
          });
        } else if (state.open[list] === i) delete state.open[list];
      } else if (d.classList.contains("block")) state.openBlock[d.dataset.block] = d.open;
      else if (d.classList.contains("more")) state.more[d.dataset.more] = d.open;
    },
    true,
  );
  // El título y el resumen de la fila siguen lo que se escribe
  function refreshFold(el) {
    const d = el.closest("details.fold");
    if (!d) return;
    const info = foldInfo(d.dataset.kind, d.dataset.list, Number(d.dataset.i));
    d.querySelector(".fold-title").innerHTML = `<strong>${info.title}</strong>${foldMeta(info.meta)}`;
  }

  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (state.dirty.size && !state.busy) saveAll();
    }
  });

  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-action]");
    if (!el || el.disabled) return;
    handleAction(el).catch((err) => toast(err.message || "Ocurrió un error.", "err", 8000));
  });
  document.addEventListener("input", (e) => {
    const el = e.target.closest("[data-bind]");
    if (el && el.dataset.kind !== "event-date" && el.dataset.kind !== "date-iso") {
      handleInput(el);
      refreshFold(el);
    }
  });
  document.addEventListener("change", (e) => {
    const el = e.target.closest("[data-bind]");
    if (!el) return;
    handleInput(el);
    refreshFold(el);
    refreshBlockMeta();
    // "Conciertos" y "conciertos" son lo mismo: se unifica con la primera escritura usada.
    const gm = /^sections\.galeria\.images\.(\d+)\.(category|album)$/.exec(el.dataset.bind);
    if (gm) {
      const field = gm[2];
      const known = uniqueLabels([
        ...(field === "category" ? PHOTO_CATEGORIES : []),
        ...photoList().filter((_, k) => k !== Number(gm[1])).map((x) => x[field]),
      ]);
      const canon = known.get(norm(el.value)) || el.value.trim();
      if (canon !== el.value) {
        el.value = canon;
        set(el.dataset.bind, canon);
      }
    }
    // Noticias: elegir a dónde lleva cambia los campos que se muestran.
    if (/^sections\.noticias\.noticias\.\d+\.(destino|seccion)$/.test(el.dataset.bind)) render();
    // Cambiar el tipo de fondo o la visibilidad modifica lo que se muestra.
    if (/\.background\.type$/.test(el.dataset.bind)) render();
    // Canciones: cambiar el origen cambia los campos; el enlace y los tiempos solo refrescan sus avisos (sin redibujar, para no perder el foco).
    const tm = /^(sections\.musica\.tracks\.\d+)\.(tipo|youtube|inicio|fin)$/.exec(el.dataset.bind);
    if (tm) {
      if (tm[2] === "tipo") render();
      else {
        if (tm[2] === "youtube") void autoTitle(tm[1]);
        refreshTrackHints(tm[1]);
      }
    }
  });
  // Buscador, filtros y valores para las próximas subidas de la galería
  function galInput(el) {
    const k = el.dataset.gal;
    if (k === "q") state.gal.q = el.value;
    else if (k === "cat") state.gal.cat = el.value;
    else if (k === "album") state.gal.album = el.value;
    else if (k === "up-cat") return void (state.gal.up.cat = el.value);
    else if (k === "up-album") return void (state.gal.up.album = el.value);
    else if (k === "up-date") return void (state.gal.up.date = el.value);
    state.gal.limit = 40;
    state.gal.open = null;
    galRefresh();
  }
  document.addEventListener("input", (e) => {
    const el = e.target.closest("[data-gal]");
    if (el) galInput(el);
  });
  document.addEventListener("change", (e) => {
    const el = e.target.closest("[data-gal]");
    if (el) galInput(el);
  });
  window.addEventListener("beforeunload", (e) => {
    if (state.dirty.size) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  /* ------------------------------ Inicio ------------------------------ */
  function fullMessage(title, text) {
    $app.innerHTML = `<div class="fullmsg"><h2>${esc(title)}</h2><p class="muted">${esc(text)}</p></div>`;
  }

  async function init() {
    try {
      state.me = await api("/api/admin/me");
      const data = await api("/api/admin/content");
      state.hero = data.hero || {};
      state.sections = {};
      for (const s of data.sections || []) state.sections[s.section_type] = s;
      SECTIONS.forEach((s) => ensureSection(s.type)); // completa las que falten (sin marcarlas como cambios)
      state.dirty.clear();
      await refreshStatus();
      render();
      void loadSizes();
    } catch (err) {
      if (err.status === 403) fullMessage("Sin acceso", "Esta cuenta no tiene permiso para administrar la web.");
      else if (err.status === 401) fullMessage("Sesión vencida", "Recarga la página para volver a iniciar sesión.");
      else fullMessage("No se pudo cargar el panel", err.message);
    }
  }
  init();
})();
