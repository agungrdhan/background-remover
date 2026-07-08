const dropzone = document.getElementById('dropzone');
const fileInput = document.getElementById('fileInput');
const previews = document.getElementById('previews');
const originalImg = document.getElementById('originalImg');
const resultBox = document.getElementById('resultBox');
const actions = document.getElementById('actions');
const downloadBtn = document.getElementById('downloadBtn');
const resetBtn = document.getElementById('resetBtn');
const statusEl = document.getElementById('status');

// --- refine panel elements ---
const refinePanel = document.getElementById('refinePanel');
const edgeSlider = document.getElementById('edgeSlider');
const edgeValue = document.getElementById('edgeValue');
const featherSlider = document.getElementById('featherSlider');
const featherValue = document.getElementById('featherValue');
const eraseBtn = document.getElementById('eraseBtn');
const restoreBtn = document.getElementById('restoreBtn');
const brushSizeSlider = document.getElementById('brushSizeSlider');
const brushSizeValue = document.getElementById('brushSizeValue');
const undoBtn = document.getElementById('undoBtn');
const redoBtn = document.getElementById('redoBtn');
const resetAllBtn = document.getElementById('resetAllBtn');
const brushCursor = document.getElementById('brushCursor');
const editBtn = document.getElementById('editBtn');

// --- pixel state ---
const originalCanvas = document.createElement('canvas');
const originalCtx = originalCanvas.getContext('2d');
let resultCanvas = null;
let resultCtx = null;
let imgWidth = 0;
let imgHeight = 0;
let baseAlpha = null; // Uint8ClampedArray length imgWidth*imgHeight, immutable AI mask
let brushMode = 'erase'; // 'erase' | 'restore'
let brushSize = Number(brushSizeSlider.value);
let isPainting = false;
let lastPaintPoint = null;
let undoStack = [];
let redoStack = [];
const UNDO_LIMIT = 20;
let sliderDebounceTimer = null;
let committedEdge = 0;
let committedFeather = 0;
let mode = 'preview'; // 'preview' | 'edit'
// Always decontaminate the mask's native transition band (~2-4px wide) even
// with sliders untouched, so dark subjects don't ship with a light fringe.
const BASE_DECONT_RADIUS = 4;

dropzone.addEventListener('click', () => fileInput.click());
dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('drag'); });
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag'));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('drag');
  if (e.dataTransfer.files.length) handleFile(e.dataTransfer.files[0]);
});
fileInput.addEventListener('change', (e) => {
  if (e.target.files.length) handleFile(e.target.files[0]);
});
resetBtn.addEventListener('click', () => {
  previews.style.display = 'none';
  document.body.classList.remove('has-result');
  actions.style.display = 'none';
  refinePanel.style.display = 'none';
  statusEl.textContent = '';
  fileInput.value = '';
  resultBox.innerHTML = '<span style="color: var(--muted); font-size: 13px;">Processing…</span>';
  downloadBtn.disabled = true;
  editBtn.style.display = 'none';
  setMode('preview');
  resultCanvas = null;
  resultCtx = null;
  baseAlpha = null;
  undoStack = [];
  redoStack = [];
  updateHistoryButtons();
  edgeSlider.value = 0;
  featherSlider.value = 0;
  edgeValue.textContent = '0';
  featherValue.textContent = '0';
});

async function handleFile(file) {
  if (!file.type.startsWith('image/')) {
    statusEl.textContent = 'Please choose an image file.';
    return;
  }
  originalImg.src = URL.createObjectURL(file);
  await loadOriginalImage(file);
  previews.style.display = 'grid';
  document.body.classList.add('has-result');
  actions.style.display = 'flex';
  downloadBtn.disabled = true;
  editBtn.style.display = 'none';
  setMode('preview');
  resultBox.innerHTML = '<span style="color: var(--muted); font-size: 13px;">Processing…</span>';
  statusEl.textContent = 'Removing background locally…';

  const formData = new FormData();
  formData.append('file', file);

  try {
    const res = await fetch('/api/remove-background', { method: 'POST', body: formData });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || `Request failed (${res.status})`);
    }
    const blob = await res.blob();
    await initResultFromBlob(blob);
    downloadBtn.disabled = false;
    statusEl.textContent = 'Done.';
  } catch (e) {
    resultBox.innerHTML = '<span style="color: #ff8080; font-size: 13px;">Failed</span>';
    statusEl.textContent = e.message || 'Something went wrong.';
    resultCanvas = null;
    resultCtx = null;
    baseAlpha = null;
    undoStack = [];
    redoStack = [];
    updateHistoryButtons();
    editBtn.style.display = 'none';
    setMode('preview');
  }
}

function loadOriginalImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      originalCanvas.width = img.naturalWidth;
      originalCanvas.height = img.naturalHeight;
      originalCtx.drawImage(img, 0, 0);
      resolve(img);
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

function initResultFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      imgWidth = img.naturalWidth;
      imgHeight = img.naturalHeight;

      resultBox.innerHTML = '';
      resultCanvas = document.createElement('canvas');
      resultCanvas.width = imgWidth;
      resultCanvas.height = imgHeight;
      resultBox.appendChild(resultCanvas);
      resultCtx = resultCanvas.getContext('2d');
      attachCanvasPointerEvents();

      const tempCanvas = document.createElement('canvas');
      tempCanvas.width = imgWidth;
      tempCanvas.height = imgHeight;
      const tempCtx = tempCanvas.getContext('2d');
      tempCtx.drawImage(img, 0, 0);
      const full = tempCtx.getImageData(0, 0, imgWidth, imgHeight);
      baseAlpha = new Uint8ClampedArray(imgWidth * imgHeight);
      for (let i = 0; i < baseAlpha.length; i++) {
        baseAlpha[i] = full.data[i * 4 + 3];
      }

      undoStack = [];
      redoStack = [];
      updateHistoryButtons();
      edgeSlider.value = 0;
      featherSlider.value = 0;
      edgeValue.textContent = '0';
      featherValue.textContent = '0';
      renderResult();
      committedEdge = 0;
      committedFeather = 0;

      editBtn.style.display = 'inline-block';
      setMode('preview');
      resolve();
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(blob);
  });
}

function renderResult() {
  const edge = Number(edgeSlider.value);
  const feather = Number(featherSlider.value);
  edgeValue.textContent = edge;
  featherValue.textContent = feather;

  let alpha = ImageOps.erodeDilate(baseAlpha, imgWidth, imgHeight, edge);
  alpha = ImageOps.featherAlpha(alpha, imgWidth, imgHeight, feather);

  const origData = originalCtx.getImageData(0, 0, imgWidth, imgHeight);
  const decontRadius = BASE_DECONT_RADIUS + Math.max(0, edge) + feather;

  let rCh, gCh, bCh;
  if (decontRadius > 0) {
    const pixelCount = imgWidth * imgHeight;
    const rRaw = new Uint8ClampedArray(pixelCount);
    const gRaw = new Uint8ClampedArray(pixelCount);
    const bRaw = new Uint8ClampedArray(pixelCount);
    for (let i = 0; i < pixelCount; i++) {
      rRaw[i] = origData.data[i * 4];
      gRaw[i] = origData.data[i * 4 + 1];
      bRaw[i] = origData.data[i * 4 + 2];
    }
    rCh = ImageOps.decontaminateChannel(rRaw, baseAlpha, imgWidth, imgHeight, decontRadius);
    gCh = ImageOps.decontaminateChannel(gRaw, baseAlpha, imgWidth, imgHeight, decontRadius);
    bCh = ImageOps.decontaminateChannel(bRaw, baseAlpha, imgWidth, imgHeight, decontRadius);
  }

  const out = resultCtx.createImageData(imgWidth, imgHeight);
  for (let i = 0; i < imgWidth * imgHeight; i++) {
    if (decontRadius > 0) {
      const rawWeight = baseAlpha[i] / 255;
      out.data[i * 4] = rawWeight * origData.data[i * 4] + (1 - rawWeight) * rCh[i];
      out.data[i * 4 + 1] = rawWeight * origData.data[i * 4 + 1] + (1 - rawWeight) * gCh[i];
      out.data[i * 4 + 2] = rawWeight * origData.data[i * 4 + 2] + (1 - rawWeight) * bCh[i];
    } else {
      out.data[i * 4] = origData.data[i * 4];
      out.data[i * 4 + 1] = origData.data[i * 4 + 1];
      out.data[i * 4 + 2] = origData.data[i * 4 + 2];
    }
    out.data[i * 4 + 3] = alpha[i];
  }
  resultCtx.putImageData(out, 0, 0);
}

