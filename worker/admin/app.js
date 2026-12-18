/* Panel de administración de LETAL — sin dependencias, sin paso de compilación. */
(() => {
  "use strict";

  /* ------------------------------ Configuración ------------------------------ */
  const SECTIONS = [
    { type: "galeria", label: "Galería" },
    { type: "discografia", label: "Discografía" },
    { type: "eventos", label: "Eventos" },
    { type: "biografia", label: "Biografía" },
    { type: "contacto", label: "Redes y correo" },
  ];
  const TABS = [
    { id: "portada", label: "Portada" },
    ...SECTIONS.map((s) => ({ id: s.type, label: s.label })),
    { id: "orden", label: "Orden de secciones" },
  ];
  const MONTHS = ["ENE", "FEB", "MAR", "ABR", "MAY", "JUN", "JUL", "AGO", "SEP", "OCT", "NOV", "DIC"];
  const PHOTO_CATEGORIES = ["conciertos", "backstage", "fans", "estudio", "promo"];
  const MAX_VIDEO_MB = 25;
  const WARN_VIDEO_MB = 15;
  const WARN_VIDEO_SECONDS = 30;

  const DEFAULTS = {
    galeria: { title: "GALERÍA", images: [] },
    discografia: { title: "DISCOGRAFÍA", discos: [] },
    eventos: { title: "PRÓXIMOS EVENTOS", eventos: [] },
    biografia: { title: "BIOGRAFÍA", body: "", imagen: "", imagen_titulo: "", imagen_posicion: "derecha" },
    contacto: { title: "CONTACTO", contacto: [], contacto_directo: [] },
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
    gal: { q: "", cat: "", album: "", open: null, limit: 40, up: { cat: "", album: "", date: new Date().toISOString().slice(0, 10) } },
  };

  /* ------------------------------ Utilidades ------------------------------ */
  // Las imágenes antiguas usan rutas como /images/x.jpg, que viven en la web principal.
  const previewSrc = (u) => (typeof u === "string" && u.startsWith("/") && !u.startsWith("//") && state.me && state.me.siteUrl ? state.me.siteUrl.replace(/\/$/, "") + u : u);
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

  function toast(msg, kind = "ok", ms = 4500) {
    const el = document.createElement("div");
    el.className = `toast ${kind === "ok" ? "" : kind}`;
    el.textContent = msg;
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
        if (xhr.status >= 200 && xhr.status < 300 && data && data.url) resolve(data.url);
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
    <section class="card">
      <h3>Fondo de la sección</h3>
      <p class="muted">Sube una imagen o un video: el panel detecta cuál es. Los videos se repiten sin parar y sin sonido (MP4 o WebM, menos de ${MAX_VIDEO_MB} MB). Las imágenes se ajustan solas.</p>
      <div class="img-field">
        ${preview}
        ${src ? `<span class="muted">Detectado: ${type === "video" ? "video" : "imagen"}</span>` : ""}
        <div class="row">
          <button type="button" class="btn small" data-action="upload-bg" data-path="${esc(p)}">${src ? "Cambiar fondo" : "Subir imagen o video"}</button>
          ${src ? `<button type="button" class="btn small danger" data-action="clear-bg" data-path="${esc(p)}">Quitar</button>` : ""}
        </div>
      </div>
      ${src ? `<label class="field">Intensidad del fondo: <strong>${Math.round(opacity * 100)}%</strong>
        <input type="range" min="0" max="1" step="0.05" value="${esc(opacity)}" data-bind="${esc(p)}.opacity" data-kind="number" />
      </label>` : ""}
    </section>`;
  }

  const moveButtons = (listPath, i, len) => `
    <button type="button" class="btn small" data-action="move" data-path="${esc(listPath)}" data-i="${i}" data-dir="-1" ${i === 0 ? "disabled" : ""} aria-label="Subir">↑</button>
    <button type="button" class="btn small" data-action="move" data-path="${esc(listPath)}" data-i="${i}" data-dir="1" ${i === len - 1 ? "disabled" : ""} aria-label="Bajar">↓</button>
    <button type="button" class="btn small danger" data-action="remove" data-path="${esc(listPath)}" data-i="${i}">Borrar</button>`;

  /* ------------------------------ Vistas ------------------------------ */
  function sectionBasics(type, extra = "") {
    const b = `sections.${type}`;
    return `
    <section class="card">
      <h3>Datos generales</h3>
      ${field("Título de la sección", `${b}.title`)}
      ${checkbox("Mostrar esta sección en la web", `${b}.visible`)}
      ${extra}
    </section>`;
  }

  function viewPortada() {
    return `
    <h2>Portada</h2>
    <section class="card">
      <h3>Texto</h3>
      ${field("Frase bajo el logo", "hero.title", { hint: "Aparece pequeña, en mayúsculas, justo debajo del logo. Ejemplo: Fear, Bloody, Horror and Pain." })}
      <p class="muted">Los íconos de redes y el correo de la portada se editan en la pestaña “Redes y correo”.</p>
    </section>
    <section class="card">
      <h3>Fondo de la portada</h3>
      ${videoField("Video de fondo", "hero.videoSrc", `Se repite sin parar y sin sonido. Pesa menos de ${MAX_VIDEO_MB} MB (1080p comprimido sirve). Los más livianos cargan más rápido en el celular.`)}
      ${imageField("Imagen de respaldo", "hero.backgroundImage", { max: 2000, hint: "Se usa solo mientras el video carga o si no hay video." })}
    </section>`;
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
          <span class="muted">${esc(img.album || "Sin álbum")}</span>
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
    ${sectionBasics("galeria")}
    ${backgroundCard(b)}
    <section class="card">
      <div class="card-head">
        <h3>Fotos <span class="muted" id="gal-count">${esc(galCountText())}</span></h3>
        <button type="button" class="btn primary" data-action="add-photos">Agregar fotos</button>
      </div>
      <datalist id="cats">${[...catOpts.values()].map((c) => `<option value="${esc(c)}">`).join("")}</datalist>
      <datalist id="albums">${[...albums.values()].map((c) => `<option value="${esc(c)}">`).join("")}</datalist>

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
        <p class="muted">Puedes elegir varias fotos a la vez: todas entran con estos datos y se comprimen solas. No importa si escribes con mayúsculas o minúsculas.</p>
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
    ${sectionBasics("discografia")}
    ${backgroundCard(b)}
    <section class="card">
      <div class="card-head">
        <h3>Discos (${discos.length})</h3>
        <button type="button" class="btn primary" data-action="add-disco">Agregar disco</button>
      </div>
      <p class="muted">En la web las portadas salen en fila, de la más nueva a la más antigua según el año. Al tocar una se abre el reproductor.</p>
      ${discos.length === 0 ? `<div class="empty-list">Todavía no hay discos.</div>` : ""}
      ${discos.map((d, i) => `
      <div class="item">
        <div class="item-head"><strong>${esc(d.titulo || `Disco ${i + 1}`)}</strong><div class="item-actions"><button type="button" class="btn small danger" data-action="remove" data-path="${b}.discos" data-i="${i}">Borrar</button></div></div>
        <div class="photo-layout">
          ${imageField("Portada", `${b}.discos.${i}.cover`, { max: 1200, square: true, hint: "Cuadrada, de 1000 px o más." })}
          <div style="display:grid;gap:12px">
            ${field("Título del disco", `${b}.discos.${i}.titulo`)}
            ${field("Año", `${b}.discos.${i}.año`, { placeholder: "2023", hint: "Define el orden en la web." })}
            ${field("Enlace de YouTube (reproductor)", `${b}.discos.${i}.plataformas.youtube`, { type: "url", placeholder: "https://www.youtube.com/watch?v=…", hint: "El reproductor de la web usa este video. Sin enlace de YouTube no hay reproductor." })}
            ${textarea("Canciones con tiempos (opcional)", `${b}.discos.${i}.canciones`, { rows: 8, hint: "Una por línea, con el tiempo al inicio. Ejemplo: 0:00 Intro, 3:45 Segunda canción. Puedes pegar tal cual los capítulos de la descripción del video en YouTube." })}
            ${field("Enlace de Spotify", `${b}.discos.${i}.plataformas.spotify`, { type: "url", placeholder: "https://open.spotify.com/…", hint: "Se muestra como enlace debajo del reproductor." })}
            <div class="grid2">
              ${field("Enlace de Apple Music (opcional)", `${b}.discos.${i}.plataformas.apple`, { type: "url", placeholder: "https://music.apple.com/…" })}
              ${field("Enlace de Deezer (opcional)", `${b}.discos.${i}.plataformas.deezer`, { type: "url", placeholder: "https://www.deezer.com/…" })}
            </div>
          </div>
        </div>
      </div>`).join("")}
    </section>`;
  }

  function viewEventos() {
    const b = "sections.eventos";
    const list = get(`${b}.eventos`) || [];
    const hoy = new Date().toISOString().slice(0, 10);
    const estado = (e) => (!e.fecha_iso ? ["Sin fecha: se muestra como próximo", "off"] : e.fecha_iso < hoy ? ["Ya pasó: va a “Eventos anteriores”", "past"] : ["Próximo", "next"]);
    return `
    <h2>Eventos</h2>
    ${sectionBasics("eventos")}
    ${backgroundCard(b)}
    <section class="card">
      <div class="card-head">
        <h3>Eventos (${list.length})</h3>
        <button type="button" class="btn primary" data-action="add-evento">Nuevo evento</button>
      </div>
      <p class="muted">Los próximos se muestran grandes. Los que ya pasaron se guardan solos en “Eventos anteriores”, un cuadro desplegable al final de la sección. Para que esto funcione, cada evento necesita su fecha. La web se actualiza sola cada día.</p>
      ${list.length === 0 ? `<div class="empty-list">Todavía no hay eventos.</div>` : ""}
      ${list.map((e, i) => {
        const [txt, cls] = estado(e);
        return `
      <div class="item">
        <div class="item-head"><div><strong>${esc(e.fecha || "Sin fecha")} — ${esc(e.lugar || "Sin lugar")}</strong><br /><span class="chip ${cls === "next" ? "" : "off"}">${esc(txt)}</span></div>
          <div class="item-actions"><button type="button" class="btn small danger" data-action="remove" data-path="${b}.eventos" data-i="${i}">Borrar</button></div></div>
        <div class="photo-layout">
          ${imageField("Flyer", `${b}.eventos.${i}.flyer`, { hint: "Se ve grande en la web y se amplía al tocarlo." })}
          <div style="display:grid;gap:12px">
            <label class="field">Fecha
              <input type="date" data-bind="${b}.eventos.${i}" data-kind="event-date" value="${esc(e.fecha_iso || "")}" />
            </label>
            ${field("Lugar", `${b}.eventos.${i}.lugar`, { placeholder: "Ciudad o recinto" })}
            ${field("Enlace de entradas (opcional)", `${b}.eventos.${i}.link`, { type: "url", placeholder: "https://…", hint: "Si lo pones, aparece “Comprar boletos”. Si no, dice “Próximamente”." })}
          </div>
        </div>
      </div>`;
      }).join("")}
    </section>`;
  }

  function viewBiografia() {
    const b = "sections.biografia";
    const hitos = get(`${b}.hitos`) || [];
    return `
    <h2>Biografía</h2>
    ${sectionBasics("biografia")}
    ${backgroundCard(b)}
    <section class="card">
      <div class="card-head">
        <h3>Línea de tiempo (${hitos.length})</h3>
        <button type="button" class="btn primary" data-action="add-hito">Agregar hito</button>
      </div>
      <p class="muted">Los hitos aparecen arriba de la biografía, en una línea con el año en grande. Funcionan mejor entre 3 y 5, con el texto corto. Ejemplo: 2016 · Nace en Iquique.</p>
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
    <section class="card">
      <p class="muted">Estos datos aparecen como íconos redondos en el costado derecho de la web (y bajo el logo en el celular). No hay una sección “Contacto” aparte: el ícono del sobre abre el correo de abajo.</p>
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
    return SECTIONS.filter((s) => s.type !== "contacto")
      .map((s) => ({ ...s, doc: state.sections[s.type] }))
      .filter((s) => s.doc)
      .sort((a, b) => Number(a.doc.order ?? 999) - Number(b.doc.order ?? 999));
  }

  function viewOrden() {
    const list = sortedSections();
    return `
    <h2>Orden de secciones</h2>
    <section class="card">
      <p class="muted">Define en qué orden aparecen las secciones debajo de la portada y cuáles se muestran. Los puntos de la barra lateral de la web siguen este mismo orden.</p>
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
  }

  function tabDirty(id) {
    if (id === "portada") return state.dirty.has("hero");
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
    msg.textContent = n ? "Tienes cambios sin guardar." : "Todo guardado.";
    msg.className = `msg ${n ? "dirty" : ""}`;
    btn.disabled = !n || state.busy;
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
    btn.textContent = left > 0 ? `Publicado · espera ${left} s` : "Publicar cambios";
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
        toast("Guardado. En modo local el sitio ya se actualiza: recarga localhost:4321.", "ok", 6000);
        return;
      }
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
      const order = Math.max(0, ...Object.values(state.sections).map((s) => Number(s.order) || 0)) + 1;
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
      if (!confirm("¿Seguro que quieres borrar este elemento? Esta acción no se puede deshacer.")) return;
      const list = get(path);
      list.splice(i, 1);
      markDirty(path);
      render();
      return;
    }
    if (a === "move") {
      const list = get(path);
      const j = i + Number(el.dataset.dir);
      if (j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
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
    if (a === "add-evento") {
      const s = ensureSection("eventos");
      s.eventos = s.eventos || [];
      s.eventos.unshift({ fecha: "", fecha_iso: "", lugar: "", flyer: "", link: "" });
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

  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-action]");
    if (!el || el.disabled) return;
    handleAction(el).catch((err) => toast(err.message || "Ocurrió un error.", "err", 8000));
  });
  document.addEventListener("input", (e) => {
    const el = e.target.closest("[data-bind]");
    if (el && el.dataset.kind !== "event-date" && el.dataset.kind !== "date-iso") handleInput(el);
  });
  document.addEventListener("change", (e) => {
    const el = e.target.closest("[data-bind]");
    if (!el) return;
    handleInput(el);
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
    // Cambiar el tipo de fondo o la visibilidad modifica lo que se muestra.
    if (/\.background\.type$/.test(el.dataset.bind)) render();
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
    } catch (err) {
      if (err.status === 403) fullMessage("Sin acceso", "Esta cuenta no tiene permiso para administrar la web.");
      else if (err.status === 401) fullMessage("Sesión vencida", "Recarga la página para volver a iniciar sesión.");
      else fullMessage("No se pudo cargar el panel", err.message);
    }
  }
  init();
})();
