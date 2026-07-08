(function (global) {
  const SIZE = 200;   // loupe frame width/height in CSS px
  const ZOOM = 3;     // magnification factor
  const OFFSET = 16;  // gap between marker and frame

  let frame = null;
  let loupeCtx = null;
  let marker = null;

  function ensureElements() {
    if (frame) return;
    frame = document.createElement('div');
    frame.id = 'loupeFrame';
    const canvas = document.createElement('canvas');
    canvas.id = 'loupeCanvas';
    canvas.width = SIZE;
    canvas.height = SIZE;
    frame.appendChild(canvas);
    loupeCtx = canvas.getContext('2d');
    marker = document.createElement('div');
    marker.id = 'loupeMarker';
    document.body.appendChild(frame);
    document.body.appendChild(marker);
  }

  function drawCheckerboard() {
    const cell = 10;
    loupeCtx.fillStyle = '#1a1c22';
    loupeCtx.fillRect(0, 0, SIZE, SIZE);
    loupeCtx.fillStyle = '#222222';
    for (let y = 0; y < SIZE / cell; y++) {
      for (let x = 0; x < SIZE / cell; x++) {
        if ((x + y) % 2 === 0) loupeCtx.fillRect(x * cell, y * cell, cell, cell);
      }
    }
  }

  function show({ sourceCanvas, srcX, srcY, anchorEl, checkerboard }) {
    ensureElements();

    const srcW = SIZE / ZOOM;
    const sx = Math.max(0, Math.min(sourceCanvas.width - srcW, srcX - srcW / 2));
    const sy = Math.max(0, Math.min(sourceCanvas.height - srcW, srcY - srcW / 2));

    loupeCtx.clearRect(0, 0, SIZE, SIZE);
    if (checkerboard) drawCheckerboard();
    loupeCtx.drawImage(sourceCanvas, sx, sy, srcW, srcW, 0, 0, SIZE, SIZE);

    // Marker: the sampled square, in the anchor element's on-screen space.
    const rect = anchorEl.getBoundingClientRect();
    const scaleX = rect.width / sourceCanvas.width;
    const scaleY = rect.height / sourceCanvas.height;
    const markerSize = srcW * scaleX;
    const screenX = rect.left + srcX * scaleX;
    const screenY = rect.top + srcY * scaleY;
    marker.style.width = `${markerSize}px`;
    marker.style.height = `${markerSize}px`;
    marker.style.left = `${screenX - markerSize / 2}px`;
    marker.style.top = `${screenY - markerSize / 2}px`;
    marker.style.display = 'block';

    // Frame: offset down-right of the marker; flip sides when it would
    // overflow the viewport; never closer than 8px to an edge.
    let fx = screenX + markerSize / 2 + OFFSET;
    let fy = screenY + markerSize / 2 + OFFSET;
    if (fx + SIZE > window.innerWidth - 8) fx = screenX - markerSize / 2 - OFFSET - SIZE;
    if (fy + SIZE > window.innerHeight - 8) fy = screenY - markerSize / 2 - OFFSET - SIZE;
    fx = Math.max(8, Math.min(window.innerWidth - 8 - SIZE, fx));
    fy = Math.max(8, Math.min(window.innerHeight - 8 - SIZE, fy));
    frame.style.left = `${fx}px`;
    frame.style.top = `${fy}px`;
    frame.style.display = 'block';
  }

  function hide() {
    if (!frame) return;
    frame.style.display = 'none';
    marker.style.display = 'none';
  }

  global.Loupe = { show, hide };
})(window);