function hasBrushEdits() {
  return undoStack.length > 0 || redoStack.length > 0;
}

function scheduleRenderResult() {
  clearTimeout(sliderDebounceTimer);
  sliderDebounceTimer = setTimeout(() => {
    if (hasBrushEdits()) {
      const proceed = window.confirm('Adjusting Edge/Feather will discard your manual brush edits. Continue?');
      if (!proceed) {
        edgeSlider.value = committedEdge;
        edgeValue.textContent = committedEdge;
        featherSlider.value = committedFeather;
        featherValue.textContent = committedFeather;
        return;
      }
      undoStack = [];
      redoStack = [];
      updateHistoryButtons();
    }
    renderResult();
    committedEdge = Number(edgeSlider.value);
    committedFeather = Number(featherSlider.value);
  }, 80);
}

function updateHistoryButtons() {
  undoBtn.disabled = undoStack.length === 0;
  redoBtn.disabled = redoStack.length === 0;
}

downloadBtn.addEventListener('click', () => {
  if (!resultCanvas) return;
  resultCanvas.toBlob((blob) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'background-removed.png';
    a.click();
    URL.revokeObjectURL(url);
  }, 'image/png');
});

edgeSlider.addEventListener('input', () => {
  edgeValue.textContent = edgeSlider.value;
  scheduleRenderResult();
});
featherSlider.addEventListener('input', () => {
  featherValue.textContent = featherSlider.value;
  scheduleRenderResult();
});

function pointerToCanvasCoords(evt) {
  const rect = resultCanvas.getBoundingClientRect();
  const scaleX = resultCanvas.width / rect.width;
  const scaleY = resultCanvas.height / rect.height;
  return {
    x: (evt.clientX - rect.left) * scaleX,
    y: (evt.clientY - rect.top) * scaleY,
  };
}

function stampCircle(cx, cy) {
  const r = brushSize / 2;
  const x0 = Math.max(0, Math.floor(cx - r));
  const y0 = Math.max(0, Math.floor(cy - r));
  const x1 = Math.min(imgWidth - 1, Math.ceil(cx + r));
  const y1 = Math.min(imgHeight - 1, Math.ceil(cy + r));
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  if (w <= 0 || h <= 0) return;

  const resultData = resultCtx.getImageData(x0, y0, w, h);
  const origData = brushMode === 'restore' ? originalCtx.getImageData(x0, y0, w, h) : null;
  const rSq = r * r;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (x0 + x) - cx;
      const dy = (y0 + y) - cy;
      if (dx * dx + dy * dy > rSq) continue;
      const i = (y * w + x) * 4;
      if (brushMode === 'erase') {
        resultData.data[i + 3] = 0;
      } else {
        resultData.data[i] = origData.data[i];
        resultData.data[i + 1] = origData.data[i + 1];
        resultData.data[i + 2] = origData.data[i + 2];
        resultData.data[i + 3] = 255;
      }
    }
  }
  resultCtx.putImageData(resultData, x0, y0);
}

function paintSegment(from, to) {
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  const step = Math.max(1, brushSize / 4);
  const steps = Math.max(1, Math.ceil(dist / step));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    stampCircle(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t);
  }
}

function updateBrushCursor(evt) {
  const rect = resultCanvas.getBoundingClientRect();
  const displayScale = rect.width / resultCanvas.width;
  const size = brushSize * displayScale;
  brushCursor.style.width = `${size}px`;
  brushCursor.style.height = `${size}px`;
  brushCursor.style.left = `${evt.clientX - size / 2}px`;
  brushCursor.style.top = `${evt.clientY - size / 2}px`;
}

