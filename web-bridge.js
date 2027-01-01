// web-bridge.js
// Browser shim implementing window.flashClipper (originally provided by Electron preload.js).
// Local folders use browser file pickers with in-memory buckets; Photoshop COM automation
// is emulated with an in-memory document state so all UI controls run smoothly in the browser.

(() => {
  'use strict';

  const SUPPORTED_EXT = ['.jpg', '.jpeg', '.png', '.webp'];
  const ASSET_IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.tif', '.tiff'];
  const ASSET_PSD_EXT = ['.psd'];
  const SETTINGS_KEY = 'flash_clipper_asset_settings_v1';

  // In-memory virtual filesystem for picked folders.
  // folderPath -> { name, files: Map<name, { file, path, name, size, mtimeMs, bucket, thumbUrl, meta }> }
  const folders = new Map();
  const savedPsds = new Map(); // folderPath -> Set<lowercaseFilename>
  const fileListeners = new Set();
  const thumbProgressListeners = new Set();
  const voiceListeners = {
    transcript: new Set(),
    partial: new Set(),
    error: new Set(),
    status: new Set()
  };

  function getExt(name) {
    const idx = String(name || '').lastIndexOf('.');
    return idx >= 0 ? name.slice(idx).toLowerCase() : '';
  }

  function joinVirtualPath(folderPath, name) {
    return folderPath.replace(/\/+$/, '') + '/' + name;
  }

  function emitFolderEvent(payload) {
    for (const cb of fileListeners) {
      try { cb(payload); } catch (_) {}
    }
  }

  function emitVoice(kind, payload) {
    const set = voiceListeners[kind];
    if (!set) return;
    for (const cb of set) {
      try { cb(payload); } catch (_) {}
    }
  }

  // Open browser directory picker (webkitdirectory) and store File objects in memory.
  function pickLocalFolder() {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.webkitdirectory = true;
      input.multiple = true;
      input.style.position = 'fixed';
      input.style.left = '-9999px';
      input.style.opacity = '0';
      document.body.appendChild(input);

      let settled = false;
      const cleanup = () => {
        if (input.parentNode) input.parentNode.removeChild(input);
      };
      const done = (val) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      };

      input.addEventListener('cancel', () => done(null));
      input.addEventListener('change', () => {
        const list = Array.from(input.files || []);
        if (!list.length) return done(null);

        const firstRel = list[0].webkitRelativePath || list[0].name;
        const rootName = firstRel.includes('/') ? firstRel.split('/')[0] : 'Local Folder';
        const folderPath = `local://${rootName}`;
        const fileMap = new Map();

        for (const file of list) {
          const rel = file.webkitRelativePath || file.name;
          const parts = rel.split('/');
          // Determine bucket from subfolder name if present.
          let bucket = 'root';
          let fileName = file.name;
          if (parts.length >= 3) {
            const sub = parts[1].toLowerCase();
            if (sub === 'used') bucket = 'used';
            else if (sub === 'not used' || sub === 'not-used') bucket = 'not-used';
            else continue; // Ignore deeper unrelated subfolders for primary image scan
            fileName = parts.slice(2).join('/');
          } else if (parts.length === 2) {
            fileName = parts[1];
          }

          if (!fileMap.has(fileName)) {
            fileMap.set(fileName, {
              file,
              path: joinVirtualPath(folderPath, fileName),
              name: fileName,
              size: file.size || 0,
              mtimeMs: file.lastModified || Date.now(),
              bucket,
              thumbUrl: null,
              meta: null
            });
          }
        }

        // Revoke old object URLs if reloading same folder path.
        const prev = folders.get(folderPath);
        if (prev) {
          for (const entry of prev.files.values()) {
            if (entry.thumbUrl && entry.thumbUrl.startsWith('blob:')) {
              try { URL.revokeObjectURL(entry.thumbUrl); } catch (_) {}
            }
          }
        }

        folders.set(folderPath, { name: rootName, files: fileMap });
        done(folderPath);
      });

      window.addEventListener('focus', function onFocus() {
        window.removeEventListener('focus', onFocus);
        setTimeout(() => {
          if (!settled && (!input.files || !input.files.length)) {
            done(null);
          }
        }, 500);
      }, { once: true });

      input.click();
    });
  }

  function findEntryByPath(filePath) {
    for (const folder of folders.values()) {
      for (const entry of folder.files.values()) {
        if (entry.path === filePath) return entry;
      }
    }
    return null;
  }

  function readImageDimensions(url) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const w = img.naturalWidth || 0;
        const h = img.naturalHeight || 0;
        resolve({ width: w, height: h, orientation: w >= h ? 'landscape' : 'portrait' });
      };
      img.onerror = () => resolve({ width: 0, height: 0, orientation: 'landscape' });
      img.src = url;
    });
  }

  async function buildThumbnail(entry) {
    if (entry.thumbUrl && entry.meta) {
      return { ok: true, url: entry.thumbUrl, meta: entry.meta, path: entry.path };
    }
    const ext = getExt(entry.name);
    if (ext === '.psd') {
      try {
        const buf = await entry.file.arrayBuffer();
        const res = await fetch('/api/psd-thumb', {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: buf
        });
        if (res.ok) {
          const data = await res.json();
          entry.meta = data.meta || { width: 0, height: 0, orientation: 'landscape' };
          entry.thumbUrl = data.dataUrl || null;
          if (entry.thumbUrl) {
            return { ok: true, url: entry.thumbUrl, meta: entry.meta, path: entry.path };
          }
        }
      } catch (_) {}
      return { ok: false, error: 'PSD has no embedded preview.', path: entry.path };
    }

    const url = entry.thumbUrl || URL.createObjectURL(entry.file);
    entry.thumbUrl = url;
    entry.meta = await readImageDimensions(url);
    return { ok: true, url, meta: entry.meta, path: entry.path };
  }

  // ---------------------------------------------------------------------------
  // Simulated in-memory Photoshop document state for browser runtime
  // ---------------------------------------------------------------------------
  let nextLayerId = 101;
  const ps = {
    docOpen: true,
    mode: 'premium',
    heightIn: 12,
    widthIn: 36,
    dpi: 250,
    guides: { margin: 1.0, active: false },
    layers: [], // [{ id, name, side, left, top, width, height, occupied, variantV, imagePath, dx, dy }]
    selectedLayerIds: [],
    undoStack: [],
    redoStack: []
  };

  function snapshotPs() {
    return JSON.stringify({
      layers: ps.layers,
      selectedLayerIds: ps.selectedLayerIds,
      guides: ps.guides,
      dpi: ps.dpi
    });
  }

  function restorePs(snap) {
    if (!snap) return;
    const parsed = JSON.parse(snap);
    ps.layers = parsed.layers || [];
    ps.selectedLayerIds = parsed.selectedLayerIds || [];
    ps.guides = parsed.guides || ps.guides;
    ps.dpi = parsed.dpi || ps.dpi;
  }

  function pushUndo() {
    ps.undoStack.push(snapshotPs());
    if (ps.undoStack.length > 30) ps.undoStack.shift();
    ps.redoStack = [];
  }

  function buildSideBoxes(count, side, model = 'default', rounded = false) {
    const docW = ps.widthIn * ps.dpi;
    const docH = ps.heightIn * ps.dpi;
    const pad = Math.round(0.4 * ps.dpi);
    const gap = Math.round(0.2 * ps.dpi);
    const halfW = docW / 2;
    const startX = side === 'right' ? halfW + pad : pad;
    const areaW = Math.max(100, halfW - pad * 2);
    const areaH = Math.max(100, docH - pad * 2);

    const gridForCount = (n, m) => {
      if (n === 1) return [1];
      if (n === 2) return m === 'horizontal' ? [1, 1] : [2];
      if (n === 3) return m === 'horizontal' ? [1, 1, 1] : [3];
      if (n === 4) return [2, 2];
      if (n === 5) return [2, 3];
      if (n === 6) return m === '2x3' ? [2, 2, 2] : [3, 3];
      if (n === 7) return [2, 3, 2];
      if (n === 8) {
        if (m === '2-3-3') return [2, 3, 3];
        if (m === '3-3-2') return [3, 3, 2];
        return [3, 2, 3];
      }
      return [3, 3, 3];
    };

    const cols = gridForCount(count, model);
    const colW = (areaW - gap * (cols.length - 1)) / cols.length;
    const created = [];

    cols.forEach((rowsInCol, ci) => {
      const boxH = (areaH - gap * (rowsInCol - 1)) / rowsInCol;
      for (let ri = 0; ri < rowsInCol; ri++) {
        const id = nextLayerId++;
        created.push({
          id,
          name: `RAPID_CLIP_BOX_${side.toUpperCase()}_${id}`,
          side,
          left: Math.round(startX + ci * (colW + gap)),
          top: Math.round(pad + ri * (boxH + gap)),
          width: Math.round(colW),
          height: Math.round(boxH),
          occupied: false,
          variantV: boxH > colW,
          rounded: !!rounded,
          imagePath: null,
          dx: 0,
          dy: 0
        });
      }
    });

    return created;
  }

  function resetDocument({ mode = 'premium', heightIn = 12, widthIn = 36, resolution = 250 } = {}) {
    ps.docOpen = true;
    ps.mode = mode;
    ps.heightIn = Number(heightIn) || 12;
    ps.widthIn = Number(widthIn) || 36;
    ps.dpi = Number(resolution) || 250;
    ps.layers = [];
    ps.selectedLayerIds = [];
    ps.undoStack = [];
    ps.redoStack = [];
  }

  // Expose the exact API expected by renderer.js
  window.flashClipper = {
    // Window controls (safe no-ops in browser)
    minimize: () => {},
    close: () => {},
    setAlwaysOnTop: () => {},
    setFocusable: () => {},

    // Folder management
    selectFolder: () => pickLocalFolder(),
    scanFolder: async (folderPath) => {
      const folder = folders.get(folderPath);
      if (!folder) throw new Error('Folder not found in browser session. Click 📁 to load a folder.');
      const items = [];
      for (const entry of folder.files.values()) {
        if (entry.bucket !== 'root') continue;
        if (!SUPPORTED_EXT.includes(getExt(entry.name))) continue;
        items.push({
          path: entry.path,
          name: entry.name,
          size: entry.size,
          mtimeMs: entry.mtimeMs,
          used: false
        });
      }
      items.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
      return items;
    },
    getUsedCount: async (folderPath) => {
      const folder = folders.get(folderPath);
      if (!folder) return 0;
      let count = 0;
      for (const entry of folder.files.values()) {
        if (entry.bucket === 'used' && SUPPORTED_EXT.includes(getExt(entry.name))) count++;
      }
      return count;
    },
    unwatchFolder: async () => true,
    onFolderFileEvent: (cb) => {
      if (typeof cb === 'function') fileListeners.add(cb);
      return () => fileListeners.delete(cb);
    },

    // Thumbnails
    getThumbnail: async (filePath) => {
      const entry = findEntryByPath(filePath);
      if (!entry) return { ok: false, error: 'File not found in session.' };
      return buildThumbnail(entry);
    },
    getThumbnailBatch: async (items) => {
      const list = Array.isArray(items) ? items : [];
      const results = [];
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        const entry = findEntryByPath(item.path);
        if (!entry) {
          results.push({ ok: false, path: item.path, error: 'File not found in session.' });
        } else {
          results.push(await buildThumbnail(entry));
        }
        for (const cb of thumbProgressListeners) {
          try { cb({ done: i + 1, total: list.length }); } catch (_) {}
        }
      }
      return results;
    },
    onThumbProgress: (cb) => {
      if (typeof cb === 'function') thumbProgressListeners.add(cb);
      return () => thumbProgressListeners.delete(cb);
    },
    clearThumbnailCache: async () => {
      let cleared = 0;
      for (const folder of folders.values()) {
        for (const entry of folder.files.values()) {
          if (entry.thumbUrl && entry.thumbUrl.startsWith('blob:')) {
            try { URL.revokeObjectURL(entry.thumbUrl); } catch (_) {}
            entry.thumbUrl = null;
            entry.meta = null;
            cleared++;
          }
        }
      }
      return { ok: true, cleared };
    },

    // Photoshop bridge (browser simulation)
    getSelection: async () => {
      const empty = ps.layers.filter((l) => !l.occupied);
      const selected = ps.selectedLayerIds.length
        ? ps.layers.filter((l) => ps.selectedLayerIds.includes(l.id))
        : empty;
      return {
        ok: true,
        data: {
          docOpen: ps.docOpen,
          count: selected.length,
          layers: selected.map((l) => ({
            id: l.id,
            name: l.name,
            isBackground: false
          }))
        }
      };
    },
    clip: async (payload) => {
      const items = Array.isArray(payload?.items) ? payload.items : [];
      const rows = [];
      let success = 0;
      let failed = 0;
      pushUndo();

      for (const item of items) {
        const layer = ps.layers.find((l) => l.id === item.layerID);
        if (layer) {
          layer.occupied = true;
          layer.imagePath = item.imagePath;
          rows.push({ imagePath: item.imagePath, layerID: layer.id, status: 'OK' });
          success++;
        } else {
          rows.push({ imagePath: item.imagePath, layerID: item.layerID, status: 'ERROR' });
          failed++;
        }
      }
      return { ok: true, data: { success, failed, rows } };
    },
    rapidAction: async (payload) => {
      const action = payload?.action;
      if (action === 'NEW_FILE') {
        resetDocument({
          mode: payload.mode,
          heightIn: payload.heightIn,
          widthIn: payload.widthIn,
          resolution: payload.resolution
        });
        return {
          ok: true,
          data: {
            message: `${ps.heightIn} × ${ps.widthIn} in (${ps.mode}) created at ${ps.dpi} DPI (Web preview)`
          }
        };
      }
      if (action === 'CREATE_LAYOUT_PRESET') {
        pushUndo();
        const side = payload.side === 'right' ? 'right' : 'left';
        const count = Math.max(1, Math.min(9, Number(payload.preset) || 1));
        const boxes = buildSideBoxes(count, side, payload.model || 'default', !!payload.rounded);
        ps.layers.push(...boxes);
        ps.selectedLayerIds = boxes.map((b) => b.id);
        return { ok: true, data: { message: `Layout ${count} created on ${side.toUpperCase()} (Web preview)`, layers: boxes } };
      }
      if (action === 'AUTO_SHEET') {
        const total = Math.max(2, Math.min(18, (payload.imagePaths || []).length));
        const leftCount = Math.ceil(total / 2);
        const rightCount = Math.max(0, total - leftCount);
        resetDocument({ mode: 'rapid', heightIn: ps.heightIn, widthIn: ps.widthIn, resolution: ps.dpi });
        const leftLayers = buildSideBoxes(leftCount, 'left', 'default', Math.random() < 0.5);
        const rightLayers = rightCount > 0 ? buildSideBoxes(rightCount, 'right', 'default', Math.random() < 0.5) : [];
        ps.layers = [...leftLayers, ...rightLayers];
        ps.selectedLayerIds = ps.layers.map((b) => b.id);
        return { ok: true, data: { message: 'AUTO SHEET created (Web preview)', leftLayers, rightLayers } };
      }
      if (action === 'AUTO_WORK_SHEET') {
        const leftCount = Math.max(1, Math.min(9, Number(payload.leftCount) || 1));
        const rightCount = Math.max(1, Math.min(9, Number(payload.rightCount) || 1));
        resetDocument({ mode: 'rapid', heightIn: ps.heightIn, widthIn: ps.widthIn, resolution: ps.dpi });
        const leftLayers = buildSideBoxes(leftCount, 'left', payload.leftModel || 'default', !!payload.rounded);
        const rightLayers = buildSideBoxes(rightCount, 'right', payload.rightModel || 'default', !!payload.rounded);
        ps.layers = [...leftLayers, ...rightLayers];
        ps.selectedLayerIds = ps.layers.map((b) => b.id);
        return { ok: true, data: { message: 'AUTO WORK sheet created (Web preview)', leftLayers, rightLayers } };
      }
      if (action === 'SAVE_SHEET') {
        const savePath = String(payload?.savePath || '');
        if (savePath) {
          const idx = Math.max(savePath.lastIndexOf('/'), savePath.lastIndexOf('\\'));
          const folderKey = idx >= 0 ? savePath.slice(0, idx) : 'default';
          const fileName = (idx >= 0 ? savePath.slice(idx + 1) : savePath).toLowerCase();
          if (!savedPsds.has(folderKey)) savedPsds.set(folderKey, new Set());
          savedPsds.get(folderKey).add(fileName);
        }
        return {
          ok: true,
          data: {
            message: savePath
              ? `Sheet saved and verified (simulated): ${savePath}`
              : 'RAPID SHEET saved (Web preview simulation).'
          }
        };
      }
      if (action === 'SWAP_SELECTED') {
        const occupied = ps.layers.filter((l) => l.occupied);
        if (occupied.length >= 2) {
          pushUndo();
          const tmp = occupied[0].imagePath;
          occupied[0].imagePath = occupied[1].imagePath;
          occupied[1].imagePath = tmp;
        }
        return { ok: true, data: { message: 'Swapped selected clipped images (Web preview).' } };
      }
      if (action === 'LAYOUT_UNDO') {
        if (!ps.undoStack.length) return { ok: true, data: { message: 'Nothing to undo.' } };
        ps.redoStack.push(snapshotPs());
        restorePs(ps.undoStack.pop());
        return { ok: true, data: { message: 'Layout undo applied.' } };
      }
      if (action === 'LAYOUT_REDO') {
        if (!ps.redoStack.length) return { ok: true, data: { message: 'Nothing to redo.' } };
        ps.undoStack.push(snapshotPs());
        restorePs(ps.redoStack.pop());
        return { ok: true, data: { message: 'Layout redo applied.' } };
      }
      if (action === 'ADD_GUIDES') {
        pushUndo();
        ps.guides = { margin: Number(payload.margin) || 1.0, active: true };
        return { ok: true, data: { message: `${ps.guides.margin}" guide preset added (Web preview).` } };
      }
      if (action === 'CLEAR_GUIDES') {
        pushUndo();
        ps.guides = { margin: ps.guides.margin, active: false };
        return { ok: true, data: { message: 'Guides cleared (Web preview).' } };
      }
      if (action === 'SET_SHEET_DPI') {
        ps.dpi = Number(payload.dpi) || 250;
        return { ok: true, data: { message: `Sheet resolution set to ${ps.dpi} DPI (Web preview).` } };
      }
      return { ok: true, data: { message: `${action || 'Action'} completed (Web preview).` } };
    },
    getRapidClipBoxes: async (side = null, variantV = false) => {
      const layers = ps.layers.filter((l) => {
        if (side && l.side !== side) return false;
        if (variantV) return !!l.variantV;
        return !l.variantV || side !== null;
      });
      return { ok: true, data: { layers } };
    },
    convertAutoSheet: async (variantV = false) => {
      pushUndo();
      if (!ps.layers.length) {
        const boxes = buildSideBoxes(4, 'left', 'default', false);
        boxes.forEach((b) => { b.variantV = !!variantV; });
        ps.layers = boxes;
      } else {
        ps.layers.forEach((l) => { l.variantV = !!variantV; });
      }
      return { ok: true, data: { message: 'Converted to clipping boxes (Web preview).' } };
    },
    moveSelected: async (payload) => {
      const dx = Number(payload?.dx) || 0;
      const dy = Number(payload?.dy) || 0;
      ps.layers.forEach((l) => {
        if (ps.selectedLayerIds.includes(l.id)) {
          l.dx += dx;
          l.dy += dy;
          l.left += dx;
          l.top += dy;
        }
      });
      return { ok: true, data: { dx, dy } };
    },
    addAsset: async (payload) => {
      const side = payload?.side ? ` on ${String(payload.side).toUpperCase()}` : '';
      return { ok: true, data: { message: `Asset queued${side} (Web preview).` } };
    },

    // Virtual filesystem utilities
    checkAutoWorkFiles: async (folderPath, fileNames) => {
      const existing = savedPsds.get(folderPath) || new Set();
      const exists = (fileNames || []).filter((n) => existing.has(String(n).toLowerCase()));
      return { ok: true, exists };
    },
    moveToUsed: async (folderPath, fileNames) => {
      const folder = folders.get(folderPath);
      const moved = [];
      const errors = [];
      if (!folder) return { moved, errors: [{ fileName: '*', error: 'Folder not found' }] };

      for (const name of fileNames || []) {
        const entry = folder.files.get(name);
        if (!entry) {
          errors.push({ fileName: name, error: 'Missing file' });
          continue;
        }
        entry.bucket = 'used';
        moved.push(name);
        emitFolderEvent({ folderPath, name, type: 'upsert', bucket: 'used', file: null });
      }
      return { moved, errors };
    },
    moveToNotUsed: async (folderPath, fileNames) => {
      const folder = folders.get(folderPath);
      const moved = [];
      const errors = [];
      if (!folder) return { moved, errors: [{ fileName: '*', error: 'Folder not found' }] };

      for (const name of fileNames || []) {
        const entry = folder.files.get(name);
        if (!entry) {
          errors.push({ fileName: name, error: 'Missing file' });
          continue;
        }
        entry.bucket = 'not-used';
        moved.push(name);
        emitFolderEvent({ folderPath, name, type: 'upsert', bucket: 'not-used', file: null });
      }
      return { moved, errors };
    },
    markUsed: async () => ({ ok: true }),

    // Asset/layout browser settings (persisted in localStorage)
    assetSettings: async () => {
      try {
        const raw = localStorage.getItem(SETTINGS_KEY);
        if (raw) return JSON.parse(raw);
      } catch (_) {}
      return { backgrounds: '', stickers: '', masks: '', layouts: '' };
    },
    saveAssetSettings: async (settings) => {
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings || {}));
      } catch (_) {}
      return { ok: true };
    },
    scanAssetFolder: async (folderPath, kind) => {
      const folder = folders.get(folderPath);
      if (!folder) return [];
      const allowed = kind === 'layouts'
        ? [...ASSET_PSD_EXT, ...ASSET_IMAGE_EXT]
        : [...ASSET_IMAGE_EXT, ...ASSET_PSD_EXT];
      const items = [];
      for (const entry of folder.files.values()) {
        const ext = getExt(entry.name);
        if (!allowed.includes(ext)) continue;
        items.push({
          path: entry.path,
          name: entry.name,
          ext,
          size: entry.size,
          mtimeMs: entry.mtimeMs
        });
      }
      items.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
      return items;
    },

    // Voice control via browser Web Speech API (optional fallback when supported)
    startVoice: async () => {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRecognition) {
        throw new Error('Speech recognition is not supported in this browser. (Desktop app uses offline faster-whisper.)');
      }
      if (window.__fcRecognition) {
        try { window.__fcRecognition.stop(); } catch (_) {}
      }
      const recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = 'en-IN';
      recognition.onstart = () => emitVoice('status', { type: 'ready' });
      recognition.onresult = (event) => {
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const text = event.results[i][0]?.transcript || '';
          if (!text) continue;
          if (event.results[i].isFinal) emitVoice('transcript', { text });
          else emitVoice('partial', { text });
        }
      };
      recognition.onerror = (event) => {
        emitVoice('error', event.error || 'Voice recognition error.');
      };
      recognition.onend = () => {
        if (window.__fcRecognition === recognition) {
          try { recognition.start(); } catch (_) {}
        }
      };
      window.__fcRecognition = recognition;
      recognition.start();
      return { ok: true, engine: 'web-speech', offline: false };
    },
    stopVoice: async () => {
      const recognition = window.__fcRecognition;
      window.__fcRecognition = null;
      if (recognition) {
        try { recognition.stop(); } catch (_) {}
      }
      return { ok: true };
    },
    speakVoice: async (text) => {
      if (!('speechSynthesis' in window) || !text) return { ok: false };
      return new Promise((resolve) => {
        try {
          const utter = new SpeechSynthesisUtterance(String(text));
          utter.onend = () => resolve({ ok: true });
          utter.onerror = () => resolve({ ok: false });
          window.speechSynthesis.speak(utter);
        } catch (_) {
          resolve({ ok: false });
        }
      });
    },
    onVoiceTranscript: (cb) => {
      if (typeof cb === 'function') voiceListeners.transcript.add(cb);
      return () => voiceListeners.transcript.delete(cb);
    },
    onVoicePartial: (cb) => {
      if (typeof cb === 'function') voiceListeners.partial.add(cb);
      return () => voiceListeners.partial.delete(cb);
    },
    onVoiceError: (cb) => {
      if (typeof cb === 'function') voiceListeners.error.add(cb);
      return () => voiceListeners.error.delete(cb);
    },
    onVoiceStatus: (cb) => {
      if (typeof cb === 'function') voiceListeners.status.add(cb);
      return () => voiceListeners.status.delete(cb);
    }
  };
})();
