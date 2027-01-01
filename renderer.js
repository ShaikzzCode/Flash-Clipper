// render.js
(() => {
  "use strict";
  const state = {
    folderPath: null,
    images: [],
    selectionOrder: [],
    selectedSet: new Set(),
    anchorIndex: null,
    columns: 1,
    cardSize: 160,
    rowHeight: 170,
    gap: 10,
    tab: "images",
    zoom: 0.70,
    assetZoom: 0.70,
    loadTokens: {},
    settings: {},
    contextIndex: null,
    toolbarsOpen: true,
    voiceFocusIndex: 0,
  };
  // Temporary Used status — exists only while app is running.
  const sessionUsedImages = new Set();
  const $ = (id) => document.getElementById(id);
  const detachedImageCards = new Map();
  const el = {
    pin: $("btn-pin"),
    min: $("btn-min"),
    close: $("btn-close"),
    load: $("btn-load"),
    refresh: $("btn-refresh"),
    clear: $("btn-clear"),
    clip: $("btn-clip"),
    fill: $("btn-fill"),
    swap: $("btn-swap"),
    move: $("btn-move"),
    moveUnused: $("btn-move-unused"),
    scale: $("scale-select"),
    smart: $("smart-object-toggle"),
    total: $("stat-total"),
    used: $("stat-used"),
    remaining: $("stat-remaining"),
    selected: $("stat-selected"),
    orient: $("orientation-summary"),
    viewport: $("grid-viewport"),
    empty: $("grid-empty"),
    spacer: $("grid-spacer"),
    content: $("grid-content"),
    toast: $("toast-stack"),
    ctx: $("context-menu"),
  };
  function toast(message, type = "") {
    const t = document.createElement("div");
    t.className = "toast " + type;
    t.textContent = message;
    el.toast.appendChild(t);
    setTimeout(() => {
      t.style.opacity = "0";
      setTimeout(() => t.remove(), 220);
    }, 3600);
  }
  el.min.onclick = () => window.flashClipper.minimize();
  el.close.onclick = () => window.flashClipper.close();
  el.pin.onclick = () => {
    const a = el.pin.classList.toggle("active");
    window.flashClipper.setAlwaysOnTop(a);
  };

  // Companion-panel focus: change focusability only when the pointer actually
  // crosses the outer app boundary. Do not react to movement between children.
  let panelPointerInside = false;
  window.addEventListener("mouseenter", () => {
    if (panelPointerInside) return;
    panelPointerInside = true;
    window.flashClipper.setFocusable(true);
  });
  window.addEventListener("mouseleave", () => {
    if (!panelPointerInside) return;
    panelPointerInside = false;
    window.flashClipper.setFocusable(false);
  });
  const toolbarToggle = document.getElementById("btn-toolbar-toggle");
  if (toolbarToggle)
    toolbarToggle.onclick = () => {
      state.toolbarsOpen = !state.toolbarsOpen;
      document.body.classList.toggle("toolbars-collapsed", !state.toolbarsOpen);
      toolbarToggle.textContent = state.toolbarsOpen ? "🔼" : "🔽";
      toolbarToggle.title = state.toolbarsOpen
        ? "Hide toolbars"
        : "Show toolbars";
    };
  var autoWorkUiReady = false;
  function updateStats() {
    const total = state.images.length;
    el.total.textContent = total;
    el.used.textContent = Number(state.usedFolderCount || 0);
    el.remaining.textContent = total;
    el.selected.textContent = state.selectionOrder.length;
    const awCount = document.getElementById("aw-selected-count");
    if (awCount) awCount.textContent = awUniqueEligibleSelection().length;
    if (autoWorkUiReady) {
      refreshAutoWorkDefaults();
      updateAWLayoutCounts();
    }
    const info = document.getElementById("rapid-selection-info");
    if (info) info.textContent = `Images tab selection: ${state.selectionOrder.length}`;
  }
  function clearSelection() {
    state.selectionOrder = [];
    state.selectedSet.clear();
    state.anchorIndex = null;
    updateStats();
  }
  function selectOnly(i) {
    state.selectionOrder = [i];
    state.selectedSet = new Set([i]);
    state.anchorIndex = i;
    updateStats();
  }
  function toggleSelect(i) {
    if (state.selectedSet.has(i)) {
      state.selectedSet.delete(i);
      state.selectionOrder = state.selectionOrder.filter((x) => x !== i);
    } else {
      state.selectedSet.add(i);
      state.selectionOrder.push(i);
    }
    state.anchorIndex = i;
    updateStats();
  }
  function selectRange(i) {
    if (state.anchorIndex === null) return selectOnly(i);
    const a = Math.min(i, state.anchorIndex),
      b = Math.max(i, state.anchorIndex);
    for (let n = a; n <= b; n++)
      if (!state.selectedSet.has(n)) {
        state.selectedSet.add(n);
        state.selectionOrder.push(n);
      }
    updateStats();
  }
  function handleCard(i, e) {
    if (e.shiftKey) selectRange(i);
    else if (e.ctrlKey || e.metaKey) toggleSelect(i);
    else selectOnly(i);
    renderImages();
  }
  function recompute() {
    const w = el.viewport.clientWidth,
      g = state.gap,
      min = Math.max(80, Math.round(150 * state.zoom));
    state.columns = Math.max(1, Math.floor((w - g) / (min + g)));
    state.cardSize = Math.floor((w - g * (state.columns + 1)) / state.columns);
    state.rowHeight = state.cardSize + g;
  }
  function createImageCard(img) {
    const card = document.createElement("div");
    card.className = "img-card";
    card.dataset.filename = img.name;
    const wrap = document.createElement("div"); wrap.className = "thumb-wrap";
    const n = document.createElement("div"); n.className = "badge-num";
    const u = document.createElement("div"); u.className = "badge-used"; u.textContent = "USED";
    const o = document.createElement("div"); o.className = "badge-order";
    const name = document.createElement("div"); name.className = "filename";
    card.append(wrap, n, u, o, name);
    return card;
  }
  function updateImageCard(card, img, i, cardSize, rowHeight, gap) {
    const row = Math.floor(i / state.columns), col = i % state.columns;
    const priorityImage = /big|highlight/i.test(img.name || "");
    card.dataset.filename = img.name;
    card.className = "img-card" + (state.selectedSet.has(i) ? " selected" : "") +
      (img.used ? " used" : "") + (img.orientation === "portrait" ? " portrait-thumb" : "") +
      (priorityImage ? " priority-thumb" : "") +
      (voiceState && voiceState.selectionMode && voiceState.focusIndex === i ? " voice-focused" : "");
    card.style.width = cardSize + "px"; card.style.height = cardSize + "px";
    card.style.top = (row * rowHeight + gap) + "px";
    card.style.left = (col * cardSize + (col + 1) * gap) + "px";
    const wrap = card.querySelector(".thumb-wrap");
    const existingImg = wrap.querySelector("img");
    if (img.thumbUrl) {
      if (existingImg) { if (existingImg.src !== img.thumbUrl) existingImg.src = img.thumbUrl; }
      else { wrap.replaceChildren(); const im = new Image(); im.src = img.thumbUrl; im.draggable = false; wrap.appendChild(im); }
    } else {
      if (existingImg) wrap.replaceChildren();
      if (!wrap.querySelector(".placeholder")) {
        const ph = document.createElement("div"); ph.className = "placeholder"; ph.textContent = "Loading…"; wrap.appendChild(ph);
      }
    }
    card.querySelector(".badge-num").textContent = "#" + (i + 1);
    card.querySelector(".badge-used").style.display = img.used ? "" : "none";
    const oi = state.selectionOrder.indexOf(i), order = card.querySelector(".badge-order");
    order.style.display = oi === -1 ? "none" : ""; order.textContent = oi === -1 ? "" : String(oi + 1);
    card.querySelector(".filename").textContent = img.name;
    card.onclick = (e) => handleCard(i, e);
    card.ondblclick = () => quickClip(i);
    card.oncontextmenu = (e) => {
      e.preventDefault();
      if (!state.selectedSet.has(i)) { selectOnly(i); renderImages(); }
      openContext(e.clientX, e.clientY, i);
    };
  }
  function renderImages() {
    recompute();
    const { columns, cardSize, rowHeight, gap } = state;
    const total = state.images.length, rows = Math.ceil(total / columns);
    el.spacer.style.height = rows * rowHeight + gap + "px";
    const top = el.viewport.scrollTop, h = el.viewport.clientHeight;
    const start = Math.max(0, Math.floor(top / rowHeight) - 2);
    const end = Math.min(rows, Math.ceil((top + h) / rowHeight) + 2);
    const existing = new Map();
    el.content.querySelectorAll(":scope > .img-card").forEach(card => existing.set(card.dataset.filename, card));
    const wanted = new Set();
    for (let i = start * columns; i < Math.min(total, end * columns); i++) {
      const img = state.images[i]; if (!img) continue;
      const key = img.name; wanted.add(key);
      let card = existing.get(key);
      if (!card) { const cached = detachedImageCards.get(key); card = cached?.card || createImageCard(img); detachedImageCards.delete(key); }
      updateImageCard(card, img, i, cardSize, rowHeight, gap);
      // Appending an existing node only reorders it; its thumbnail <img> and
      // decoded image remain alive. No wholesale grid replacement/re-decode.
      el.content.appendChild(card);
    }
    for (const [key, card] of existing) if (!wanted.has(key)) card.remove();
    el.empty.classList.toggle("hidden", total > 0);
  }
  el.viewport.addEventListener("scroll", renderImages);
  window.addEventListener("resize", renderImages);
  function openContext(x, y, i) {
    state.contextIndex = i;
    el.ctx.style.left = Math.min(x, innerWidth - 180) + "px";
    el.ctx.style.top = Math.min(y, innerHeight - 100) + "px";
    el.ctx.classList.remove("hidden");
  }
  function closeContext() {
    el.ctx.classList.add("hidden");
    state.contextIndex = null;
  }
  document.addEventListener("click", (e) => {
    if (!e.target.closest("#context-menu")) closeContext();
  });
  el.ctx.addEventListener("click", async (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    const i = state.contextIndex;
    if (i == null) return;
    // If multiple images are selected, every context action applies to all of them.
    // Otherwise it applies to the right-clicked image.
    const indices = state.selectedSet.has(i) && state.selectionOrder.length
      ? [...state.selectionOrder]
      : [i];
    const images = indices.map(idx => state.images[idx]).filter(Boolean);
    const action = btn.dataset.context;
    try {
      if (action === "move-unused") {
        if (!state.folderPath) throw new Error("Load an images folder first.");
        const r = await window.flashClipper.moveToNotUsed(state.folderPath, images.map(x => x.name));
        if (r.errors && r.errors.length) {
          toast(`Moved ${r.moved.length}; ${r.errors.length} failed.`, "warn");
        } else {
          toast(`↩ Moved ${r.moved.length} image(s) to NOT USED.`, "success");
        }
        // Live folder watcher applies the single-file move without rebuilding the grid.
      } else {
        const want = action === "used";
        for (const img of images) img.used = want;
        updateStats();
        renderImages();
        toast(want ? `Marked ${images.length} image(s) as Used.` : `Marked ${images.length} image(s) as Unused.`, "success");
      }
    } catch (err) {
      toast("Status change failed: " + err.message, "error");
    }
    closeContext();
  });
  function sortImagesStable(selectedNames = []) {
    state.images.sort((a,b) => a.name.localeCompare(b.name, undefined, {numeric:true,sensitivity:"base"}));
    state.selectionOrder = [...new Set(selectedNames)].map(n => state.images.findIndex(x => x.name === n)).filter(i => i >= 0);
    state.selectedSet = new Set(state.selectionOrder);
  }
  async function applyFolderFileEvent(ev) {
    if (!ev || !state.folderPath || ev.folderPath !== state.folderPath || !ev.name) return;
    state.usedFolderCount = await window.flashClipper.getUsedCount(state.folderPath);
    const selectedNames = state.selectionOrder.map(i => state.images[i]?.name).filter(Boolean);
    const idx = state.images.findIndex(x => x.name.toLowerCase() === ev.name.toLowerCase());
    if (ev.bucket === "not-used" || ev.bucket === "used" || ev.type === "unlink") {
      if (idx >= 0) {
        const visibleCard = Array.from(el.content.querySelectorAll(":scope > .img-card"))
          .find(card => card.dataset.filename?.toLowerCase() === ev.name.toLowerCase());
        if (visibleCard && (ev.bucket === "used" || ev.bucket === "not-used")) {
          const current = state.images[idx];
          detachedImageCards.set(ev.name, { card: visibleCard, size: current.size, mtimeMs: current.mtimeMs,
            thumbUrl: current.thumbUrl, orientation: current.orientation, width: current.width, height: current.height });
          if (detachedImageCards.size > 500) detachedImageCards.delete(detachedImageCards.keys().next().value);
        } else {
          detachedImageCards.delete(ev.name);
        }
        state.images.splice(idx, 1);
        sortImagesStable(selectedNames.filter(n => n.toLowerCase() !== ev.name.toLowerCase()));
      }
    } else if (ev.file && ev.bucket === "root") {
      const prior = idx >= 0 ? state.images[idx] : null;
      const cachedCard = detachedImageCards.get(ev.name);
      const sameFile = (!!prior && prior.size === ev.file.size && prior.mtimeMs === ev.file.mtimeMs) ||
        (!!cachedCard && cachedCard.size === ev.file.size && cachedCard.mtimeMs === ev.file.mtimeMs);
      if (!sameFile) detachedImageCards.delete(ev.name);
      const thumbSource = prior || (sameFile ? cachedCard : null);
      // const next = { ...ev.file, used: false, thumbUrl: thumbSource?.thumbUrl || null,
      const next = {
        ...ev.file,
        used: sessionUsedImages.has(ev.file.path.toLowerCase()),
        thumbUrl: thumbSource?.thumbUrl || null,
        orientation: thumbSource?.orientation || null, width: thumbSource?.width || 0, height: thumbSource?.height || 0 };
      if (idx >= 0) state.images[idx] = next; else state.images.push(next);
      sortImagesStable(selectedNames);
      if (!next.thumbUrl) {
        try {
          const rs = await window.flashClipper.getThumbnailBatch([{path:next.path,mtimeMs:next.mtimeMs,size:next.size}]);
          const r = rs && rs[0];
          const live = state.images.find(x => x.name.toLowerCase() === next.name.toLowerCase());
          if (live && r?.ok) { live.thumbUrl=r.url; live.width=r.meta.width; live.height=r.meta.height; live.orientation=r.meta.orientation; }
        } catch (_) {}
      }
    }
    updateStats(); renderImages();
    el.orient.textContent = `${state.images.length} images loaded.`;
  }
  if (window.flashClipper.onFolderFileEvent) window.flashClipper.onFolderFileEvent(applyFolderFileEvent);

  async function loadFolder(path) { 
    try {
      if (!path || typeof path !== "string") throw new Error("Invalid folder path.");
      const imgs = await window.flashClipper.scanFolder(path);
      if (!Array.isArray(imgs)) throw new Error("Folder scan returned invalid data.");
      state.folderPath = path;
      state.usedFolderCount = await window.flashClipper.getUsedCount(path);
      // state.images = imgs.map((x) => ({
      //   ...x,
      //   thumbUrl: null,
      //   orientation: null,
      //   width: 0,
      //   height: 0,
      // }));
      state.images = imgs.map((x) => ({
          ...x,
          used: !!x.used || sessionUsedImages.has(x.path.toLowerCase()),
          thumbUrl: null,
          orientation: null,
          width: 0,
          height: 0,
      }));
      clearSelection();
      renderImages();
      el.empty.classList.toggle("hidden", state.images.length > 0);
      el.orient.textContent = state.images.length
        ? `${state.images.length} images loaded.`
        : "No folder loaded.";
      loadImageThumbs();
    } catch (e) {
      toast("Failed to load folder: " + e.message, "error");
    }
  }
  async function loadImageThumbs() {
    const items = state.images.map((x) => ({
      path: x.path,
      mtimeMs: x.mtimeMs,
      size: x.size,
    }));
    try {
      const rs = await window.flashClipper.getThumbnailBatch(items);
      for (const r of rs) {
        const i = state.images.findIndex((x) => x.path === r.path);
        if (i >= 0 && r.ok) {
          state.images[i].thumbUrl = r.url;
          state.images[i].width = r.meta.width;
          state.images[i].height = r.meta.height;
          state.images[i].orientation = r.meta.orientation;
        }
      }
      renderImages();
      updateStats();
    } catch (e) {
      toast("Thumbnail error: " + e.message, "error");
    }
  }
  el.refresh.onclick = async () => {
    if (el.refresh.disabled) return;
    if (!state.folderPath) return toast("Load an images folder first.", "warn");
    el.refresh.disabled = true;
    try {
      // Re-scan the real folder. This intentionally does not rely on the
      // current in-memory image list, so added/deleted/renamed files appear
      // exactly as they exist on disk.
      await loadFolder(state.folderPath);
      toast("↻ Images refreshed from folder.", "success");
    } catch (e) {
      toast("Refresh failed: " + (e && e.message ? e.message : e), "error");
    } finally {
      el.refresh.disabled = false;
    }
  };

  el.load.onclick = async () => {
    if (el.load.disabled) return;
    el.load.disabled = true;
    try {
      const p = await window.flashClipper.selectFolder();
      if (p) await loadFolder(p);
    } catch (e) {
      toast("Load Folder failed: " + (e && e.message ? e.message : e), "error");
    } finally {
      el.load.disabled = false;
      window.focus?.();
    }
  };
  el.clear.onclick = () => {
    state.folderPath = null;
    window.flashClipper.unwatchFolder?.();
    state.images = [];
    clearSelection();
    renderImages();
    el.empty.classList.remove("hidden");
    el.orient.textContent = "No folder loaded.";
  };
  async function getPS() {
    const r = await window.flashClipper.getSelection();
    if (!r.ok) throw new Error(r.error);
    return r.data;
  }
  function selectedImages() {
    return state.selectionOrder.map((i) => state.images[i]);
  }

  // AUTO WORK: compact multi-sheet configuration and sequential Photoshop production.
  const awSheetCount = document.getElementById("aw-sheet-count");
  const awRows = document.getElementById("aw-sheet-rows");
  const awOutput = document.getElementById("aw-output-path");
  const awStart = document.getElementById("aw-start");
  const awProgress = document.getElementById("aw-progress");
  const awRemaining = document.getElementById("aw-remaining-unmapped");
  const awManualRows = new Set();

  function awUniqueEligibleSelection() {
    const seen = new Set();
    return selectedImages().filter((im) => {
      if (!im || im.used || !im.path || seen.has(im.path)) return false;
      seen.add(im.path);
      return true;
    });
  }
  // Each numbered Layout Builder button may have multiple built-in models.
  // Expose those exact variants so AUTO WORK never silently randomizes them.
  const AW_LAYOUT_CHOICES = [
    { value: "1|default", label: "Layout 1 — Full Half" },
    { value: "2|vertical", label: "Layout 2 — Vertical Stack" },
    { value: "2|horizontal", label: "Layout 2 — Horizontal (Side-by-side)" },
    { value: "3|vertical", label: "Layout 3 — Vertical Stack" },
    { value: "3|horizontal", label: "Layout 3 — Horizontal Row" },
    { value: "4|default", label: "Layout 4 — 2 × 2 Grid" },
    { value: "5|default", label: "Layout 5 — 2 + 3 Model" },
    { value: "6|3x2", label: "Layout 6 — 3 Rows × 2 Columns" },
    { value: "6|2x3", label: "Layout 6 — 2 Rows × 3 Columns" },
    { value: "7|default", label: "Layout 7 — 2 + 3 + 2 Columns" },
    { value: "8|3-2-3", label: "Layout 8 — Columns 3 / 2 / 3" },
    { value: "8|2-3-3", label: "Layout 8 — Columns 2 / 3 / 3" },
    { value: "8|3-3-2", label: "Layout 8 — Columns 3 / 3 / 2" },
    { value: "9|default", label: "Layout 9 — 3 × 3 Grid" }
  ];
  function awLayoutOptions(value) {
    return AW_LAYOUT_CHOICES.map(choice =>
      `<option value="${choice.value}" ${String(value) === choice.value ? "selected" : ""}>${choice.label}</option>`
    ).join("");
  }
  function awChoiceCount(value) { return Number(String(value || "").split("|")[0]); }
  function updateAWLayoutCounts() {
    if (!awRows) return;
    let totalCapacity = 0;
    Array.from(awRows.querySelectorAll(".aw-sheet-row")).forEach((row) => {
      const left = awChoiceCount(row.querySelector(".aw-left")?.value);
      const right = awChoiceCount(row.querySelector(".aw-right")?.value);
      const leftCount = row.querySelector(".aw-left-count");
      const rightCount = row.querySelector(".aw-right-count");
      const rowTotal = row.querySelector(".aw-row-total");
      if (leftCount) leftCount.textContent = `${Number.isFinite(left) ? left : 0} photos`;
      if (rightCount) rightCount.textContent = `${Number.isFinite(right) ? right : 0} photos`;
      const capacity = (Number.isFinite(left) ? left : 0) + (Number.isFinite(right) ? right : 0);
      totalCapacity += capacity;
      if (rowTotal) rowTotal.textContent = `Sheet capacity: ${capacity} photos`;
    });
    const selected = awUniqueEligibleSelection().length;
    const withoutLayout = Math.max(0, selected - totalCapacity);
    if (awRemaining) {
      awRemaining.textContent = `Images without layouts: ${withoutLayout}`;
      awRemaining.classList.toggle("has-unmapped", withoutLayout > 0);
      awRemaining.classList.toggle("no-unmapped", withoutLayout === 0);
      awRemaining.title = `${selected} selected unused photos − ${totalCapacity} configured layout boxes`;
    }
  }
  function awDefaultPair(sheetIndex, sheetTotal) {
    const photos = awUniqueEligibleSelection().length;
    const base = Math.floor(photos / sheetTotal);
    const extra = sheetIndex < (photos % sheetTotal) ? 1 : 0;
    // Rapid Album has nine boxes per half, therefore 18 per sheet maximum.
    const perSheet = Math.max(2, Math.min(18, base + extra));
    const left = Math.max(1, Math.ceil(perSheet / 2));
    const right = Math.max(1, Math.floor(perSheet / 2));
    const defaults = { 1: "1|default", 2: "2|vertical", 3: "3|vertical", 4: "4|default", 5: "5|default", 6: "6|3x2", 7: "7|default", 8: "8|3-2-3", 9: "9|default" };
    return { left: defaults[left], right: defaults[right] };
  }
  function renderAutoWorkRows(resetDefaults = false) {
    if (!awRows) return;
    const count = Math.max(1, Math.min(100, Math.floor(Number(awSheetCount?.value) || 1)));
    if (awSheetCount) awSheetCount.value = String(count);
    const old = Array.from(awRows.querySelectorAll(".aw-sheet-row"));
    const configs = old.map((row) => ({
      left: row.querySelector(".aw-left")?.value || "4|default",
      right: row.querySelector(".aw-right")?.value || "4|default",
      name: row.querySelector(".aw-filename input")?.value || ""
    }));
    awRows.innerHTML = "";
    for (let i = 0; i < count; i++) {
      const defaults = awDefaultPair(i, count);
      const preserve = !resetDefaults && configs[i];
      const cfg = {
        left: preserve ? configs[i].left : defaults.left,
        right: preserve ? configs[i].right : defaults.right,
        name: preserve ? configs[i].name : `Sheet-${String(i + 1).padStart(2, "0")}`
      };
      const row = document.createElement("div");
      row.className = "aw-sheet-row";
      row.dataset.sheet = String(i + 1);
      row.innerHTML = `<h4>Sheet ${i + 1}</h4>
        <label>LEFT<select class="aw-left">${awLayoutOptions(cfg.left)}</select><small class="aw-side-count aw-left-count">${awChoiceCount(cfg.left)} photos</small></label>
        <label>RIGHT<select class="aw-right">${awLayoutOptions(cfg.right)}</select><small class="aw-side-count aw-right-count">${awChoiceCount(cfg.right)} photos</small></label>
        <small class="aw-row-total">Sheet capacity: ${awChoiceCount(cfg.left) + awChoiceCount(cfg.right)} photos</small>
        <label class="aw-filename">Save filename<input type="text" value="${String(cfg.name).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}" placeholder="Sheet-${String(i + 1).padStart(2,"0")}"></label>`;
      awRows.appendChild(row);
      if (preserve && awManualRows.has(i)) row.dataset.manual = "1";
      row.querySelectorAll(".aw-left,.aw-right").forEach((select) => {
        select.addEventListener("change", () => {
          row.dataset.manual = "1";
          awManualRows.add(i);
          updateAWLayoutCounts();
        });
      });
    }
  }
  function refreshAutoWorkDefaults() {
    if (!awRows || !awRows.children.length || awStart?.disabled) return;
    const count = Math.max(1, Math.min(100, Math.floor(Number(awSheetCount?.value) || 1)));
    Array.from(awRows.querySelectorAll(".aw-sheet-row")).forEach((row, i) => {
      if (row.dataset.manual === "1") return;
      const pair = awDefaultPair(i, count);
      const left = row.querySelector(".aw-left");
      const right = row.querySelector(".aw-right");
      if (left) left.value = pair.left;
      if (right) right.value = pair.right;
    });
  }
  if (awSheetCount) {
    awSheetCount.addEventListener("change", () => {
      awManualRows.clear();
      renderAutoWorkRows(true);
    });
    renderAutoWorkRows(true);
    autoWorkUiReady = true;
    updateAWLayoutCounts();
  }
  const awBrowse = document.getElementById("aw-browse-output");
  if (awBrowse) awBrowse.onclick = async () => {
    try {
      const folder = await window.flashClipper.selectFolder();
      if (folder && awOutput) awOutput.value = folder;
    } catch (e) { toast("Folder selection failed: " + (e.message || e), "error"); }
  };

  if (awStart) awStart.onclick = async () => {
    if (awStart.disabled) return;
    const list = awUniqueEligibleSelection();
    if (!list.length) return toast("Images tab mein unused photos select karo.", "warn");
    const outputFolder = String(awOutput?.value || "").trim();
    if (!outputFolder) return toast("Pehle output folder select karo.", "warn");
    const rows = Array.from(awRows?.querySelectorAll(".aw-sheet-row") || []);
    if (!rows.length) return toast("At least one sheet configure karo.", "warn");

    const configs = rows.map((row) => ({
      leftChoice: String(row.querySelector(".aw-left")?.value || ""),
      rightChoice: String(row.querySelector(".aw-right")?.value || ""),
      left: awChoiceCount(row.querySelector(".aw-left")?.value),
      right: awChoiceCount(row.querySelector(".aw-right")?.value),
      name: String(row.querySelector(".aw-filename input")?.value || "").trim().replace(/\.psd$/i, "")
    }));
    if (configs.some(c => !Number.isInteger(c.left) || !Number.isInteger(c.right) || c.left < 1 || c.left > 9 || c.right < 1 || c.right > 9 || !AW_LAYOUT_CHOICES.some(o => o.value === c.leftChoice) || !AW_LAYOUT_CHOICES.some(o => o.value === c.rightChoice)))
      return toast("LEFT aur RIGHT layout 1 se 9 ke beech select karo.", "warn");
    if (configs.some(c => !c.name || /[\\/:*?"<>|]/.test(c.name) || c.name === "." || c.name === ".."))
      return toast("Har sheet ka valid filename enter karo (without .psd).", "warn");
    const names = configs.map(c => c.name.toLowerCase());
    if (new Set(names).size !== names.length) return toast("Sheet filenames duplicate nahi hone chahiye.", "warn");

    const required = configs.reduce((sum, c) => sum + c.left + c.right, 0);
    if (list.length < required) {
      const missing = required - list.length;
      return toast(`${missing} photo's kam h... Please ${missing} more photos select karo.`, "warn");
    }
    if (list.length > required) {
      const extra = list.length - required;
      return toast(`${extra} extra photo(s) selected hain. Layout capacity ${required} hai. Sheets badhao ya layouts mein zyada boxes select karo.`, "warn");
    }

    // Reject existing PSDs before opening Photoshop, so no partially processed batch
    // is caused by an accidental overwrite.
    let check;
    try { check = await window.flashClipper.checkAutoWorkFiles(outputFolder, configs.map(c => c.name + ".psd")); }
    catch (e) { return toast("Output folder verify nahi ho paya: " + (e.message || e), "error"); }
    if (!check?.ok) return toast(check?.error || "Output folder verify nahi ho paya.", "error");
    if (check.exists?.length) return toast("Ye PSD file(s) pehle se exist karti hain: " + check.exists.join(", "), "warn");

    awStart.disabled = true;
    const usedPaths = new Set();
    let completedSheets = 0;
    let clippedPhotos = 0;
    try {
      for (let si = 0; si < configs.length; si++) {
        const cfg = configs[si];
        const photoCount = cfg.left + cfg.right;
        const batch = list.slice(clippedPhotos, clippedPhotos + photoCount);
        awProgress.textContent = `AUTO WORK PROCESSING\nSheet ${si + 1} / ${configs.length}\nCreating RAPID BG + Guidelines + LEFT/RIGHT layouts...`;
        const created = await window.flashClipper.rapidAction({
          action: "AUTO_WORK_SHEET", leftCount: cfg.left, rightCount: cfg.right,
          leftModel: cfg.leftChoice.split("|")[1], rightModel: cfg.rightChoice.split("|")[1],
          rounded: Math.random() < 0.5, stroke: true
        });
        if (!created?.ok) throw new Error(`Sheet ${si + 1} — RAPID BG/Layout creation failed: ${created?.error || "Photoshop returned no success result."}`);

        awProgress.textContent = `Sheet ${si + 1} / ${configs.length}\nVerifying real Photoshop clipping boxes...`;
        // AUTO_WORK_SHEET now returns IDs from the same Photoshop execution that
        // created the sheet. No second/third COM query is needed.
        const boxes = [
          ...(created.data?.leftLayers || []),
          ...(created.data?.rightLayers || [])
        ];
        const uniqueBoxIds = new Set(boxes.map(b => Number(b.id)));
        if (boxes.length !== photoCount || uniqueBoxIds.size !== photoCount) {
          throw new Error(`Sheet ${si + 1} — Photoshop verified ${boxes.length} unique clipping boxes, but ${photoCount} are required. This sheet will not be filled or saved.`);
        }

        awProgress.textContent = `Sheet ${si + 1} / ${configs.length}\nClipping ${photoCount} photos with the existing native Photoshop engine...\nLEFT → RIGHT`;
        const clipped = await window.flashClipper.clip({
          items: batch.map((im, i) => ({ imagePath: im.path, layerID: boxes[i].id })),
          smartObject: !!el.smart?.checked,
          scale: Number.parseFloat(el.scale?.value) || 1,
          folderPath: state.folderPath
        });
        if (!clipped?.ok) throw new Error(`Sheet ${si + 1} — native clipping failed: ${clipped?.error || "Unknown error"}`);
        const resultRows = clipped.data?.rows || [];
        const failed = resultRows.filter(r => r.status !== "OK");
        if (failed.length || resultRows.length !== batch.length)
          throw new Error(`Sheet ${si + 1} — ${failed.length || batch.length - resultRows.length} photo(s) failed native clipping. PSD was not saved.`);

        awProgress.textContent = `Sheet ${si + 1} / ${configs.length}\nSaving ${cfg.name}.psd...`;
        const savePath = outputFolder.replace(/[\\/]+$/, "") + pathSeparatorFor(outputFolder) + cfg.name + ".psd";
        const saved = await window.flashClipper.rapidAction({ action: "SAVE_SHEET", savePath });
        if (!saved?.ok) throw new Error(`Sheet ${si + 1} — PSD save failed: ${saved?.error || "Unknown error"}`);
        if (!/saved and verified/i.test(saved.data?.message || "")) {
          throw new Error(`Sheet ${si + 1} — Photoshop did not confirm that ${cfg.name}.psd exists on disk. Photos will NOT be marked USED.`);
        }

        // Only commit USED state after every native clip row and the PSD file
        // itself have been verified. The next sheet starts only after this point.
        const batchSuccessPaths = new Set(batch.map(im => im.path));
        await autoMoveClippedToUsed(batch, batchSuccessPaths);
        batch.forEach(im => usedPaths.add(im.path));
        clippedPhotos += batch.length;
        completedSheets++;
        updateStats();
        renderImages();
        awProgress.textContent = `Sheet ${si + 1} / ${configs.length} — SAVED & VERIFIED\n${cfg.name}.psd\n${clippedPhotos} / ${list.length} photos clipped and saved.\nStarting next sheet...`;
      }
      toast(`AUTO WORK completed: ${completedSheets} sheets, ${clippedPhotos} photos successfully clipped and saved.`, "success");
      awProgress.textContent = `AUTO WORK COMPLETED\n${completedSheets} Sheets Created\n${clippedPhotos} Photos Successfully Clipped`;
    } catch (e) {
      const reason = e && e.message ? e.message : String(e);
      toast("AUTO WORK stopped: " + reason, "error");
      awProgress.textContent = `AUTO WORK STOPPED\n${reason}\n${completedSheets} completed sheet(s) remain saved. ${usedPaths.size} photo(s) marked USED.`;
    } finally {
      updateStats();
      awStart.disabled = false;
    }
  };
  function pathSeparatorFor(folder) { return /\\/.test(folder) ? "\\" : "/"; }
  function removeSuccessful(rows) {
    const ok = new Set(
      rows.filter((r) => r.status === "OK").map((r) => r.imagePath),
    );
    state.selectionOrder = state.selectionOrder.filter(
      (i) => !ok.has(state.images[i].path),
    );
    state.selectedSet = new Set(state.selectionOrder);
  }
  // Successful clipping marks the thumbnail USED only. Physical movement is
  // intentionally reserved for the toolbar's explicit → Used button.
  // async function autoMoveClippedToUsed(list, successPaths) {
  //   if (!successPaths || !successPaths.size) return { moved: [], errors: [] };
  //   const successful = list.filter(im => successPaths.has(im.path));
  //   for (const im of successful) im.used = true;
  //   updateStats();
  //   renderImages();
  //   return { moved: [], errors: [], marked: successful.length };
  // }

  // Successful clipping marks images USED in current app session only.
  // Never physically moves files.
  async function autoMoveClippedToUsed(list, successPaths) {
      if (!successPaths || !successPaths.size) {
          return { moved: [], errors: [] };
      }

      const successful = list.filter(im =>
          successPaths.has(im.path)
      );

      for (const im of successful) {
          im.used = true;
          sessionUsedImages.add(im.path.toLowerCase());
      }

      updateStats();
      renderImages();

      return {
          moved: [],
          errors: [],
          marked: successful.length
      };
  }

  async function runClip(list) {
    const sel = await getPS();
    if (!sel.docOpen)
      throw new Error("Open a PSD/document in Photoshop first.");
    if (sel.count !== list.length)
      throw new Error(
        `Select ${list.length} Photoshop layout layer(s). Currently selected: ${sel.count}.`,
      );
    if (sel.layers.some((x) => x.isBackground))
      throw new Error("Background layer cannot be used as a clipping target.");
    const targetLayers = sel.layers.slice(0, list.length);
    const targetIds = targetLayers.map((x) => x.id);
    if (new Set(targetIds).size !== targetIds.length)
      throw new Error("Photoshop returned duplicate selected layer IDs. No images were clipped.");
    const r = await window.flashClipper.clip({
      items: list.map((im, i) => ({
        imagePath: im.path,
        layerID: targetLayers[i].id,
      })),
      smartObject: el.smart.checked,
      scale: parseFloat(el.scale.value),
      folderPath: state.folderPath,
    });
    if (!r.ok) throw new Error(r.error);
    return r.data;
  }
  el.clip.onclick = async () => {
    const list = selectedImages();
    if (!list.length) return toast("Select at least one image first.", "warn");
    el.clip.disabled = true;
    try {
      const d = await runClip(list);
      const successPaths = new Set((d.rows || [])
        .filter((row) => row.status === "OK")
        .map((row) => row.imagePath));
      await autoMoveClippedToUsed(list, successPaths);
      toast(
        d.failed
          ? `${d.success} succeeded, ${d.failed} failed.`
          : `✓ ${d.success} image(s) clipped successfully`,
        "success",
      );
    } catch (e) {
      toast("Clipping failed: " + e.message, "error");
    } finally {
      el.clip.disabled = false;
    }
  };
  async function quickClip(i) {
    if (state.images[i].used)
      return toast("Image is already marked as used.", "warn");
    selectOnly(i);
    try {
      const image = state.images[i];
      const d = await runClip([image]);
      const successPaths = new Set((d.rows || []).filter(row => row.status === "OK").map(row => row.imagePath));
      if (!successPaths.has(image.path)) throw new Error("Photoshop did not confirm this image was clipped.");
      await autoMoveClippedToUsed([image], successPaths);
      toast("✓ Image clipped and marked USED. Click → Used to move it.", "success");
    } catch (e) {
      toast("Clipping failed: " + e.message, "error");
    }
  }
  if (el.swap) el.swap.onclick = async () => {
    el.swap.disabled = true;
    try {
      const r = await runRapid({ action: "SWAP_SELECTED" }, "✓ Swapped selected clipped images");
      if (r) renderImages();
    } finally {
      el.swap.disabled = false;
    }
  };

  el.move.onclick = async () => {
    // Move ALL images currently marked USED/Clipped.
    // Selection has NO effect on this button.
    const list = state.images.filter((x) => x && x.used);
    if (!list.length)
      return toast("No Used/Clipped photos to move.", "warn");
    try {
      const r = await window.flashClipper.moveToUsed(
        state.folderPath,
        list.map((x) => x.name),
      );
      if (r.errors && r.errors.length) {
        const failed = new Set(r.errors.map((x) => x.fileName));
        for (const x of list) {
          if (failed.has(x.name)) x.used = true;
        }
      }
      // Refresh the folder so successfully moved files disappear from the
      // current Images tab and the USED count reflects the filesystem.
      // Remove successfully moved files from the current Images tab immediately.
      // They are now physically inside USED and must never remain visible here.
      if (r.moved && r.moved.length) {
        const movedSet = new Set(r.moved);
        state.images = state.images.filter((x) => !movedSet.has(x.name));
        clearSelection();
        renderImages();
        updateStats();
        el.empty.classList.toggle("hidden", state.images.length > 0);
        el.orient.textContent = state.images.length
          ? `${state.images.length} images loaded.`
          : "No images remaining in this folder.";
      }
      toast(`Moved ${r.moved.length} image(s) to USED.`, r.errors?.length ? "warn" : "success");
    } catch (e) {
      toast("Move failed: " + e.message, "error");
    }
  };

  if (el.moveUnused) el.moveUnused.onclick = async () => {
    const list = selectedImages();
    if (!list.length) return toast("Select image(s) first.", "warn");
    if (!state.folderPath) return toast("Load an images folder first.", "warn");
    try {
      const r = await window.flashClipper.moveToNotUsed(state.folderPath, list.map(x => x.name));
      if (r.errors && r.errors.length) {
        toast(`Moved ${r.moved.length}; ${r.errors.length} failed.`, "warn");
      } else {
        toast(`↩ Moved ${r.moved.length} image(s) to NOT USED.`, "success");
      }
      // The per-file watcher removes moved cards without rebuilding thumbnails.
    } catch (e) {
      toast("Move to Not Used failed: " + e.message, "error");
    }
  };

  // Tabs
  function activateTab(tab) {
    if (state.tab === "move" && tab !== "move") stopMoveHold?.();
    state.tab = tab;
    document
      .querySelectorAll(".tab")
      .forEach((x) => x.classList.toggle("active", x.dataset.tab === tab));
    document
      .querySelectorAll(".tab-panel")
      .forEach((x) => x.classList.toggle("active", x.id === tab + "-panel"));
    if (tab === "layouts") loadAssetKind("layouts");
    if (tab === "instructions") initInstructions();
    if (tab === "assets") {
      loadAssetKind("backgrounds");
      loadAssetKind("stickers");
      loadAssetKind("masks");
    }
  }
  document
    .querySelectorAll(".tab")
    .forEach((x) => (x.onclick = () => activateTab(x.dataset.tab)));

  // Instructions / Help Center
  function initInstructions() {
    const root = document.getElementById("instructions-panel");
    if (!root || root.dataset.ready === "1") return;
    root.dataset.ready = "1";
    root.querySelectorAll(".instruction-head").forEach((btn) => {
      btn.addEventListener("click", () => {
        const card = btn.closest(".instruction-card");
        if (!card) return;
        card.classList.toggle("collapsed");
        const icon = btn.lastElementChild;
        if (icon) icon.textContent = card.classList.contains("collapsed") ? "›" : "⌄";
      });
    });
    const input = document.getElementById("instructions-search");
    const reset = document.getElementById("instructions-reset");
    const empty = document.getElementById("instructions-empty");
    const cards = [...root.querySelectorAll(".instruction-card")];
    const apply = () => {
      const q = (input?.value || "").trim().toLowerCase();
      let visible = 0;
      cards.forEach((card) => {
        const hay = (card.dataset.search || "") + " " + (card.textContent || "");
        const show = !q || hay.toLowerCase().includes(q);
        card.classList.toggle("hidden-by-search", !show);
        if (show) visible++;
      });
      empty?.classList.toggle("hidden", visible > 0);
    };
    input?.addEventListener("input", apply);
    reset?.addEventListener("click", () => { if (input) input.value = ""; apply(); input?.focus(); });
    apply();
  }

  async function choosePath(key) {
    const p = await window.flashClipper.selectFolder();
    if (!p) return;
    state.settings[key] = p;
    await window.flashClipper.saveAssetSettings(state.settings);
    syncPaths();
    loadAssetKind(key);
  }
  async function clearPath(key) {
    state.settings[key] = "";
    await window.flashClipper.saveAssetSettings(state.settings);
    syncPaths();
    renderAssetGrid(key, []);
  }
  function syncPaths() {
    for (const k of ["backgrounds", "stickers", "masks"])
      $(k + "-path").value = state.settings[k] || "";
    $("layouts-path").value = state.settings.layouts || "";
  }
  async function loadAssetKind(kind) {
    const token = (state.loadTokens[kind] || 0) + 1;
    state.loadTokens[kind] = token;
    const path = state.settings[kind] || "";
    renderAssetGrid(kind, []);
    if (!path) return;
    try {
      const items = await window.flashClipper.scanAssetFolder(path, kind);
      if (state.loadTokens[kind] !== token || state.settings[kind] !== path)
        return;
      for (const it of items) it.thumbUrl = null;
      renderAssetGrid(kind, items);
      const list = items.map((x) => ({
        path: x.path,
        mtimeMs: x.mtimeMs,
        size: x.size,
      }));
      const rs = await window.flashClipper.getThumbnailBatch(list);
      if (state.loadTokens[kind] !== token || state.settings[kind] !== path)
        return;
      for (const r of rs) {
        const it = items.find((x) => x.path === r.path);
        if (it && r.ok) it.thumbUrl = r.url;
      }
      renderAssetGrid(kind, items);
    } catch (e) {
      if (state.loadTokens[kind] === token)
        toast("Asset thumbnail error: " + e.message, "error");
    }
  }
  const assetCache = {};
  function gridEl(kind) {
    return kind === "layouts" ? $("layouts-grid") : $(kind + "-grid");
  }
  function renderAssetGrid(kind, items) {
    assetCache[kind] = items;
    const grid = gridEl(kind);
    grid.innerHTML = "";
    grid.style.setProperty(
      "--asset-card-w",
      Math.round(150 * state.assetZoom) + "px",
    );
    grid.style.setProperty(
      "--asset-card-h",
      Math.round(145 * state.assetZoom) + "px",
    );
    if (kind !== "layouts")
      grid.style.setProperty(
        "--asset-card-w",
        Math.round(100 * state.assetZoom) + "px",
      );
    if (!items.length) {
      const d = document.createElement("div");
      d.style.cssText = "color:#777;padding:18px;font-size:11px";
      d.textContent = state.settings[kind]
        ? "No supported files found."
        : "Choose a folder to load assets.";
      grid.appendChild(d);
      return;
    }
    for (const item of items) {
      const c = document.createElement("div");
      c.className = "asset-card";
      const th = document.createElement("div");
      th.className = "asset-thumb";
      if (item.thumbUrl) {
        const im = new Image();
        im.src = item.thumbUrl;
        th.appendChild(im);
      } else if (item.ext === ".psd") {
        const p = document.createElement("div");
        p.className = "psd-icon";
        p.textContent = "PSD";
        th.appendChild(p);
      } else {
        const p = document.createElement("div");
        p.className = "psd-icon";
        p.textContent = "IMG";
        th.appendChild(p);
      }
      c.appendChild(th);
      const n = document.createElement("div");
      n.className = "asset-name";
      n.textContent = item.name;
      c.appendChild(n);
      c.title = item.path;
      c.ondblclick = () => placeAsset(item, kind);
      grid.appendChild(c);
    }
  }
  // Track the selected half explicitly so the chosen value is always passed
  // through to Photoshop, including clicks on the radio label text.
  let layoutPlacementSide = "left";
  document.querySelectorAll('input[name="layout-placement-side"]').forEach((radio) => {
    radio.addEventListener("change", () => {
      if (radio.checked) layoutPlacementSide = radio.value === "right" ? "right" : "left";
      document.querySelectorAll(".layout-placement-control label").forEach((label) => {
        label.classList.toggle("selected", label.querySelector("input")?.checked === true);
      });
    });
    radio.closest("label")?.addEventListener("click", () => {
      layoutPlacementSide = radio.value === "right" ? "right" : "left";
      radio.checked = true;
      radio.dispatchEvent(new Event("change", { bubbles: true }));
    });
  });

  // async function placeAsset(item, kind) {
  //   try {
  //     const placementSide = kind === "layouts" ? layoutPlacementSide : null;
  //     const r = await window.flashClipper.addAsset({
  //       filePath: item.path,
  //       kind,
  //       side: placementSide,
  //     });
  //     if (!r.ok) throw new Error(r.error || "Placement failed");
  //     toast(r.data.message || "Added to Photoshop.", "success");
  //   } catch (e) {
  //     toast("Photoshop placement failed: " + e.message, "error");
  //   }
  // }


  async function placeAsset(item, kind) {
    try {
      // Read the currently selected side directly from Layouts radio buttons.
      const side = document.querySelector(
        'input[name="layout-placement-side"]:checked'
      )?.value || "left";

      const r = await window.flashClipper.addAsset({
        filePath: item.path,
        kind: kind,
        side: kind === "layouts" ? side : null
      });

      if (!r.ok) {
        throw new Error(r.error || "Placement failed");
      }

      toast(
        kind === "layouts"
          ? `✓ Layout placed on ${side.toUpperCase()} side`
          : (r.data.message || "Added to Photoshop."),
        "success"
      );

    } catch (e) {
      toast("Photoshop placement failed: " + e.message, "error");
    }
  }



  // Layouts are explicitly double-click only.

  // settings controls
  autoWire();
  async function autoWire() {
    state.settings = await window.flashClipper.assetSettings();
    syncPaths();
    $("layouts-browse").onclick = () => choosePath("layouts");
    $("layouts-clear").onclick = () => clearPath("layouts");
    $("layouts-reload").onclick = async () => {
      const btn = $("layouts-reload");
      if (btn) btn.disabled = true;
      try {
        const r = await window.flashClipper.clearThumbnailCache();
        if (!r.ok) throw new Error(r.error || "Could not clear thumbnail cache.");
        await loadAssetKind("layouts");
        toast(`↻ Layouts rescanned — ${r.cleared || 0} thumbnail cache file(s) cleared.`, "success");
      } catch (e) {
        toast("Layout reload failed: " + e.message, "error");
      } finally {
        if (btn) btn.disabled = false;
      }
    };
    for (const k of ["backgrounds", "stickers", "masks"]) {
      document.querySelector(`[data-pick="${k}"]`).onclick = () =>
        choosePath(k);
      document.querySelector(`[data-clear="${k}"]`).onclick = () =>
        clearPath(k);
      document.querySelector(`[data-reload="${k}"]`).onclick = () =>
        loadAssetKind(k);
    }
    loadAssetKind("layouts");
    loadAssetKind("backgrounds");
    loadAssetKind("stickers");
    loadAssetKind("masks");
  }

  // -------------------------------------------------------------------------
  // Rapid Album + Layer Move integration
  // -------------------------------------------------------------------------
  let rapidMode = "premium";
  const rapidModeButtons = document.querySelectorAll("#rapid-mode .seg");
  rapidModeButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      rapidMode = btn.dataset.mode || "premium";
      rapidModeButtons.forEach((x) => x.classList.toggle("active", x === btn));
    });
  });

  async function runRapid(payload, successText) {
    try {
      const r = await window.flashClipper.rapidAction(payload);
      if (!r.ok) throw new Error(r.error || "Rapid Album action failed.");
      toast(successText || r.data?.message || "Done.", "success");
      return r;
    } catch (e) {
      toast(e.message || String(e), "error");
      return null;
    }
  }


  // AUTO SHEET: Rapid BG + balanced left/right Layout Builder + native clipping.
  const autoSheetBtn = document.getElementById("btn-auto-sheet");
  if (autoSheetBtn) autoSheetBtn.onclick = async () => {
    const list = selectedImages();
    if (!list.length) return toast("Images section se pehle images select karo.", "warn");
    if (list.length > 18) return toast("Ek RAPID SHEET mein maximum 18 images select karo (9 LEFT + 9 RIGHT).", "warn");
    autoSheetBtn.disabled = true;
    try {
      // The JSX action creates a fresh RAPID BG sheet and matching boxes on
      // both halves (e.g. 8 => 4+4, 9 => 4+5 or 5+4, 18 => 9+9).
      const created = await window.flashClipper.rapidAction({
        action: "AUTO_SHEET",
        imagePaths: list.map(im => im.path)
      });
      if (!created || !created.ok) throw new Error(created?.error || "RAPID BG AUTO SHEET create nahi hui.");

      const boxResult = await window.flashClipper.getRapidClipBoxes();
      if (!boxResult.ok) throw new Error(boxResult.error || "Layout boxes read nahi ho paye.");
      const boxes = (boxResult.data?.layers || []).filter(box => !box.occupied);
      // Fill visually from the left half to the right half; within each half,
      // go top-to-bottom and then left-to-right. Selected image order is kept.
      const xPositions = boxes.map(box => box.left).sort((a, b) => a - b);
      let splitX = Infinity;
      let largestGap = -1;
      for (let xi = 1; xi < xPositions.length; xi++) {
        const gap = xPositions[xi] - xPositions[xi - 1];
        if (gap > largestGap) {
          largestGap = gap;
          splitX = (xPositions[xi] + xPositions[xi - 1]) / 2;
        }
      }
      boxes.sort((a, b) => {
        const aSide = a.left < splitX ? 0 : 1;
        const bSide = b.left < splitX ? 0 : 1;
        if (aSide !== bSide) return aSide - bSide;
        return (Math.round(a.top) - Math.round(b.top)) || (a.left - b.left);
      });
      if (boxes.length < list.length) {
        throw new Error(`AUTO SHEET mein ${boxes.length} fillable boxes mile, ${list.length} images selected hain.`);
      }
      const clipped = await window.flashClipper.clip({
        items: list.map((im, i) => ({ imagePath: im.path, layerID: boxes[i].id })),
        smartObject: el.smart.checked,
        scale: parseFloat(el.scale.value),
        folderPath: state.folderPath,
      });
      if (!clipped.ok) throw new Error(clipped.error || "Images fill nahi hui.");
      const okPaths = new Set((clipped.data?.rows || []).filter(row => row.status === "OK").map(row => row.imagePath));
      await autoMoveClippedToUsed(list, okPaths);
      toast(`✓ RAPID BG sheet ready • ${okPaths.size}/${list.length} images clipped & moved to USED`, clipped.data?.failed ? "warn" : "success");
    } catch (e) {
      toast("AUTO SHEET failed: " + (e.message || String(e)), "error");
    } finally {
      autoSheetBtn.disabled = false;
    }
  };

  const saveSheetBtn = document.getElementById("btn-save-sheet");
  if (saveSheetBtn) saveSheetBtn.onclick = async () => {
    saveSheetBtn.disabled = true;
    try {
      const r = await window.flashClipper.rapidAction({ action: "SAVE_SHEET" });
      if (!r || !r.ok) throw new Error(r?.error || "Save failed.");
      toast(r.data?.message || "RAPID SHEET saved.", "success");
    } catch (e) {
      toast("SAVE failed: " + (e.message || String(e)), "error");
    } finally {
      saveSheetBtn.disabled = false;
    }
  };

  async function createRapidFile(useCustomSize) {
    const buttons = [document.getElementById("rapid-new-file"), document.getElementById("rapid-custom-create")].filter(Boolean);
    buttons.forEach((button) => { button.disabled = true; });
    try {
      let heightIn, widthIn;
      if (useCustomSize) {
        const customH = Number(document.getElementById("rapid-custom-height")?.value || 0);
        const customW = Number(document.getElementById("rapid-custom-width")?.value || 0);
        if (!(customH > 0 && customW > 0)) throw new Error("Enter both custom height and width.");
        heightIn = customH;
        widthIn = customW;
      } else {
        const chosen = document.querySelector('input[name="rapid-sheet-size"]:checked')?.value || "16x24";
        const dims = chosen.split("x").map(Number);
        heightIn = dims[0];
        widthIn = dims[1];
      }
      const labels = { premium: "Premium", half: "Half", rapid: "Rapid" };
      const r = await runRapid({ action: "NEW_FILE", mode: rapidMode, heightIn, widthIn, resolution: 250 },
        `✓ ${heightIn} × ${widthIn} inch ${labels[rapidMode] || "Premium"} file created at 250 DPI`);
      if (r && useCustomSize) {
        const ch = document.getElementById("rapid-custom-height");
        const cw = document.getElementById("rapid-custom-width");
        if (ch) ch.value = "";
        if (cw) cw.value = "";
      }
    } catch (e) {
      toast(e.message || String(e), "warn");
    } finally {
      buttons.forEach((button) => { button.disabled = false; });
    }
  }
  const rapidNewFile = document.getElementById("rapid-new-file");
  if (rapidNewFile) rapidNewFile.onclick = () => createRapidFile(false);
  const rapidCustomCreate = document.getElementById("rapid-custom-create");
  if (rapidCustomCreate) rapidCustomCreate.onclick = () => createRapidFile(true);

  // Images Toolbar → Fill: keep the original Clip pipeline untouched.
  // Fill only supplies automatically discovered RAPID_CLIP_BOX layer IDs to
  // the same `ps:clip` IPC used by the normal Clip button.
  if (el.fill) el.fill.onclick = async () => {
    const list = selectedImages();
    if (!list.length) return toast("Select images in serial order first.", "warn");
    el.fill.disabled = true;
    try {
      const sel = await getPS();
      if (!sel.docOpen) throw new Error("Open a PSD/document in Photoshop first.");
      const boxResult = await window.flashClipper.getRapidClipBoxes();
      if (!boxResult.ok) throw new Error(boxResult.error || "Could not read RAPID_CLIP_BOX layers.");
      const vResult = await window.flashClipper.getRapidClipBoxes(null, true);
      if (!vResult.ok) throw new Error(vResult.error || "Could not read RAPID_CLIP_BOX_V layers.");
      const normalBoxes = boxResult.data?.layers || [];
      const portraitBoxes = vResult.data?.layers || [];
      const boxes = [...normalBoxes, ...portraitBoxes];
      if (!boxes.length) throw new Error("No RAPID_CLIP_BOX / RAPID_CLIP_BOX_V layers found in Photoshop.");
      // Fill only empty boxes, in the Photoshop Layers-panel order.
      const emptyNormal = normalBoxes.filter(box => !box.occupied);
      const emptyPortrait = portraitBoxes.filter(box => !box.occupied);
      if (!emptyNormal.length && !emptyPortrait.length) throw new Error("All clipping boxes are already clipped.");

      // Orientation comes from thumbnails; read it now if not loaded yet.
      if (portraitBoxes.length) {
        const unknown = list.filter(im => !im.orientation);
        if (unknown.length) {
          const thumbs = await window.flashClipper.getThumbnailBatch(
            unknown.map(im => ({ path: im.path, mtimeMs: im.mtimeMs, size: im.size })));
          for (const t of thumbs) {
            const im = unknown.find(x => x.path === t.path);
            if (im && t.ok) im.orientation = t.meta.orientation;
          }
        }
      }

      // Pass 1: portrait images -> RAPID_CLIP_BOX_V.
      // Pass 2: everything left over -> normal RAPID_CLIP_BOX.
      const assigned = new Map();
      list.filter(im => im.orientation === "portrait")
        .slice(0, emptyPortrait.length)
        .forEach((im, i) => assigned.set(im.path, emptyPortrait[i].id));
      list.filter(im => !assigned.has(im.path))
        .slice(0, emptyNormal.length)
        .forEach((im, i) => assigned.set(im.path, emptyNormal[i].id));
      const used = list.filter(im => assigned.has(im.path));
      if (!used.length) throw new Error("Sirf RAPID_CLIP_BOX_V khaali hain, lekin selected images mein koi portrait photo nahi hai.");
      const r = await window.flashClipper.clip({
        items: used.map(im => ({ imagePath: im.path, layerID: assigned.get(im.path) })),
        smartObject: el.smart.checked,
        scale: parseFloat(el.scale.value),
        folderPath: state.folderPath,
      });
      if (!r.ok) throw new Error(r.error || "Fill clipping failed.");
      const successPaths = new Set((r.data?.rows || [])
        .filter(row => row.status === "OK")
        .map(row => row.imagePath));
      await autoMoveClippedToUsed(used, successPaths);
      const skipped = boxes.length - emptyNormal.length - emptyPortrait.length;
      const extra = list.length > used.length ? ` • ${list.length - used.length} image(s) had no matching empty box` : "";
      const skippedText = skipped ? ` • ${skipped} occupied box(es) skipped` : "";
      toast(`✓ Fill: ${r.data?.success || 0} image(s) clipped${skippedText}${extra}`, r.data?.failed ? "warn" : "success");
    } catch (e) {
      toast("Fill failed: " + e.message, "error");
    } finally {
      el.fill.disabled = false;
    }
  };

  const convertAutoSheet = document.getElementById("rapid-convert-auto-sheet");
  if (convertAutoSheet) convertAutoSheet.onclick = async () => {
    convertAutoSheet.disabled = true;
    try {
      const r = await window.flashClipper.convertAutoSheet(false);
      if (!r.ok) throw new Error(r.error || "Convert to AUTO SHEET failed.");
      toast("✓ Selected layers converted to RAPID_CLIP_BOX", "success");
    } catch (e) {
      toast("Convert to AUTO SHEET failed: " + e.message, "error");
    } finally {
      convertAutoSheet.disabled = false;
    }
  };

  const convertAutoSheetV = document.getElementById("rapid-convert-auto-sheet-v");
  if (convertAutoSheetV) convertAutoSheetV.onclick = async () => {
    convertAutoSheetV.disabled = true;
    try {
      const r = await window.flashClipper.convertAutoSheet(true);
      if (!r.ok) throw new Error(r.error || "Convert to AUTO SHEET - V failed.");
      toast("✓ Selected layers converted to RAPID_CLIP_BOX_V", "success");
    } catch (e) {
      toast("Convert to AUTO SHEET - V failed: " + e.message, "error");
    } finally {
      convertAutoSheetV.disabled = false;
    }
  };

  // Rapid Album numbered buttons intentionally create EMPTY layout boxes.
  // This mirrors the original Rapid Album.jsx 1..9 buttons: no Images-tab
  // selection is required; the button itself chooses the layout preset.
  // Rapid Album Layout Builder history controls. These shortcuts are scoped
  // strictly to the Rapid Album tab so the app does not hijack Photoshop's
  // normal Ctrl+Z / Ctrl+Shift+Z workflow in other tabs.
  async function rapidHistory(action, label) {
    const r = await runRapid({ action }, label);
    if (r) updateStats();
    return r;
  }

  const rapidUndoBtn = document.getElementById("rapid-layout-undo");
  const rapidRedoBtn = document.getElementById("rapid-layout-redo");
  if (rapidUndoBtn) rapidUndoBtn.onclick = () => rapidHistory("LAYOUT_UNDO", "↶ Layout undo");
  if (rapidRedoBtn) rapidRedoBtn.onclick = () => rapidHistory("LAYOUT_REDO", "↷ Layout redo");

  document.querySelectorAll("#rapid-layout-buttons button").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const count = Number(btn.dataset.layoutCount);
      const side = document.querySelector('input[name="rapid-side"]:checked')?.value || "left";
      const rounded = !!document.getElementById("rapid-rounded")?.checked;
      const stroke = document.getElementById("rapid-stroke")?.checked !== false;
      const r = await runRapid({
        action: "CREATE_LAYOUT_PRESET",
        preset: count,
        side,
        rounded,
        stroke
      }, `✓ Layout ${count} created on ${side.toUpperCase()}`);
      if (r) updateStats();
    });
  });

  // Images toolbar AUTO LEFT / RIGHT: choose the matching existing 1–9
  // preset, randomly choose rounded/normal corners, then immediately clip.
  async function createAutoSideLayout(side) {
    const list = selectedImages();
    const count = list.length;
    if (count < 1) return toast("Images section mein pehle 1–9 images select karo.", "warn");
    if (count > 9) return toast("AUTO LEFT / RIGHT ke liye maximum 9 images select karo.", "warn");

    const button = document.getElementById(side === "left" ? "rapid-auto-left" : "rapid-auto-right");
    if (button) button.disabled = true;
    try {
      const rounded = Math.random() < 0.5; // random rounded OR normal corners on every click
      const stroke = document.getElementById("rapid-stroke")?.checked !== false;
      const created = await window.flashClipper.rapidAction({
        action: "CREATE_LAYOUT_PRESET", preset: count, side, rounded, stroke
      });
      if (!created || !created.ok) throw new Error(created?.error || `AUTO ${side.toUpperCase()} layout create nahi hua.`);

      // Read boxes from the newly-created side group only, not older layouts.
      const boxResult = await window.flashClipper.getRapidClipBoxes(side);
      if (!boxResult || !boxResult.ok) throw new Error(boxResult?.error || "New layout boxes read nahi ho paye.");
      const boxes = (boxResult.data?.layers || []).filter(box => !box.occupied)
        .sort((a, b) => (Math.round(a.top) - Math.round(b.top)) || (a.left - b.left));
      if (boxes.length < count) throw new Error(`AUTO ${side.toUpperCase()}: ${boxes.length} empty boxes mile, ${count} images selected hain.`);

      const clipped = await window.flashClipper.clip({
        items: list.map((im, i) => ({ imagePath: im.path, layerID: boxes[i].id })),
        smartObject: el.smart.checked,
        scale: parseFloat(el.scale.value),
        folderPath: state.folderPath,
      });
      if (!clipped || !clipped.ok) throw new Error(clipped?.error || "Selected images clip nahi hui.");
      const okPaths = new Set((clipped.data?.rows || []).filter(row => row.status === "OK").map(row => row.imagePath));
      await autoMoveClippedToUsed(list, okPaths);
      toast(`✓ AUTO ${side.toUpperCase()} • Layout ${count} • ${okPaths.size}/${count} images clipped & moved to USED${rounded ? " • Rounded" : " • Normal corners"}`, clipped.data?.failed ? "warn" : "success");
    } catch (e) {
      toast(`AUTO ${side.toUpperCase()} failed: ` + (e.message || String(e)), "error");
    } finally {
      if (button) button.disabled = false;
    }
  }
  const autoLeftButton = document.getElementById("rapid-auto-left");
  const autoRightButton = document.getElementById("rapid-auto-right");
  if (autoLeftButton) autoLeftButton.addEventListener("click", () => createAutoSideLayout("left"));
  if (autoRightButton) autoRightButton.addEventListener("click", () => createAutoSideLayout("right"));

  const rapidNewGuide = document.getElementById("rapid-new-guide");
  if (rapidNewGuide) rapidNewGuide.onclick = async () => {
    const margin = Number(document.getElementById("rapid-margin")?.value || 1);
    if (!isFinite(margin) || margin <= 0) {
      toast("Enter a valid margin in inches.", "warn");
      return;
    }
    await runRapid({ action: "ADD_GUIDES", margin }, `✓ ${margin}" guide preset added`);
  };

  const rapidClearGuide = document.getElementById("rapid-clear-guide");
  if (rapidClearGuide) rapidClearGuide.onclick = async () => {
    await runRapid({ action: "CLEAR_GUIDES" }, "✓ All guides cleared");
  };

  // Sheet DPI buttons — uses the same no-resample resizeImage logic as Rapid Album.jsx.
  document.querySelectorAll("[data-sheet-dpi]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const dpi = Number(btn.dataset.sheetDpi);
      btn.disabled = true;
      try {
        const r = await window.flashClipper.rapidAction({ action: "SET_SHEET_DPI", dpi });
        if (!r || !r.ok) throw new Error((r && (r.error || r.message)) || "Could not set sheet DPI.");
        toast(`Sheet resolution set to ${dpi} DPI.`, "ok");
      } catch (e) {
        toast(e.message || String(e), "error");
      } finally {
        btn.disabled = false;
      }
    });
  });

  const moveStatus = document.getElementById("move-status");
  const moveDirections = {
    up: [0, -1],
    down: [0, 1],
    left: [-1, 0],
    right: [1, 0]
  };
  const MOVE_NORMAL = 10;
  const MOVE_SHIFT = 20;
  const MOVE_REPEAT_DELAY = 220;
  const MOVE_INTERVAL = 48;
  let moveHold = null;
  let moveInFlight = false;

  async function performMove(dirName, step) {
    const dir = moveDirections[dirName];
    if (!dir || moveInFlight) return;
    moveInFlight = true;
    try {
      const r = await window.flashClipper.moveSelected({ dx: dir[0] * step, dy: dir[1] * step });
      if (!r.ok) {
        if (moveStatus) moveStatus.textContent = r.error || "Move failed.";
      } else if (moveStatus) {
        moveStatus.textContent = `Moved ${step}px • Selected layer(s)`;
      }
    } catch (e) {
      if (moveStatus) moveStatus.textContent = e.message || String(e);
    } finally {
      moveInFlight = false;
    }
  }

  function stopMoveHold() {
    if (!moveHold) return;
    clearTimeout(moveHold.delayTimer);
    clearInterval(moveHold.repeatTimer);
    if (moveHold.sourceButton) moveHold.sourceButton.classList.remove("holding");
    moveHold = null;
  }

  function startMoveHold(dirName, shiftKey, sourceButton) {
    stopMoveHold();
    const step = shiftKey ? MOVE_SHIFT : MOVE_NORMAL;
    moveHold = { dirName, step, sourceButton, delayTimer: null, repeatTimer: null };
    if (sourceButton) sourceButton.classList.add("holding");

    // One physical click/key press = exactly ONE movement.
    performMove(dirName, step);

    // Only start continuous movement after the user keeps holding.
    moveHold.delayTimer = setTimeout(() => {
      if (!moveHold) return;
      moveHold.repeatTimer = setInterval(() => {
        if (moveHold) performMove(moveHold.dirName, moveHold.step);
      }, MOVE_INTERVAL);
    }, MOVE_REPEAT_DELAY);
  }

  document.querySelectorAll("#layer-dpad .move-key").forEach((btn) => {
    const start = (e) => {
      e.preventDefault();
      btn.setPointerCapture?.(e.pointerId);
      startMoveHold(btn.dataset.dir, e.shiftKey, btn);
    };
    const stop = (e) => {
      e?.preventDefault?.();
      stopMoveHold();
    };
    btn.addEventListener("pointerdown", start);
    btn.addEventListener("pointerup", stop);
    btn.addEventListener("pointercancel", stop);
  });

  const keyToDir = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
  document.addEventListener("keydown", (e) => {
    if (state.tab !== "move") return;
    const dir = keyToDir[e.key];
    if (!dir || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    if (e.repeat) return;
    startMoveHold(dir, e.shiftKey, null);
  });

  document.addEventListener("keyup", (e) => {
    if (state.tab !== "move") return;
    if (!keyToDir[e.key]) return;
    e.preventDefault();
    if (moveHold && !moveHold.sourceButton) stopMoveHold();
  });

  // Layer Move controls: Ctrl + mouse wheel zooms the D-pad in/out.
  const movePanel = document.getElementById("move-panel");
  const dpad = document.getElementById("layer-dpad");
  let moveZoom = 1;
  function applyMoveZoom() {
    if (dpad) dpad.style.setProperty("--move-zoom", moveZoom.toFixed(2));
  }
  if (movePanel) {
    movePanel.addEventListener("wheel", (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      moveZoom = Math.max(0.55, Math.min(1.65, moveZoom + (e.deltaY < 0 ? 0.10 : -0.10)));
      applyMoveZoom();
    }, { passive: false });
  }

  function adjustZoom(delta, kind) {
    if (kind === "images") {
      state.zoom = Math.max(0.55, Math.min(1.8, state.zoom + delta));
      renderImages();
    } else if (kind === "layouts") {
      state.assetZoom = Math.max(0.55, Math.min(1.6, state.assetZoom + delta));
      renderAssetGrid("layouts", assetCache.layouts || []);
    }
  }
  function handleCtrlWheel(e) {
    if (!e.ctrlKey) return;
    if (state.tab !== "images" && state.tab !== "layouts") return;
    e.preventDefault();
    adjustZoom(e.deltaY < 0 ? 0.1 : -0.1, state.tab);
  }
  el.viewport.addEventListener("wheel", handleCtrlWheel, { passive: false });
  $("layouts-grid").addEventListener("wheel", handleCtrlWheel, {
    passive: false,
  });
  document.addEventListener("keydown", (e) => {
    // Rapid Album Layout Builder owns Ctrl+Z / Ctrl+Shift+Z only while its
    // tab is active. Photoshop receives the real undo/redo action through JSX.
    if (state.tab === "rapid" && (e.ctrlKey || e.metaKey) && !e.altKey && !e.isComposing) {
      const key = e.key.toLowerCase();
      if (key === "z") {
        e.preventDefault();
        if (e.shiftKey) rapidHistory("LAYOUT_REDO", "↷ Layout redo");
        else rapidHistory("LAYOUT_UNDO", "↶ Layout undo");
        return;
      }
    }

    if (e.key === "Escape") {
      clearSelection();
      renderImages();
      closeContext();
    }
    // Enter on selected image(s) triggers the same clipping action as the Clip button.
    // Ignore Enter while typing in a form control.
    if (
      e.key === "Enter" &&
      state.tab === "images" &&
      !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey &&
      !["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(document.activeElement?.tagName)
    ) {
      const list = selectedImages();
      if (list.length) {
        e.preventDefault();
        el.clip.click();
      }
      return;
    }
    if (
      (e.ctrlKey || e.metaKey) &&
      e.key.toLowerCase() === "a" &&
      state.tab === "images"
    ) {
      e.preventDefault();
      state.selectionOrder = state.images
        .map((x, i) => (x.used ? -1 : i))
        .filter((i) => i >= 0);
      state.selectedSet = new Set(state.selectionOrder);
      updateStats();
      renderImages();
    }
  });
  // -------------------------------------------------------------------------
  // Voice Control
  // Always-listening mode is opt-in via the microphone button. The recognizer
  // listens for wake words while inactive, then accepts one command after the
  // wake word. After the command finishes it speaks a completion message and
  // returns to wake-word-only listening.
  // Command aliases and responses are loaded from voice_commands.json so the
  // command vocabulary can be edited without changing this JavaScript.
  // -------------------------------------------------------------------------
  const voiceBtn = document.getElementById("btn-voice");
  const voiceStatus = document.getElementById("voice-status");
  const voiceState = {
    enabled: false,
    armed: false,
    paused: false,
    speaking: false,
    recognition: null,
    config: null,
    responses: null,
    restartTimer: null,
    busy: false,
    commandQueue: [],
    queueRunning: false,
    selectionMode: false,
    selectionAction: null,
    focusIndex: 0,
    lastCommand: null,
  };

  function voiceNormalize(text) {
    return String(text || "")
      .toLowerCase()
      .replace(/[.,!?;:'’]+/g, " ")
      .replace(/\+/g, " plus ")
      .replace(/\bplease\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function randomItem(list) {
    return list[Math.floor(Math.random() * list.length)];
  }

  function voiceSetStatus(text, mode = "") {
    if (!voiceStatus) return;
    voiceStatus.textContent = text;
    if (voiceBtn) {
      voiceBtn.classList.toggle("listening", mode === "listening");
      voiceBtn.classList.toggle("armed", mode === "armed");
    }
  }

  async function voiceSpeak(text) {
    if (!text) return;
    voiceState.speaking = true;
    try {
      if (window.flashClipper?.speakVoice) {
        await window.flashClipper.speakVoice(text);
      }
    } catch (_) {}
    voiceState.speaking = false;
  }

  function voiceFindCommand(text) {
    const q = voiceNormalize(text);
    if (!q || !voiceState.config) return null;
    let best = null;
    let bestLen = -1;
    for (const cmd of voiceState.config.commands || []) {
      for (const alias of cmd.commands || []) {
        const a = voiceNormalize(alias);
        if (!a) continue;
        if (q === a || q.includes(a)) {
          if (a.length > bestLen) { best = cmd; bestLen = a.length; }
        }
      }
    }
    return best;
  }

  function voiceWakeRemainder(text) {
    const original = String(text || "");
    const q = voiceNormalize(original);
    if (!q || !voiceState.config) return null;
    const wakes = (voiceState.config?.wakeWords || []).map(voiceNormalize).filter(Boolean)
      .sort((a, b) => b.length - a.length);
    for (const w of wakes) {
      if (q === w) return "";
      if (q.startsWith(w + " ")) return q.slice(w.length).trim();
      const idx = q.indexOf(" " + w + " ");
      if (idx >= 0) return q.slice(idx + w.length + 2).trim();
    }
    return null;
  }

  function voiceCommandFromOption(option) {
    return (voiceState.config?.commands || []).find(c => c.option === option) || {
      option,
      taskName: option,
      commands: []
    };
  }

  function voiceEditDistance(a, b) {
    a = String(a || '').trim(); b = String(b || '').trim();
    if (a === b) return 0;
    const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1,
          prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      for (let j = 0; j < cur.length; j++) prev[j] = cur[j];
    }
    return prev[b.length];
  }

  function voicePhraseSimilarity(a, b) {
    const aa = voiceNormalize(a).split(/\s+/).filter(Boolean);
    const bb = voiceNormalize(b).split(/\s+/).filter(Boolean);
    if (!aa.length || !bb.length) return 0;
    const shortText = aa.join(' '), longText = bb.join(' ');
    const distance = voiceEditDistance(shortText, longText);
    const charScore = 1 - distance / Math.max(shortText.length, longText.length);
    let matched = 0;
    for (const w of aa) {
      if (bb.some(x => x === w || (w.length >= 4 && x.length >= 4 &&
          voiceEditDistance(w, x) <= (Math.max(w.length, x.length) >= 7 ? 2 : 1)))) matched++;
    }
    return Math.max(charScore, (matched / aa.length) * 0.92);
  }

  function voiceResponseMatch(text) {
    const q = voiceNormalize(text);
    if (!q || !voiceState.responses?.enabled) return null;
    let best = null, bestScore = 0;
    for (const item of voiceState.responses.replies || []) {
      for (const phrase of item.user || []) {
        const a = voiceNormalize(phrase);
        if (!a) continue;
        if (q === a || q.includes(a)) {
          const score = 1.2 + a.length / 1000;
          if (score > bestScore) { best = item; bestScore = score; }
          continue;
        }
        const score = voicePhraseSimilarity(q, a);
        const tokens = a.split(/\s+/).length;
        const threshold = tokens <= 1 ? 0.92 : (tokens === 2 ? 0.78 : 0.70);
        if (score >= threshold && score > bestScore) { best = item; bestScore = score; }
      }
    }
    return best;
  }

  function voiceIsPausePhrase(text) {
    const q = voiceNormalize(text);
    if (!q) return false;
    return /^(?:ruko(?:\s+flash)?|wait(?:\s+flash)?|flash\s+wait|wait\s+flash|no\s+commands?|commands?\s+(?:mat|not)\s+lo|command\s+mat\s+lo|wait\s+karo|ruko\s+zara|ek\s+(?:minute|mintue|mint)\s+ruko|one\s+minute\s+wait|one\s+minute\s+ruko|flash\s+ruko|flash\s+pause|pause\s+flash)$/.test(q);
  }

  function voiceIsResumePhrase(text) {
    const q = voiceNormalize(text);
    if (!q) return false;
    const wakes = (voiceState.config?.wakeWords || []).map(voiceNormalize).filter(Boolean);
    return wakes.some(w => q === w || q === `hey ${w}` || q === `activate ${w}`);
  }

  function voiceSelectRange(start, end) {
    if (!state.images.length) throw new Error("Images load karo pehle.");
    const a = Math.max(1, Math.min(state.images.length, Math.min(start, end)));
    const b = Math.max(1, Math.min(state.images.length, Math.max(start, end)));
    for (let n = a; n <= b; n++) {
      const idx = n - 1;
      if (!state.selectedSet.has(idx)) state.selectedSet.add(idx);
      if (!state.selectionOrder.includes(idx)) state.selectionOrder.push(idx);
    }
    voiceState.focusIndex = b - 1;
    state.anchorIndex = voiceState.focusIndex;
    renderImages();
    voiceScrollToFocus();
    toast(`✓ Selected images #${a} to #${b} (${b - a + 1} images)`, "success");
  }

  function voiceUnselectFocused() {
    if (!state.images.length) throw new Error("Images load karo pehle.");
    const idx = Math.max(0, Math.min(state.images.length - 1, voiceState.focusIndex));
    if (!state.selectedSet.has(idx)) {
      toast(`Image #${idx + 1} already unselected.`, "info");
      return;
    }
    state.selectedSet.delete(idx);
    state.selectionOrder = state.selectionOrder.filter(i => i !== idx);
    state.anchorIndex = idx;
    renderImages();
    toast(`✓ Unselected image #${idx + 1}`, "success");
  }

  function voiceSelectAllImages() {
    if (!state.images.length) throw new Error("Images load karo pehle.");
    state.selectedSet = new Set(state.images.map((_, i) => i));
    state.selectionOrder = state.images.map((_, i) => i);
    state.anchorIndex = state.images.length - 1;
    voiceState.focusIndex = state.images.length - 1;
    renderImages();
    voiceScrollToFocus();
    toast(`✓ Selected all ${state.images.length} images`, "success");
  }

  function voiceParseSelectionBatch(text) {
    const q = voiceNormalize(text);
    const n = '(\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|ek|do|teen|char|chaar|paanch|panch|che|chhe|chhah|saat|aath|nau)';
    // "serially 10", "start selection serially 10", "serial 10"
    let m = q.match(new RegExp('(?:start\\s+selection\\s+)?(?:select\\s+)?(?:serially|serial|sequentially|from\\s+start)\\s+' + n + '(?:\\s+(?:images?|photos?))?(?:\\s+(?:select|select\\s+karo))?$'));
    if (m) {
      const end = voiceNumberValue(m[1]);
      if (end) return { type: 'serial', start: 1, end };
    }
    // "N se N tak select karo", "N to N select", "select N through N"
    m = q.match(new RegExp('(?:select\\s+)?' + n + '\\s+(?:se|to|through|till|upto|up\\s+to)\\s+' + n + '(?:\\s+(?:images?|photos?))?(?:\\s+(?:select|select\\s+karo))?$'));
    if (m) {
      const a = voiceNumberValue(m[1]);
      const b = voiceNumberValue(m[2]);
      if (a && b) return { type: 'range', start: a, end: b };
    }
    return null;
  }

  function voiceEnterSelectionMode(action) {
    if (!state.images.length) throw new Error("Images load karo pehle.");
    // If no action was specified, keep the last Clip/Fill action. Clip is the safe default.
    if (action !== "clip_photos" && action !== "fill_photos") {
      action = (voiceState.lastCommand?.option === "fill_photos") ? "fill_photos" : "clip_photos";
    }
    voiceState.selectionMode = true;
    voiceState.selectionAction = action;
    voiceState.focusIndex = Math.max(0, Math.min(state.images.length - 1, Number.isInteger(voiceState.focusIndex) ? voiceState.focusIndex : 0));
    voiceSetStatus(`${action === "clip_photos" ? "Clip" : "Fill"} selection ready`, "armed");
    renderImages();
    voiceScrollToFocus();
    const number = voiceState.focusIndex + 1;
    toast(`🎯 Selection ready. Focus image #${number}. Bolo Next, Back, Select, ya image number.`, "success");
  }

  function voiceExitSelectionMode() {
    voiceState.selectionMode = false;
    voiceState.selectionAction = null;
    renderImages();
    voiceSetStatus("Listening", "listening");
  }

  function voiceScrollToFocus() {
    if (!state.images.length) return;
    recompute();
    const row = Math.floor(voiceState.focusIndex / state.columns);
    const top = row * state.rowHeight;
    const bottom = top + state.cardSize + state.gap;
    const viewTop = el.viewport.scrollTop;
    const viewBottom = viewTop + el.viewport.clientHeight;
    if (top < viewTop) el.viewport.scrollTop = Math.max(0, top - state.gap);
    else if (bottom > viewBottom) el.viewport.scrollTop = Math.max(0, bottom - el.viewport.clientHeight + state.gap);
  }

  function voiceFocusMove(delta) {
    if (!state.images.length) return;
    voiceState.focusIndex = Math.max(0, Math.min(state.images.length - 1, voiceState.focusIndex + delta));
    renderImages();
    voiceScrollToFocus();
    voiceSetStatus(`Focus image #${voiceState.focusIndex + 1}`, "armed");
  }

  function voiceSelectFocused() {
    if (!state.images.length) throw new Error("No images loaded.");
    const i = voiceState.focusIndex;
    if (!state.selectedSet.has(i)) {
      state.selectedSet.add(i);
      if (!state.selectionOrder.includes(i)) state.selectionOrder.push(i);
    }
    state.anchorIndex = i;
    renderImages();
    const img = state.images[i];
    toast(`✓ Selected #${i + 1}: ${img?.name || "image"} (${state.selectionOrder.length} selected)`, "success");
  }

  function voiceSelectNumbers(text) {
    if (!state.images.length) return false;
    const q = voiceNormalize(text);
    const small = {
      zero:0, one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9,
      ten:10, eleven:11, twelve:12, thirteen:13, fourteen:14, fifteen:15, sixteen:16,
      seventeen:17, eighteen:18, nineteen:19, twenty:20, thirty:30, forty:40, fifty:50,
      sixty:60, seventy:70, eighty:80, ninety:90
    };
    const nums = [];
    const digitMatches = q.match(/\d+/g) || [];
    for (const n of digitMatches) nums.push(Number(n));
    const tokens = q.split(/\s+/).filter(Boolean);
    let i = 0;
    while (i < tokens.length) {
      const t = tokens[i];
      if (small[t] != null) {
        let n = small[t];
        if (small[t] >= 20 && small[t] % 10 === 0 && small[tokens[i + 1]] != null && small[tokens[i + 1]] < 10) {
          n += small[tokens[i + 1]];
          i++;
        }
        nums.push(n);
      }
      i++;
    }
    const valid = [...new Set(nums)].filter(n => Number.isInteger(n) && n >= 1 && n <= state.images.length);
    if (!valid.length) return false;
    if (valid.length === 1) {
      voiceState.focusIndex = valid[0] - 1;
      renderImages();
      voiceScrollToFocus();
      voiceSetStatus(`Focus image #${valid[0]}`, "armed");
      toast(`🎯 Focus image #${valid[0]}. Bolo Select.`, "success");
      return true;
    }
    for (const n of valid) {
      const idx = n - 1;
      if (!state.selectedSet.has(idx)) state.selectedSet.add(idx);
      if (!state.selectionOrder.includes(idx)) state.selectionOrder.push(idx);
      voiceState.focusIndex = idx;
    }
    state.anchorIndex = voiceState.focusIndex;
    voiceScrollToFocus();
    renderImages();
    voiceScrollToFocus();
    toast(`✓ Selected ${valid.length} image(s): ${valid.join(", ")}`, "success");
    return true;
  }

  function voiceSelectionTaskName() {
    return voiceState.selectionAction === "fill_photos" ? "Fill photos" : "Clip photos";
  }

  async function voiceRunSelectionAction() {
    const action = voiceState.selectionAction;
    if (!action) throw new Error("No Clip/Fill selection action is active.");
    const cmd = voiceCommandFromOption(action);
    voiceState.selectionMode = false;
    voiceState.selectionAction = null;
    renderImages();
    await voiceRunCommand(cmd);
  }

  function voiceSetUsed(want) {
    const list = selectedImages();
    if (!list.length) throw new Error("Select image(s) first.");
    for (const img of list) img.used = want;
    updateStats();
    renderImages();
    toast(want ? `Marked ${list.length} image(s) as Used.` : `Marked ${list.length} image(s) as Unused.`, "success");
  }

  async function voiceRunLayoutVoice(count, side) {
    if (count < 1 || count > 9) throw new Error("Layout number 1 se 9 ke beech hona chahiye.");
    const sideRadio = document.querySelector(`input[name="rapid-side"][value="${side}"]`);
    if (sideRadio) sideRadio.checked = true;
    const rounded = !!document.getElementById("rapid-rounded")?.checked;
    const stroke = document.getElementById("rapid-stroke")?.checked !== false;
    const r = await runRapid({ action: "CREATE_LAYOUT_PRESET", preset: count, side, rounded, stroke }, `Layout ${count} ${side.toUpperCase()} me bana diya.`);
    if (!r) throw new Error(`Layout ${count} create nahi hua.`);
  }

  function voiceNumberValue(token) {
    const map = {
      one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
      eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
      fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
      nineteen: 19, twenty: 20, ek: 1, do: 2, teen: 3, char: 4, chaar: 4,
      paanch: 5, panch: 5, che: 6, chhe: 6, chhah: 6, saat: 7, aath: 8,
      nau: 9, no: 9
    };
    const t = String(token || '').toLowerCase();
    if (/^\d+$/.test(t)) return Number(t);
    return map[t] || null;
  }

  function voiceParseLayout(text) {
    const q = voiceNormalize(text)
      .replace(/\b(lite|rite|rightt|riht|right side|right hand|rightside|daaye|daen|dayen)\b/g, 'right')
      .replace(/\b(leftt|lefft|left side|left hand|leftside|baaye|baen|bayen)\b/g, 'left');
    const n = '(one|two|three|four|five|six|seven|eight|nine|1|2|3|4|5|6|7|8|9|ek|do|teen|char|chaar|paanch|panch|che|chhe|chhah|saat|aath|nau)';
    const patterns = [
      new RegExp('\\b(left|right)\\b(?:\\s+(?:side|me|mein|par|wala|waala))?\\s+' + n + '\\s*(?:box(?:es)?|layout(?:s)?|photo(?:s)?|images?)?\\b'),
      new RegExp('\\b' + n + '\\b\\s*(?:box(?:es)?|layout(?:s)?|photo(?:s)?|images?)?\\s*(?:on|in|to|for|at)?\\s*\\b(left|right)\\b'),
      new RegExp('\\b(?:layout|boxes|box|photo|photos)\\s*' + n + '\\s*(?:on|in|to|for|at)?\\s*\\b(left|right)\\b'),
      new RegExp('\\b(left|right)\\b\\s*(?:side|half)?\\s*(?:layout|boxes|box)\\s*' + n + '\\b')
    ];
    for (let i = 0; i < patterns.length; i++) {
      const m = q.match(patterns[i]);
      if (!m) continue;
      let side, rawNum;
      if (m[1] === 'left' || m[1] === 'right') { side = m[1]; rawNum = m[2]; }
      else { rawNum = m[1]; side = m[2]; }
      const count = voiceNumberValue(rawNum);
      if (side && count >= 1 && count <= 9) return { count, side };
    }
    return null;
  }

  function voiceParseScale(text) {
    const q = voiceNormalize(text).replace(/\bpoint\b/g, '.').replace(/\b(.)\s+5\b/g, '$1.5');
    const m = q.match(/(?:^|\s)(1(?:\.0)?|1\.1|1\.2|1\.5|2)(?:\s*x|x)(?:\s|$)/);
    if (m) return Number(m[1]);
    if (/\b(?:one|1)\s*(?:times|time)\b/.test(q)) return 1;
    if (/\b(?:one point one|1 point 1)\b/.test(q)) return 1.1;
    if (/\b(?:one point two|1 point 2)\b/.test(q)) return 1.2;
    if (/\b(?:one point five|1 point 5)\b/.test(q)) return 1.5;
    if (/\b(?:two|2)\s*(?:times|time)\b/.test(q)) return 2;
    return null;
  }

  function voiceScaleCommand(text) {
    const q = voiceNormalize(text);
    const scale = voiceParseScale(q);
    if (scale == null) return null;
    if (/\b(?:smart|smart object|smart-object|s object|s-object)\b/.test(q) && /\b(?:clip|fill)\b/.test(q)) {
      return { action: /\bfill\b/.test(q) ? 'fill' : 'clip', scale, smart: true };
    }
    if (/\bfill\b/.test(q)) return { action: 'fill', scale, smart: false };
    if (/\bclip\b/.test(q)) return { action: 'clip', scale, smart: false };
    if (/\b(?:scale|zoom)\b/.test(q)) return { action: 'set', scale, smart: null };
    return null;
  }

  function voiceSmartAction(text) {
    const q = voiceNormalize(text);
    const smart = /\b(?:smart|smart object|smart-object|s object|s-object|smartly)\b/.test(q);
    if (!smart) return null;
    if (/\bfill\b/.test(q)) return 'fill';
    if (/\bclip\b/.test(q)) return 'clip';
    return null;
  }

  async function voiceRunClipFillVoice(action, scale, smartObject) {
    const previousScale = el.scale?.value;
    const previousSmart = !!el.smart?.checked;
    try {
      if (el.scale && scale != null) el.scale.value = String(scale);
      if (el.smart) el.smart.checked = !!smartObject;
      const cmd = voiceCommandFromOption(action === 'fill' ? 'fill_photos' : 'clip_photos');
      await voiceRunCommand(cmd);
    } finally {
      if (el.scale && previousScale != null) el.scale.value = previousScale;
      if (el.smart) el.smart.checked = previousSmart;
    }
  }

  async function voiceRunCommand(cmd) {
    const option = cmd.option;
    switch (option) {
      case "refresh_images":
        if (!state.folderPath) throw new Error("Load an images folder first.");
        await loadFolder(state.folderPath);
        toast("↻ Images refreshed from folder.", "success");
        return;
      case "fill_photos":
        if (el.fill?.onclick) { await el.fill.onclick(); return; }
        throw new Error("Fill button is unavailable.");
      case "clip_photos":
        if (el.clip?.onclick) { await el.clip.onclick(); return; }
        throw new Error("Clip button is unavailable.");
      case "select_all":
        voiceSelectAllImages();
        return;
      case "unselect_focused":
        voiceUnselectFocused();
        return;
      case "stop_selection":
        if (voiceState.selectionMode) {
          voiceExitSelectionMode();
          await voiceSpeak("Selection mode stopped");
        } else {
          await voiceSpeak("Selection mode is not active");
        }
        return;
      case "move_to_used":
        if (el.move?.onclick) { await el.move.onclick(); return; }
        throw new Error("Move to Used button is unavailable.");
      case "move_to_not_used":
        if (el.moveUnused?.onclick) { await el.moveUnused.onclick(); return; }
        throw new Error("Move to Not Used button is unavailable.");
      case "mark_used":
        voiceSetUsed(true); return;
      case "mark_unused":
        voiceSetUsed(false); return;
      case "smart_clip":
        await voiceRunClipFillVoice("clip", parseFloat(el.scale?.value || "1"), true); return;
      case "smart_fill":
        await voiceRunClipFillVoice("fill", parseFloat(el.scale?.value || "1"), true); return;
      case "scale_1":
        if (el.scale) el.scale.value = "1"; toast("✓ Scale set to 1x", "success"); return;
      case "scale_1_1":
        if (el.scale) el.scale.value = "1.1"; toast("✓ Scale set to 1.1x", "success"); return;
      case "scale_1_2":
        if (el.scale) el.scale.value = "1.2"; toast("✓ Scale set to 1.2x", "success"); return;
      case "scale_1_5":
        if (el.scale) el.scale.value = "1.5"; toast("✓ Scale set to 1.5x", "success"); return;
      case "scale_2":
        if (el.scale) el.scale.value = "2"; toast("✓ Scale set to 2x", "success"); return;
      case "swap_photos":
        if (el.swap?.onclick) { await el.swap.onclick(); return; }
        throw new Error("Swap button is unavailable.");
      case "new_premium":
      case "new_half":
      case "new_rapid": {
        const mode = option === "new_half" ? "half" : option === "new_rapid" ? "rapid" : "premium";
        const b = document.querySelector(`#rapid-mode .seg[data-mode="${mode}"]`);
        if (b) b.click();
        if (rapidNewFile?.onclick) { await rapidNewFile.onclick(); return; }
        throw new Error("New File button is unavailable.");
      }
      case "convert_auto_sheet": {
        if (convertAutoSheet?.onclick) { await convertAutoSheet.onclick(); return; }
        throw new Error("AUTO SHEET button is unavailable.");
      }
      case "undo": { const r = await rapidHistory("LAYOUT_UNDO", "↶ Layout undo"); if (!r) throw new Error("Undo failed."); return r; }
      case "redo": { const r = await rapidHistory("LAYOUT_REDO", "↷ Layout redo"); if (!r) throw new Error("Redo failed."); return r; }
      case "dpi_200":
      case "dpi_250":
      case "dpi_300": {
        const dpi = Number(option.split("_")[1]);
        const r = await runRapid({ action: "SET_SHEET_DPI", dpi }, `✓ Sheet resolution set to ${dpi} DPI.`);
        if (!r) throw new Error(`Could not set ${dpi} DPI.`);
        return r;
      }
      case "center_guides": {
        const r = await runRapid({ action: "ADD_GUIDES", margin: 1 }, "✓ Center guides added");
        if (!r) throw new Error("Center guides failed.");
        return r;
      }
      case "clear_guides": {
        const r = await runRapid({ action: "CLEAR_GUIDES" }, "✓ All guides cleared");
        if (!r) throw new Error("Clear guides failed.");
        return r;
      }
      default:
        if (/^layout_[1-9]$/.test(option)) {
          const count = Number(option.split("_")[1]);
          // A voice layout command can carry its own side. Never fall back to
          // the currently checked radio when the user explicitly said Left/Right.
          const side = cmd._voiceSide || document.querySelector('input[name="rapid-side"]:checked')?.value || "left";
          const sideRadio = document.querySelector(`input[name="rapid-side"][value="${side}"]`);
          if (sideRadio) sideRadio.checked = true;
          const rounded = !!document.getElementById("rapid-rounded")?.checked;
          const stroke = document.getElementById("rapid-stroke")?.checked !== false;
          const r = await runRapid({ action: "CREATE_LAYOUT_PRESET", preset: count, side, rounded, stroke }, `✓ Layout ${count} created on ${side.toUpperCase()}`);
          if (!r) throw new Error(`Layout ${count} could not be created.`);
          return;
        }
        throw new Error(`Unknown voice command: ${option}`);
    }
  }

  function voiceIsGlobalStopSelection(text) {
    const q = voiceNormalize(text);
    return /^(?:stop|cancel|exit)(?:\s+the)?\s+selection(?:\s+mode)?$/.test(q) ||
           /^(?:selection|select(?:ion)?)\s+(?:stop|cancel|exit)(?:\s+mode)?$/.test(q) ||
           /^(?:stop|cancel|exit)\s+select(?:ing|ion)?$/.test(q);
  }

  async function voiceHandleSelectionTranscript(text) {
    const q = voiceNormalize(text);
    // Selection navigation is a lightweight voice grammar. Do not let a
    // Photoshop command currently running block the next spoken selection
    // command; the action itself is queued/executed after recognition.
    if (!q || !voiceState.selectionMode) return false;

    if (/^(selection )?(stop|cancel|exit)( selection)?$/.test(q)) {
      voiceExitSelectionMode();
      voiceSetStatus("Active — listening", "armed");
      toast("✓ Selection mode stopped — Flash is still listening.", "success");
      return true;
    }
    if (/^(next|next image|next photo|aage|aage jao|next next)$/.test(q)) {
      voiceFocusMove(1);
      return true;
    }
    if (/^(back|previous|previous image|previous photo|prev|peeche|pichla|back back)$/.test(q)) {
      voiceFocusMove(-1);
      return true;
    }
    if (/^(select|select it|isko select karo|select karo|choose|choose it)$/.test(q)) {
      voiceSelectFocused();
      return true;
    }

    // "select 3", "image 3 select", "3 select" => select that exact thumbnail.
    const selectNumberMatch = q.match(/^(?:select|choose|image)?\s*(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\s*(?:image)?\s*(?:select|choose|karo)?$/);
    if (selectNumberMatch) {
      const numWords = {one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19,twenty:20};
      const n = Number(selectNumberMatch[1]) || numWords[selectNumberMatch[1]];
      if (n >= 1 && n <= state.images.length) {
        voiceState.focusIndex = n - 1;
        renderImages();
        voiceScrollToFocus();
        voiceSelectFocused();
        return true;
      }
    }

    // "1", "2", "3" or "one two three" selects those image cards directly.
    if (voiceSelectNumbers(q)) return true;

    if (/^(?:start\s+(?:a\s+)?selection(?:\s+mode)?|selection\s+(?:start|mode)(?:\s+karo)?|start\s+select(?:ion|ing)(?:\s+mode)?(?:\s+karo)?|select(?:ion)?\s+mode\s+(?:start|shuru)(?:\s+karo)?)$/.test(q)) {
      voiceEnterSelectionMode();
      return true;
    }
    const cmd = voiceFindCommand(q);
    if (cmd && (cmd.option === "clip_photos" || cmd.option === "fill_photos")) {
      await voiceRunSelectionAction();
      return true;
    }
    if (/^(clip|clip photos|photos clip karo)$/.test(q) && voiceState.selectionAction === "clip_photos") {
      await voiceRunSelectionAction();
      return true;
    }
    if (/^(fill|fill photos|photos fill karo)$/.test(q) && voiceState.selectionAction === "fill_photos") {
      await voiceRunSelectionAction();
      return true;
    }
    return false;
  }

  function voiceIsStopPhrase(text) {
    const q = voiceNormalize(text);
    return /^(?:thats it flash|that s it flash|stop flash|stop listening flash|flash stop|flash off|voice off)$/.test(q);
  }

  async function voiceHandleTranscript(transcript) {
    if (!voiceState.enabled) return;
    const raw = String(transcript || '').trim();
    if (!raw) return;

    // Pause command intake without stopping the microphone. Flash remains
    // awake in the background and resumes when a wake/activation phrase is heard.
    if (voiceIsStopPhrase(raw) && (voiceState.armed || voiceState.paused)) {
      voiceState.armed = false;
      voiceState.paused = false;
      voiceState.selectionMode = false;
      voiceState.selectionAction = null;
      voiceState.commandQueue.length = 0;
      voiceSetStatus('Listening', 'listening');
      await voiceSpeak('Theek hai boss, main ruk gaya.');
      renderImages();
      return;
    }

    if (voiceState.armed && voiceIsPausePhrase(raw)) {
      voiceState.paused = true;
      voiceState.commandQueue.length = 0;
      voiceSetStatus('Paused — listening for Flash', 'listening');
      await voiceSpeak('Theek hai boss, wait kar raha hoon.');
      return;
    }

    if (voiceState.paused) {
      if (voiceIsResumePhrase(raw)) {
        voiceState.paused = false;
        voiceState.armed = true;
        voiceSetStatus('Active — continuously listening', 'armed');
        await voiceSpeak('Haan boss, ready hoon.');
      }
      return;
    }

    // Once Flash is activated, keep listening continuously. Only an explicit
    // stop phrase ends the active session.
    if (voiceState.armed && voiceIsStopPhrase(raw)) {
      voiceState.armed = false;
      voiceState.paused = false;
      voiceState.selectionMode = false;
      voiceState.selectionAction = null;
      voiceState.commandQueue.length = 0;
      voiceSetStatus('Listening', 'listening');
      await voiceSpeak('Theek hai boss, main ruk gaya.');
      renderImages();
      return;
    }

    let remainder = voiceWakeRemainder(raw);

    if (!voiceState.armed) {
      if (remainder === null) return;
      voiceState.armed = true;
      voiceSetStatus('Active — continuously listening', 'armed');
      const ack = randomItem(voiceState.config.acknowledgements || ['Haan boss, sun raha hoon.']);
      await voiceSpeak(ack);
      if (!remainder) return;
    } else if (remainder !== null && remainder) {
      // If Flash is repeated while already active, process the words after it.
    } else if (remainder === '') {
      return;
    } else {
      remainder = raw;
    }

    const q = voiceNormalize(remainder);
    if (!q) return;

    // Global commands must be checked BEFORE selection-mode number handling.
    // Otherwise phrases such as "left 3 boxes" can be interpreted as image #3
    // while selection mode is active. Layout/Move commands also intentionally
    // leave selection mode so the next command operates on the sheet, not the
    // image navigator.
    if (voiceIsGlobalStopSelection(q)) {
      // IMPORTANT: stopping selection is NOT stopping Flash. Keep the voice
      // session armed and avoid TTS here so the microphone remains immediately
      // available for the next command.
      voiceExitSelectionMode();
      voiceSetStatus("Active — listening", "armed");
      toast("✓ Selection mode stopped — Flash is still listening.", "success");
      return;
    }

    // Dedicated Left/Right layout grammar. Accept natural variations such as
    // "left 3 boxes", "3 boxes on left", "layout 3 right", and Hinglish
    // number/side words. This runs before selection-number parsing.
    const layoutVoice = voiceParseLayout(q);
    if (layoutVoice) {
      if (voiceState.selectionMode) voiceExitSelectionMode();
      await voiceQueueCommand({
        ...voiceCommandFromOption(`layout_${layoutVoice.count}`),
        _voiceSide: layoutVoice.side
      });
      return;
    }

    // Scale + Clip/Fill + Smart Object grammar. Examples:
    // "1x clip", "clip 1.5x", "2x fill", "smart clip", "smart fill",
    // "smart 1.1x clip", "smart 1.2x clip". These temporarily change the toolbar controls for
    // this command and restore the user's previous settings afterwards.
    const smartAction = voiceSmartAction(q);
    const scaleAction = voiceScaleCommand(q);
    if (smartAction || scaleAction) {
      const action = smartAction || scaleAction?.action;
      if (action === 'set') {
        if (el.scale) el.scale.value = String(scaleAction.scale);
        toast(`✓ Scale set to ${scaleAction.scale}x`, "success");
        return;
      }
      if (action === 'clip' || action === 'fill') {
        if (voiceState.selectionMode) voiceExitSelectionMode();
        const scale = scaleAction?.scale ?? parseFloat(el.scale?.value || '1');
        await voiceRunClipFillVoice(action, scale, !!smartAction || !!/\bsmart\b/.test(q));
        return;
      }
    }

    // Move commands are global as well. These short aliases are deliberately
    // explicit so "Move" and "Not move" do not get treated as image numbers.
    const globalMove = voiceFindCommand(q);
    if (globalMove && (globalMove.option === "move_to_used" || globalMove.option === "move_to_not_used")) {
      if (voiceState.selectionMode) voiceExitSelectionMode();
      await voiceQueueCommand(globalMove);
      return;
    }

    // Editable normal replies are checked before selection-number parsing so
    // casual phrases such as "wow yaar" never become image-number commands.
    const normalReply = voiceResponseMatch(q);
    if (normalReply) {
      const reply = randomItem(normalReply.bot || []);
      if (reply) await voiceSpeak(reply);
      return;
    }

    // Selection batch commands: serial ranges are allowed immediately after
    // "start selection", while the normal selection navigation stays intact.
    const batch = voiceParseSelectionBatch(q);
    if (batch) {
      if (!voiceState.selectionMode) voiceEnterSelectionMode();
      voiceSelectRange(batch.start, batch.end);
      return;
    }

    // Global selection commands can be used without leaving continuous mode.
    const globalSelection = voiceFindCommand(q);
    if (globalSelection?.option === 'select_all') {
      voiceSelectAllImages();
      return;
    }
    if (globalSelection?.option === 'unselect_focused') {
      voiceUnselectFocused();
      return;
    }

    // Selection navigation is handled only after the global sheet commands.
    if (voiceState.selectionMode) {
      if (await voiceHandleSelectionTranscript(q)) return;
    }

    // Dedicated selection start commands.
    if (/^(?:clip|photos clip|clip photos)\s+(?:selection|select)\s*(?:start|shuru)(?:\s+(?:karo|kar do))?$/.test(q)) {
      voiceState.lastCommand = voiceCommandFromOption('clip_photos');
      voiceEnterSelectionMode('clip_photos');
      return;
    }
    if (/^(?:fill|photos fill|fill photos)\s+(?:selection|select)\s*(?:start|shuru)(?:\s+(?:karo|kar do))?$/.test(q)) {
      voiceState.lastCommand = voiceCommandFromOption('fill_photos');
      voiceEnterSelectionMode('fill_photos');
      return;
    }
    if (/^(?:(?:start|selection|select)\s+)?selection\s*(?:start|shuru)(?:\s+karo)?$/.test(q) ||
        /^(?:start\s+selection|selection\s+start)(?:\s+karo)?$/.test(q)) {
      voiceEnterSelectionMode();
      return;
    }

    // Natural Hinglish Rapid command.
    if (/(?:^|\b)(?:ek\s+)?new\s+rapid\s+file(?:\s+banao)?(?:$|\b)|(?:^|\b)rapid\s+(?:wala\s+)?file\s+banao(?:$|\b)/.test(q)) {
      await voiceQueueCommand(voiceCommandFromOption('new_rapid'));
      return;
    }

    const cmd = voiceFindCommand(q);
    if (cmd) await voiceQueueCommand(cmd);
  }

  async function voiceQueueCommand(cmd) {
    if (!cmd || !voiceState.enabled) return;
    voiceState.commandQueue.push(cmd);
    if (voiceState.queueRunning) return;
    voiceState.queueRunning = true;
    try {
      while (voiceState.commandQueue.length && voiceState.enabled && voiceState.armed) {
        const next = voiceState.commandQueue.shift();
        await voiceExecute(next);
      }
    } finally {
      voiceState.queueRunning = false;
    }
  }

  async function voiceExecute(cmd) {
    if (!cmd || !voiceState.enabled || !voiceState.armed) return;
    voiceState.busy = true;
    voiceSetStatus(`Working: ${cmd.taskName || cmd.option}`, 'armed');
    try {
      // Do NOT stop microphone recognition here. The native engine keeps
      // listening while Photoshop work is running, so the next spoken command
      // is queued instead of being lost.
      await voiceRunCommand(cmd);
      // No 1-second completion speech: it makes continuous voice control feel
      // slow. The UI status is updated immediately and the microphone remains hot.
      voiceSetStatus(voiceState.selectionMode ? `${voiceSelectionTaskName()} selection` : 'Active — listening', 'armed');
    } catch (e) {
      toast(`Voice: ${e.message || e}`, 'error');
      // Keep listening after an individual command error.
      try { await voiceSpeak(`Boss, command nahi hua.`); } catch (_) {}
      voiceSetStatus(voiceState.selectionMode ? `${voiceSelectionTaskName()} selection` : 'Active — listening', 'armed');
    } finally {
      voiceState.busy = false;
    }
  }

  async function voiceLoadConfig() {
    if (voiceState.config) return voiceState.config;
    const r = await fetch("voice_commands.json", { cache: "no-store" });
    if (!r.ok) throw new Error("Could not load voice_commands.json");
    voiceState.config = await r.json();
    return voiceState.config;
  }

  async function voiceLoadResponses() {
    if (voiceState.responses) return voiceState.responses;
    try {
      const r = await fetch("normal_replies.json", { cache: "no-store" });
      if (!r.ok) throw new Error("Could not load normal_replies.json");
      voiceState.responses = await r.json();
    } catch (_) {
      voiceState.responses = { enabled: false, replies: [] };
    }
    return voiceState.responses;
  }

  let voiceTranscriptUnsub = null;
  let voiceErrorUnsub = null;
  let voiceStatusUnsub = null;

  function voiceAttachNativeListeners() {
    if (voiceTranscriptUnsub || !window.flashClipper?.onVoiceTranscript) return;
    voiceTranscriptUnsub = window.flashClipper.onVoiceTranscript((data) => {
      if (!voiceState.enabled) return;
      const text = typeof data === "string" ? data : data?.text;
      if (text) voiceHandleTranscript(text);
    });
    if (window.flashClipper.onVoicePartial) {
      window.flashClipper.onVoicePartial((data) => {
        if (!voiceState.enabled || !voiceState.selectionMode) return;
        const text = typeof data === "string" ? data : data?.text;
        if (text && voiceStatus) voiceStatus.textContent = `Heard: ${text}`;
      });
    }
    voiceErrorUnsub = window.flashClipper.onVoiceError((msg) => {
      voiceState.enabled = false;
      voiceState.armed = false;
      voiceState.paused = false;
      voiceState.selectionMode = false;
      voiceState.selectionAction = null;
      voiceSetStatus("Voice error");
      renderImages();
      toast(`Voice engine: ${msg}`, "error");
    });
    if (window.flashClipper.onVoiceStatus) {
      voiceStatusUnsub = window.flashClipper.onVoiceStatus((data) => {
        if (!voiceState.enabled) return;
        if (data?.type === "engine") {
          voiceSetStatus(`Voice: ${data.culture || "ready"}`, "listening");
        } else if (data?.type === "ready") {
          voiceSetStatus("Listening", "listening");
        }
      });
    }
  }

  async function voiceToggle() {
    if (!voiceBtn) return;
    if (voiceState.enabled) {
      voiceState.enabled = false;
      voiceState.armed = false;
      voiceState.paused = false;
      voiceState.selectionMode = false;
      voiceState.selectionAction = null;
      voiceState.commandQueue.length = 0;
      try { await window.flashClipper.stopVoice(); } catch (_) {}
      voiceSetStatus("Off");
      return;
    }

    try {
      await voiceLoadConfig();
      await voiceLoadResponses();
      voiceAttachNativeListeners();
      const result = await window.flashClipper.startVoice();
      if (!result?.ok) throw new Error("Could not start native voice engine.");
      voiceState.enabled = true;
      voiceState.armed = false;
      voiceSetStatus("Listening", "listening");
      toast("🎙️ Voice control ON — say Flash / Hey Flash / Hey Dude.", "success");
    } catch (e) {
      voiceState.enabled = false;
      voiceSetStatus("Off");
      toast("Voice setup failed: " + (e.message || e), "error");
    }
  }
  if (voiceBtn) voiceBtn.onclick = voiceToggle;

  renderImages();
})();