function attachCanvasPointerEvents() {
  resultCanvas.addEventListener('pointerdown', (e) => {
    if (mode !== 'edit') return;
    isPainting = true;
    pushUndoSnapshot();
    const p = pointerToCanvasCoords(e);
    lastPaintPoint = p;
    stampCircle(p.x, p.y);
  });
  resultCanvas.addEventListener('pointermove', (e) => {
    if (!resultCtx) return;
    const p = pointerToCanvasCoords(e);
    if (mode === 'edit') {
      updateBrushCursor(e);
      // Linked loupe: result and original canvases share dimensions (rembg preserves input size),
      // so result-canvas pixel coords map 1:1 onto originalCanvas.
      Loupe.show({ sourceCanvas: originalCanvas, srcX: p.x, srcY: p.y, anchorEl: originalImg, checkerboard: false });
      if (!isPainting) return;
      paintSegment(lastPaintPoint, p);
      lastPaintPoint = p;
    } else {
      Loupe.show({ sourceCanvas: resultCanvas, srcX: p.x, srcY: p.y, anchorEl: resultCanvas, checkerboard: true });
    }
  });
  resultCanvas.addEventListener('pointerleave', () => {
    isPainting = false;
    lastPaintPoint = null;
    brushCursor.style.display = 'none';
    Loupe.hide();
  });
  resultCanvas.addEventListener('pointerenter', () => {
    if (mode === 'edit') brushCursor.style.display = 'block';
  });
}

// Register window-level pointerup listener once at script load, not per canvas
window.addEventListener('pointerup', () => { isPainting = false; lastPaintPoint = null; });

eraseBtn.addEventListener('click', () => {
  brushMode = 'erase';
  eraseBtn.classList.add('active');
  restoreBtn.classList.remove('active');
});
restoreBtn.addEventListener('click', () => {
  brushMode = 'restore';
  restoreBtn.classList.add('active');
  eraseBtn.classList.remove('active');
});
brushSizeSlider.addEventListener('input', () => {
  brushSize = Number(brushSizeSlider.value);
  brushSizeValue.textContent = brushSize;
});

function pushUndoSnapshot() {
  const snapshot = resultCtx.getImageData(0, 0, imgWidth, imgHeight);
  undoStack.push(snapshot);
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  redoStack = [];
  updateHistoryButtons();
}

function undo() {
  if (undoStack.length === 0) return;
  const current = resultCtx.getImageData(0, 0, imgWidth, imgHeight);
  redoStack.push(current);
  const prev = undoStack.pop();
  resultCtx.putImageData(prev, 0, 0);
  updateHistoryButtons();
}

function redo() {
  if (redoStack.length === 0) return;
  const current = resultCtx.getImageData(0, 0, imgWidth, imgHeight);
  undoStack.push(current);
  const next = redoStack.pop();
  resultCtx.putImageData(next, 0, 0);
  updateHistoryButtons();
}

undoBtn.addEventListener('click', undo);
redoBtn.addEventListener('click', redo);
window.addEventListener('keydown', (e) => {
  if (!resultCanvas || mode !== 'edit') return;
  const ctrlOrCmd = e.ctrlKey || e.metaKey;
  if (!ctrlOrCmd || e.key.toLowerCase() !== 'z') return;
  e.preventDefault();
  if (e.shiftKey) redo(); else undo();
});

function resetAllRefinements() {
  edgeSlider.value = 0;
  featherSlider.value = 0;
  committedEdge = 0;
  committedFeather = 0;
  undoStack = [];
  redoStack = [];
  updateHistoryButtons();
  renderResult();
}

resetAllBtn.addEventListener('click', resetAllRefinements);

function setMode(newMode) {
  clearTimeout(sliderDebounceTimer);
  mode = newMode;
  if (mode === 'edit') {
    refinePanel.style.display = 'block';
    editBtn.textContent = 'Done';
  } else {
    refinePanel.style.display = 'none';
    editBtn.textContent = 'Edit';
    brushCursor.style.display = 'none';
  }
  Loupe.hide();
}

editBtn.addEventListener('click', () => {
  setMode(mode === 'edit' ? 'preview' : 'edit');
});

originalImg.addEventListener('pointermove', (e) => {
  if (!originalCanvas.width) return;
  const rect = originalImg.getBoundingClientRect();
  const srcX = (e.clientX - rect.left) * (originalCanvas.width / rect.width);
  const srcY = (e.clientY - rect.top) * (originalCanvas.height / rect.height);
  Loupe.show({ sourceCanvas: originalCanvas, srcX, srcY, anchorEl: originalImg, checkerboard: false });
});
originalImg.addEventListener('pointerleave', () => Loupe.hide());
