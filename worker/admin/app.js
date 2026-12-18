/* Panel de administración de LETAL — sin dependencias, sin paso de compilación. */
(() => {
  "use strict";

  /* ------------------------------ Configuración ------------------------------ */
  const SECTIONS = [
    { type: "galeria", label: "Galería" },
    { type: "discografia", label: "Discografía" },
    { type: "eventos", label: "Eventos" },
    { type: "biografia", label: "Biografía" },
    { type: "contacto", label: "Contacto" },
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

  async function uploadImageFor(maxSide) {
    const [file] = await pickFiles("image/*");
    if (!file) return null;
    toast("Preparando la imagen…", "warn", 2500);
    const blob = await compressImage(file, maxSide);
    return uploadBlob(blob, "image");
  }

  async function uploadVideoFor() {
    const [file] = await pickFiles("video/mp4,video/webm");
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
    const type = get(`${p}.type`) || "none";
    const opacity = get(`${p}.opacity`) ?? 0.5;
    return `
    <section class="card">
      <h3>Fondo de la sección</h3>
      <p class="muted">Imagen o video que se ve detrás del contenido.</p>
      ${select("Tipo de fondo", `${p}.type`, [["none", "Ninguno"], ["image", "Imagen"], ["video", "Video"]])}
      ${type === "image" ? imageField("Imagen de fondo", `${p}.src`, { max: 2000 }) : ""}
      ${type === "video" ? videoField("Video de fondo", `${p}.src`, `Mejor si dura 10–20 segundos y pesa menos de ${WARN_VIDEO_MB} MB.`) : ""}
      ${type !== "none" ? `
      <label class="field">Intensidad del fondo: <strong>${Math.round(opacity * 100)}%</strong>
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
      <h3>Textos y botones</h3>
      ${field("Título principal", "hero.title")}
      <div class="grid2">
        ${field("Texto del botón 1", "hero.primaryButtonText")}
        ${field("Enlace del botón 1", "hero.primaryButtonLink", { hint: "Ejemplo: #eventos", placeholder: "#eventos" })}
        ${field("Texto del botón 2", "hero.secondaryButtonText")}
        ${field("Enlace del botón 2", "hero.secondaryButtonLink", { hint: "Ejemplo: #discografia", placeholder: "#discografia" })}
      </div>
    </section>
    <section class="card">
      <h3>Fondo de la portada</h3>
      ${videoField("Video de fondo", "hero.videoSrc", `Mejor si dura 10–20 segundos y pesa menos de ${WARN_VIDEO_MB} MB.`)}
      ${imageField("Imagen de respaldo", "hero.backgroundImage", { max: 2000, hint: "Se usa si no hay video." })}
    </section>`;
  }

  function viewGaleria() {
    const b = "sections.galeria";
    const imgs = get(`${b}.images`) || [];
    return `
    <h2>Galería</h2>
    ${sectionBasics("galeria")}
    ${backgroundCard(b)}
    <section class="card">
      <div class="card-head">
        <h3>Fotos (${imgs.length})</h3>
        <button type="button" class="btn primary" data-action="add-photos">Agregar fotos</button>
      </div>
      <p class="muted">Puedes elegir varias fotos a la vez. Se reducen y comprimen solas antes de subirlas.</p>
      <datalist id="cats">${PHOTO_CATEGORIES.map((c) => `<option value="${c}">`).join("")}</datalist>
      ${imgs.length === 0 ? `<div class="empty-list">Todavía no hay fotos.</div>` : ""}
      ${imgs.map((img, i) => `
      <div class="item">
        <div class="item-head"><strong>Foto ${i + 1}</strong><div class="item-actions">${moveButtons(`${b}.images`, i, imgs.length)}</div></div>
        <div class="photo-layout">
          ${imageField("Foto", `${b}.images.${i}.image`)}
          <div style="display:grid;gap:12px">
            ${field("Título", `${b}.images.${i}.title`)}
            ${textarea("Descripción (opcional)", `${b}.images.${i}.description`, { rows: 2 })}
            <div class="grid2">
              <label class="field">Fecha
                <input type="date" data-bind="${b}.images.${i}.date" data-kind="date-iso" value="${esc((get(`${b}.images.${i}.date`) || "").slice(0, 10))}" />
              </label>
              <label class="field">Categoría
                <input type="text" list="cats" data-bind="${b}.images.${i}.category" value="${esc(get(`${b}.images.${i}.category`) || "")}" placeholder="conciertos" />
              </label>
            </div>
          </div>
        </div>
      </div>`).join("")}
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
      ${discos.length === 0 ? `<div class="empty-list">Todavía no hay discos.</div>` : ""}
      ${discos.map((d, i) => `
      <div class="item">
        <div class="item-head"><strong>${esc(d.titulo || `Disco ${i + 1}`)}</strong><div class="item-actions">${moveButtons(`${b}.discos`, i, discos.length)}</div></div>
        <div class="photo-layout">
          ${imageField("Portada", `${b}.discos.${i}.cover`, { max: 1200, square: true })}
          <div style="display:grid;gap:12px">
            ${field("Título del disco", `${b}.discos.${i}.titulo`)}
            ${field("Año", `${b}.discos.${i}.año`, { placeholder: "2023" })}
            ${field("Enlace de Spotify", `${b}.discos.${i}.plataformas.spotify`, { type: "url", placeholder: "https://open.spotify.com/…" })}
            ${field("Enlace de YouTube", `${b}.discos.${i}.plataformas.youtube`, { type: "url", placeholder: "https://www.youtube.com/watch?v=…" })}
          </div>
        </div>
      </div>`).join("")}
    </section>`;
  }

  function viewEventos() {
    const b = "sections.eventos";
    const list = get(`${b}.eventos`) || [];
    return `
    <h2>Eventos</h2>
    ${sectionBasics("eventos")}
    ${backgroundCard(b)}
    <section class="card">
      <div class="card-head">
        <h3>Eventos (${list.length})</h3>
        <button type="button" class="btn primary" data-action="add-evento">Nuevo evento</button>
      </div>
      <p class="muted">En la web aparecen primero los próximos eventos y después los que ya pasaron.</p>
      ${list.length === 0 ? `<div class="empty-list">Todavía no hay eventos.</div>` : ""}
      ${list.map((e, i) => `
      <div class="item">
        <div class="item-head"><strong>${esc(e.fecha || "Sin fecha")} — ${esc(e.lugar || "Sin lugar")}</strong>
          <div class="item-actions"><button type="button" class="btn small danger" data-action="remove" data-path="${b}.eventos" data-i="${i}">Borrar</button></div></div>
        <div class="photo-layout">
          ${imageField("Flyer", `${b}.eventos.${i}.flyer`)}
          <div style="display:grid;gap:12px">
            <label class="field">Fecha
              <input type="date" data-bind="${b}.eventos.${i}" data-kind="event-date" value="${esc(e.fecha_iso || "")}" />
            </label>
            ${field("Lugar", `${b}.eventos.${i}.lugar`, { placeholder: "Ciudad o recinto" })}
            ${field("Enlace de entradas o información (opcional)", `${b}.eventos.${i}.link`, { type: "url", placeholder: "https://…" })}
          </div>
        </div>
      </div>`).join("")}
    </section>`;
  }

  function viewBiografia() {
    const b = "sections.biografia";
    return `
    <h2>Biografía</h2>
    ${sectionBasics("biografia")}
    ${backgroundCard(b)}
    <section class="card">
      <h3>Texto</h3>
      ${textarea("Biografía", `${b}.body`, { rows: 16, hint: "Deja una línea en blanco entre párrafos." })}
    </section>
    <section class="card">
      <h3>Imagen</h3>
      ${imageField("Imagen de la biografía", `${b}.imagen`)}
      ${field("Texto bajo la imagen", `${b}.imagen_titulo`)}
      ${select("Posición de la imagen", `${b}.imagen_posicion`, [["centro", "Arriba, centrada"], ["derecha", "A la derecha"], ["izquierda", "A la izquierda"]])}
    </section>`;
  }

  function viewContacto() {
    const b = "sections.contacto";
    const redes = get(`${b}.contacto`) || [];
    const directo = get(`${b}.contacto_directo`) || [];
    return `
    <h2>Contacto</h2>
    ${sectionBasics("contacto")}
    ${backgroundCard(b)}
    <section class="card">
      <div class="card-head"><h3>Redes sociales</h3><button type="button" class="btn primary" data-action="add-red">Agregar red</button></div>
      ${redes.length === 0 ? `<div class="empty-list">No hay redes.</div>` : ""}
      ${redes.map((r, i) => `
      <div class="item">
        <div class="item-head"><strong>${esc(r.tipo || `Red ${i + 1}`)}</strong><div class="item-actions">${moveButtons(`${b}.contacto`, i, redes.length)}</div></div>
        <div class="grid2">
          ${field("Nombre", `${b}.contacto.${i}.tipo`, { placeholder: "Instagram" })}
          ${field("Usuario a mostrar", `${b}.contacto.${i}.valor`, { placeholder: "@letal_metaliqq" })}
        </div>
        ${field("Enlace", `${b}.contacto.${i}.link`, { type: "url", placeholder: "https://…" })}
      </div>`).join("")}
    </section>
    <section class="card">
      <div class="card-head"><h3>Contacto directo</h3><button type="button" class="btn primary" data-action="add-directo">Agregar dato</button></div>
      ${directo.length === 0 ? `<div class="empty-list">No hay datos.</div>` : ""}
      ${directo.map((r, i) => `
      <div class="item">
        <div class="item-head"><strong>${esc(r.tipo || `Dato ${i + 1}`)}</strong><div class="item-actions">${moveButtons(`${b}.contacto_directo`, i, directo.length)}</div></div>
        <div class="grid2">
          ${field("Tipo", `${b}.contacto_directo.${i}.tipo`, { placeholder: "Email" })}
          ${field("Valor", `${b}.contacto_directo.${i}.valor`, { placeholder: "correo@ejemplo.com" })}
        </div>
      </div>`).join("")}
    </section>`;
  }

  function sortedSections() {
    return SECTIONS.map((s) => ({ ...s, doc: state.sections[s.type] }))
      .filter((s) => s.doc)
      .sort((a, b) => Number(a.doc.order ?? 999) - Number(b.doc.order ?? 999));
  }

  function viewOrden() {
    const list = sortedSections();
    return `
    <h2>Orden de secciones</h2>
    <section class="card">
      <p class="muted">Define en qué orden aparecen las secciones en la web y cuáles se muestran.</p>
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
    <main>${view()}</main>
    <div class="savebar">
      <span class="msg" id="savemsg"></span>
      <button type="button" class="btn primary" data-action="save" id="savebtn">Guardar cambios</button>
    </div>`;
    updateSaveBar();
    updatePublishButton();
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
      await api("/api/admin/publish", { method: "POST" });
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
      let ok = 0;
      for (const [n, file] of files.entries()) {
        toast(`Subiendo foto ${n + 1} de ${files.length}…`, "warn", 3000);
        try {
          const blob = await compressImage(file, 1600);
          const url = await uploadBlob(blob, "image");
          s.images.unshift({ image: url, title: "", description: "", date: new Date().toISOString(), category: "conciertos" });
          ok++;
        } catch (err) {
          toast(`${file.name}: ${err.message}`, "err", 8000);
        }
      }
      if (ok) {
        state.dirty.add("section:galeria");
        toast(`${ok} foto${ok > 1 ? "s" : ""} subida${ok > 1 ? "s" : ""}. Agrega un título y guarda.`);
      }
      render();
      return;
    }
    if (a === "add-disco") {
      const s = ensureSection("discografia");
      s.discos = s.discos || [];
      s.discos.unshift({ titulo: "", año: String(new Date().getFullYear()), cover: "", plataformas: { spotify: "", youtube: "" } });
      state.dirty.add("section:discografia");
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
      (s.contacto_directo = s.contacto_directo || []).push({ tipo: "", valor: "" });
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
    // Cambiar el tipo de fondo o la visibilidad modifica lo que se muestra.
    if (/\.background\.type$/.test(el.dataset.bind)) render();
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
