(() => {
  'use strict';

  const RAMP = ' .,:;-~=+*!?#%@08&$';
  const R_HAIR = 1;
  const R_FACE = 2;
  const R_BODY = 7;

  const fileInput = document.getElementById('portrait-upload');
  const uploadBtn = document.getElementById('upload-btn');
  const replayBtn = document.getElementById('replay-btn');
  const resetBtn = document.getElementById('reset-btn');
  const dropOverlay = document.getElementById('drop-overlay');
  const statusEl = document.getElementById('portrait-status');

  let statusTimer = null;
  function showStatus(msg) {
    if (!statusEl) return;
    statusEl.textContent = msg;
    statusEl.classList.add('visible');
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusEl.classList.remove('visible');
    }, 2800);
  }

  function convertImageToPortraitData(img) {
    const imgW = img.naturalWidth || img.width;
    const imgH = img.naturalHeight || img.height;
    const aspect = imgW / Math.max(1, imgH);

    // Keep source coordinate space proportional to the image aspect ratio
    const srcH = 576;
    const srcW = Math.max(320, Math.min(1024, Math.round(srcH * aspect)));
    const rows = 92;
    // Match original character cell aspect ratio (CW/CH ≈ 0.743)
    const cols = Math.max(64, Math.min(240, Math.round(rows * aspect * 1.345)));

    // Draw image into a sampling canvas at 2x grid resolution for clean smoothing
    const sampleW = cols * 2;
    const sampleH = rows * 2;
    const canvas = document.createElement('canvas');
    canvas.width = sampleW;
    canvas.height = sampleH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, sampleW, sampleH);
    ctx.drawImage(img, 0, 0, sampleW, sampleH);

    const { data } = ctx.getImageData(0, 0, sampleW, sampleH);

    // Compute per-cell luminance
    const gridLum = new Float32Array(rows * cols);
    const nonZero = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        let sum = 0;
        let maxV = 0;
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            const px = ((r * 2 + dy) * sampleW + (c * 2 + dx)) * 4;
            const lum = 0.299 * data[px] + 0.587 * data[px + 1] + 0.114 * data[px + 2];
            sum += lum;
            if (lum > maxV) maxV = lum;
          }
        }
        const v = 0.78 * (sum * 0.25) + 0.22 * maxV;
        gridLum[r * cols + c] = v;
        if (v > 8) nonZero.push(v);
      }
    }

    // Auto-contrast stretch (5th to 96th percentile) so any photo pops cleanly
    let lo = 10;
    let hi = 245;
    if (nonZero.length > 20) {
      nonZero.sort((a, b) => a - b);
      lo = nonZero[Math.floor(nonZero.length * 0.05)];
      hi = nonZero[Math.floor(nonZero.length * 0.96)];
      if (hi - lo < 40) {
        lo = Math.max(0, lo - 20);
        hi = Math.min(255, hi + 20);
      }
    }

    const faceCenter = [0.5, 0.38];
    const cells = [];

    for (let r = 0; r < rows; r++) {
      const ny = (r + 0.5) / rows;
      for (let c = 0; c < cols; c++) {
        const nx = (c + 0.5) / cols;
        const rawV = gridLum[r * cols + c];
        const norm = Math.max(0, Math.min(1, (rawV - lo) / (hi - lo)));
        const shaped = Math.pow(norm, 0.88) * 255;

        if (shaped < 12) continue;

        // Heuristic portrait regions for living motion:
        // Central upper-mid oval = face, below = body, outer/top = hair/aura
        const dxFace = (nx - faceCenter[0]) / 0.18;
        const dyFace = (ny - faceCenter[1]) / 0.22;
        const faceDistSq = dxFace * dxFace + dyFace * dyFace;

        let region = R_HAIR;
        let hw = 0;
        let hs = 0;
        let hz = 0;
        let isEdge = 0;

        if (faceDistSq <= 1.0) {
          region = R_FACE;
        } else if (ny > 0.66 && Math.abs(nx - 0.5) < 0.34) {
          region = R_BODY;
        } else {
          region = R_HAIR;
          const distFromFace = Math.max(0, Math.sqrt(faceDistSq) - 1.0);
          hw = Math.round(Math.min(1, 0.14 + distFromFace * 0.45) * 100);
          hz = ny < 0.24 ? 0 : (nx < 0.5 ? 1 : 2);
          hs = Math.floor((nx * 14 + Math.sin(ny * 8) * 0.6)) % 16;
          if (hs < 0) hs += 16;

          const outerC = nx < 0.5 ? Math.max(0, c - 2) : Math.min(cols - 1, c + 2);
          if (gridLum[r * cols + outerC] < lo + 8 && ny > 0.1) {
            isEdge = 1;
          }
        }

        const idx = Math.min(RAMP.length - 1, Math.max(1, Math.floor(Math.pow(shaped / 255, 0.9) * (RAMP.length - 1))));
        const lum = Math.min(255, Math.round(50 + shaped * 0.82));

        cells.push([c, r, idx, lum, region, hw, hs, hz, isEdge, 0]);
      }
    }

    return {
      isCustom: true,
      cols,
      rows,
      srcW,
      srcH,
      ramp: RAMP,
      faceCenter,
      eyes: {
        left: { cx: 0.44, cy: 0.35, rx: 0.03, ry: 0.02 },
        right: { cx: 0.56, cy: 0.35, rx: 0.03, ry: 0.02 },
      },
      cells,
    };
  }

  function handleFile(file) {
    if (!file || !file.type.startsWith('image/')) {
      showStatus('Please choose an image file (PNG, JPG, WebP).');
      return;
    }

    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const portraitData = convertImageToPortraitData(img);
        if (window.__WALLPAPER__ && typeof window.__WALLPAPER__.loadPortrait === 'function') {
          window.__WALLPAPER__.loadPortrait(portraitData);
          if (resetBtn) resetBtn.hidden = false;
          showStatus(`Loaded "${file.name}"`);
        }
      } catch (err) {
        console.error(err);
        showStatus('Could not process that image.');
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      showStatus('Failed to load image.');
    };
    img.src = url;
  }

  if (uploadBtn && fileInput) {
    uploadBtn.addEventListener('click', () => {
      fileInput.value = '';
      fileInput.click();
    });
    fileInput.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) handleFile(file);
    });
  }

  if (replayBtn) {
    replayBtn.addEventListener('click', () => {
      if (window.__WALLPAPER__) {
        window.__WALLPAPER__.clearElapsed();
      }
    });
  }

  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      if (window.__WALLPAPER__ && typeof window.__WALLPAPER__.resetPortrait === 'function') {
        window.__WALLPAPER__.resetPortrait();
        resetBtn.hidden = true;
        showStatus('Restored default portrait');
      }
    });
  }

  // Drag & drop support anywhere on the page
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    if (dropOverlay) dropOverlay.classList.add('active');
  });
  window.addEventListener('dragover', (e) => {
    e.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0 && dropOverlay) dropOverlay.classList.remove('active');
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    if (dropOverlay) dropOverlay.classList.remove('active');
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) handleFile(file);
  });
})();
