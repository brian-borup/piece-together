'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  const S = 100;            // a piece's square, in world units
  const PAD = 32;           // room around the square for tabs
  const COUNTS = [12, 24, 48, 96, 150, 300];
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  // ---------- small helpers ----------

  const settings = {
    get(k, d) { try { const v = localStorage.getItem('pt.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('pt.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
  };

  let toastTimer = null;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
  }

  function fmt(ms) {
    const t = Math.floor(ms / 1000);
    const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60;
    const p = (n) => String(n).padStart(2, '0');
    return h ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
  }

  const canvasBlob = (c, type, q) => new Promise((res) => c.toBlob(res, type, q));
  const newSeed = () => (Math.random() * 4294967296) >>> 0;

  // ---------- saved puzzle (IndexedDB: the picture is too big for localStorage) ----------

  let dbp = null;
  function db() {
    if (!dbp) {
      dbp = new Promise((res, rej) => {
        const r = indexedDB.open('piece-together', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
    }
    return dbp;
  }
  async function dbOp(mode, fn) {
    try {
      const d = await db();
      return await new Promise((res, rej) => {
        const tx = d.transaction('kv', mode);
        const req = fn(tx.objectStore('kv'));
        tx.oncomplete = () => res(req && req.result);
        tx.onerror = () => rej(tx.error);
      });
    } catch { return undefined; }
  }
  const dbGet = (k) => dbOp('readonly', (s) => s.get(k));
  const dbSet = (k, v) => dbOp('readwrite', (s) => s.put(v, k));
  const dbDel = (k) => dbOp('readwrite', (s) => s.delete(k));

  // ---------- sound (synthesized, no files) ----------

  let soundOn = settings.get('sound', true);
  let actx = null;
  function audio() {
    if (!soundOn) return null;
    if (!actx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      actx = new AC();
    }
    if (actx.state === 'suspended') actx.resume();
    return actx;
  }
  function tone(freq, dur, type, vol, delay = 0) {
    const a = audio();
    if (!a) return;
    const t0 = a.currentTime + delay;
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(a.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
  }
  const playSnap = (big) => { tone(big ? 440 : 620, 0.08, 'triangle', 0.2); tone(big ? 660 : 930, 0.06, 'sine', 0.08, 0.015); };
  const playWin = () => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.5, 'triangle', 0.14, i * 0.1));

  // ---------- grid & layout maths ----------

  // The grid closest to n pieces whose squares match the picture's shape.
  function gridFor(n, aspect) {
    let best = null;
    for (let cols = 2; cols <= 60; cols++) {
      const rows = Math.max(2, Math.round(cols / aspect));
      const err = Math.abs(cols * rows - n) / n + Math.abs(Math.log(cols / rows / aspect)) * 0.6;
      if (!best || err < best.err) best = { cols, rows, err };
    }
    return best;
  }

  // The middle of the picture, trimmed to the grid's shape.
  function cropFor(w, h, cols, rows) {
    const a = cols / rows;
    let sw = w, sh = w / a;
    if (sh > h) { sh = h; sw = h * a; }
    return { sx: (w - sw) / 2, sy: (h - sh) / 2, sw, sh };
  }

  // Spots for loose pieces inside the table area b, keeping clear of the frame.
  function slotsIn(b, cols, rows) {
    const W = cols * S, H = rows * S, step = S * 1.45, gap = S * 0.25;
    const spanX = b.w - 2 * PAD - S, spanY = b.h - 2 * PAD - S;
    if (spanX < 0 || spanY < 0) return [];
    const nx = Math.floor(spanX / step) + 1, ny = Math.floor(spanY / step) + 1;
    const ox = b.x + PAD + (spanX - (nx - 1) * step) / 2;
    const oy = b.y + PAD + (spanY - (ny - 1) * step) / 2;
    const out = [];
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const x = ox + i * step, y = oy + j * step;
        const hitsFrame = x + S + PAD > -gap && x - PAD < W + gap && y + S + PAD > -gap && y - PAD < H + gap;
        if (!hitsFrame) out.push({ x, y });
      }
    }
    return out;
  }

  // A table area shaped like the screen, just big enough to lay every piece
  // out around the frame.
  function makeBounds(cols, rows, n, aspect) {
    const W = cols * S, H = rows * S;
    for (let k = 1.2; k < 12; k += 0.08) {
      let bw = W * k + S, bh = H * k + S;
      if (bw / bh < aspect) bw = bh * aspect; else bh = bw / aspect;
      const b = { x: (W - bw) / 2, y: (H - bh) / 2, w: bw, h: bh };
      if (slotsIn(b, cols, rows).length >= n) return b;
    }
    return { x: -W, y: -H, w: W * 3, h: H * 3 };
  }

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // ---------- sample pictures ----------

  // A random photo from Lorem Picsum (Unsplash photos, free to use). Shaped to
  // the screen so it fills a phone held upright.
  async function onlinePhoto() {
    const portrait = innerHeight > innerWidth * 1.15;
    const url = `https://picsum.photos/${portrait ? '1200/1600' : '1600/1200'}?random=${newSeed()}`;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 9000);
    try {
      const res = await fetch(url, { signal: ctl.signal, cache: 'no-store' });
      if (!res.ok) throw new Error(res.status);
      return await res.blob();
    } finally {
      clearTimeout(timer);
    }
  }

  // A colourful countryside drawn in code, so it works offline. Colours are
  // spread around the colour wheel so every part of the puzzle looks different.
  function sampleImage() {
    const W = 1600, H = 1200;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    const r = Shapes.rng(newSeed());
    const rand = (a, b) => a + r() * (b - a);
    const pick = (list) => list[Math.floor(r() * list.length)];
    const hsl = (h, s, l, a = 1) => `hsla(${((h % 360) + 360) % 360},${s}%,${l}%,${a})`;
    const h0 = rand(0, 360);
    const horizon = H * rand(0.42, 0.5);

    // Sky sweeping across the colour wheel: deep at the top, warm at the horizon.
    const sky = g.createLinearGradient(0, 0, 0, horizon + 60);
    sky.addColorStop(0, hsl(h0 + 220, 65, 30));
    sky.addColorStop(0.45, hsl(h0 + 270, 60, 55));
    sky.addColorStop(0.8, hsl(h0 + 330, 75, 70));
    sky.addColorStop(1, hsl(h0 + 30, 90, 78));
    g.fillStyle = sky;
    g.fillRect(0, 0, W, horizon + 60);

    const sx = rand(W * 0.15, W * 0.85), sy = rand(horizon * 0.35, horizon * 0.75), sr = rand(60, 95);
    const glow = g.createRadialGradient(sx, sy, sr * 0.6, sx, sy, sr * 5);
    glow.addColorStop(0, hsl(h0 + 40, 100, 85, 0.7));
    glow.addColorStop(1, hsl(h0 + 40, 100, 85, 0));
    g.fillStyle = glow;
    g.fillRect(0, 0, W, horizon + 60);
    g.fillStyle = hsl(h0 + 45, 100, 92);
    g.beginPath(); g.arc(sx, sy, sr, 0, Math.PI * 2); g.fill();

    if (r() < 0.6) {
      const rx = rand(W * 0.3, W * 0.7), rr = rand(W * 0.35, W * 0.5);
      g.lineWidth = 16;
      [0, 30, 55, 120, 220, 275].forEach((hue, i) => {
        g.strokeStyle = hsl(hue, 90, 60, 0.32);
        g.beginPath(); g.arc(rx, horizon + 40, rr - i * 15, Math.PI, 0); g.stroke();
      });
    }

    for (let i = 0; i < 8; i++) {
      const cx = rand(0, W), cy = rand(horizon * 0.1, horizon * 0.6), cw = rand(120, 280), hue = h0 + rand(280, 380);
      for (let k = 0; k < 6; k++) {
        g.fillStyle = hsl(hue, 70, 90, rand(0.25, 0.5));
        g.beginPath();
        g.ellipse(cx + rand(-cw, cw) * 0.6, cy + rand(-14, 14), cw * rand(0.25, 0.45), rand(16, 34), 0, 0, Math.PI * 2);
        g.fill();
      }
    }

    for (let i = 0, n = 2 + Math.floor(r() * 4); i < n; i++) {
      const bx = rand(80, W - 80), by = rand(70, horizon * 0.7), br = rand(28, 60);
      const cols = [hsl(h0 + rand(0, 360), 85, 58), hsl(h0 + rand(0, 360), 85, 62), hsl(h0 + rand(0, 360), 80, 52)];
      g.save();
      g.beginPath(); g.ellipse(bx, by, br, br * 1.15, 0, 0, Math.PI * 2); g.clip();
      for (let s = 0; s < 8; s++) {
        g.fillStyle = cols[s % 3];
        g.fillRect(bx - br + (s * br) / 4, by - br * 1.2, br / 4 + 1, br * 2.4);
      }
      g.restore();
      g.strokeStyle = 'rgba(60,40,30,0.7)'; g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(bx - br * 0.5, by + br); g.lineTo(bx - br * 0.18, by + br * 1.55);
      g.moveTo(bx + br * 0.5, by + br); g.lineTo(bx + br * 0.18, by + br * 1.55);
      g.stroke();
      g.fillStyle = '#7a4a26';
      g.fillRect(bx - br * 0.2, by + br * 1.55, br * 0.4, br * 0.3);
    }

    // Distant mountains, each range a different hue.
    for (let l = 0; l < 3; l++) {
      const hue = h0 + 200 + l * 40, base = horizon - 10 + l * 25, amp = rand(140, 220) - l * 40;
      let y = rand(0.3, 0.7), v = 0;
      g.fillStyle = hsl(hue, 35 + l * 8, 62 - l * 10);
      g.beginPath(); g.moveTo(0, H);
      for (let x = 0; x <= W; x += 10) {
        v = clamp(v + rand(-0.06, 0.06), -0.08, 0.08);
        y = clamp(y + v, 0, 1);
        g.lineTo(x, base - y * amp);
      }
      g.lineTo(W, H); g.closePath(); g.fill();
    }

    // Rolling hills; the middle ones are a patchwork of brightly coloured fields.
    const fieldHues = [50, 280, 10, 100, 140, 30, 320, 190, h0, h0 + 120, h0 + 240];
    const hills = 4;
    for (let l = 0; l < hills; l++) {
      const base = horizon + 40 + l * (H - horizon) * 0.2, amp = rand(30, 70);
      const f1 = rand(0.002, 0.005), f2 = rand(0.006, 0.012), p1 = rand(0, 6), p2 = rand(0, 6);
      const yAt = (x) => base + amp * (Math.sin(x * f1 + p1) * 0.65 + Math.sin(x * f2 + p2) * 0.35);
      const path = new Path2D();
      path.moveTo(0, H);
      for (let x = 0; x <= W; x += 8) path.lineTo(x, yAt(x));
      path.lineTo(W, H); path.closePath();
      const green = h0 + 80 + l * 25;
      g.fillStyle = hsl(green, 55, 48 - l * 6);
      g.fill(path);

      g.save();
      g.clip(path);
      if (l === 1 || l === 2) {
        const angle = rand(-0.5, 0.5);
        g.translate(W / 2, base);
        g.rotate(angle);
        for (let x = -W; x < W;) {
          const w = rand(60, 160);
          g.fillStyle = hsl(pick(fieldHues), rand(55, 80), rand(45, 65));
          g.fillRect(x, -200, w, H);
          g.fillStyle = 'rgba(40,60,20,0.35)';
          g.fillRect(x + w - 3, -200, 4, H);
          x += w;
        }
        g.setTransform(1, 0, 0, 1, 0, 0);
        const shade = g.createLinearGradient(0, base - amp, 0, H);
        shade.addColorStop(0, 'rgba(255,255,255,0.1)');
        shade.addColorStop(1, 'rgba(0,0,0,0.3)');
        g.fillStyle = shade;
        g.fillRect(0, 0, W, H);
      }
      g.restore();

      // Trees and little houses along the ridge.
      for (let i = 0; i < 14; i++) {
        const x = rand(0, W), y = yAt(x), size = (14 + l * 7) * rand(0.8, 1.3);
        if (r() < 0.3 && l < 3) {
          g.fillStyle = hsl(h0 + rand(0, 360), 70, 62);
          g.fillRect(x - size * 0.6, y - size, size * 1.2, size);
          g.fillStyle = hsl(rand(0, 30), 60, 35);
          g.beginPath(); g.moveTo(x - size * 0.8, y - size); g.lineTo(x, y - size * 1.7); g.lineTo(x + size * 0.8, y - size); g.fill();
          g.fillStyle = hsl(50, 90, 80);
          g.fillRect(x - size * 0.2, y - size * 0.6, size * 0.3, size * 0.3);
        } else {
          g.fillStyle = '#5a3a20';
          g.fillRect(x - 2, y - size * 0.6, 4, size * 0.6);
          g.fillStyle = hsl(green + rand(-30, 40), 55, rand(28, 45));
          g.beginPath(); g.arc(x, y - size, size * 0.6, 0, Math.PI * 2); g.fill();
        }
      }
    }

    // Flowers scattered in the foreground.
    const flowerHues = [0, 50, 280, 320, 200, 30, h0];
    for (let i = 0; i < 900; i++) {
      const y = H - Math.pow(r(), 1.6) * (H - horizon) * 0.45;
      const near = (y - horizon) / (H - horizon);
      g.fillStyle = hsl(pick(flowerHues), 85, rand(55, 75), 0.9);
      g.beginPath(); g.arc(rand(0, W), y, rand(1.5, 4.5) * near * 1.6, 0, Math.PI * 2); g.fill();
    }
    return c;
  }

  // ===================== Start screen =====================

  let chosen = null;        // canvas holding the picked picture
  let chosenSeed = newSeed();
  let count = settings.get('count', matchMedia('(min-width: 900px)').matches ? 48 : 24);
  if (!COUNTS.includes(count)) count = 24;

  function renderCounts() {
    const box = $('counts');
    box.innerHTML = '';
    for (const n of COUNTS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(n === count));
      const label = n <= 12 ? 'Quick' : n <= 24 ? 'Easy' : n <= 48 ? 'Relaxed' : n <= 96 ? 'Medium' : n <= 150 ? 'Hard' : 'Epic';
      b.innerHTML = `${n}<small>${label}</small>`;
      b.addEventListener('click', () => {
        count = n;
        settings.set('count', n);
        renderCounts();
        drawPreview();
      });
      box.appendChild(b);
    }
  }

  function setChosen(canvas) {
    chosen = canvas;
    chosenSeed = newSeed();
    $('drop').classList.add('has-image');
    $('dropText').hidden = true;
    $('previewCanvas').hidden = false;
    $('changeBtn').hidden = false;
    $('startBtn').disabled = false;
    drawPreview();
  }

  // Shows the trimmed picture with the actual cut drawn on it.
  function drawPreview() {
    const info = $('gridInfo');
    if (!chosen) { info.textContent = 'Pick a picture first.'; return; }
    const { cols, rows } = gridFor(count, chosen.width / chosen.height);
    const cr = cropFor(chosen.width, chosen.height, cols, rows);
    const cv = $('previewCanvas');
    const long = 1000;
    if (cols >= rows) { cv.width = long; cv.height = Math.round(long * rows / cols); }
    else { cv.height = long; cv.width = Math.round(long * cols / rows); }
    const g = cv.getContext('2d');
    g.drawImage(chosen, cr.sx, cr.sy, cr.sw, cr.sh, 0, 0, cv.width, cv.height);
    const k = cv.width / (cols * S);
    const E = Shapes.edges(cols, rows, chosenSeed);
    g.save();
    g.scale(k, k);
    g.lineJoin = 'round';
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const p = Shapes.path(cols, rows, S, E, c, r);
        g.lineWidth = 3.2 / k; g.strokeStyle = 'rgba(0,0,0,0.35)'; g.stroke(p);
        g.lineWidth = 1.4 / k; g.strokeStyle = 'rgba(255,255,255,0.8)'; g.stroke(p);
      }
    }
    g.restore();
    const trimmed = Math.abs(cr.sw - chosen.width) > 2 || Math.abs(cr.sh - chosen.height) > 2;
    info.textContent = `${cols * rows} pieces, ${cols} across and ${rows} down.` + (trimmed ? ' The edges of the picture are trimmed to fit.' : '');
  }

  function downscale(src, w, h, max = 3000) {
    const k = Math.min(1, max / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c;
  }

  async function loadImageFile(file) {
    if (!file) return;
    if (file.type && !file.type.startsWith('image/')) { toast('That file isn’t a picture.'); return; }
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      if (img.naturalWidth < 40 || img.naturalHeight < 40) { toast('That picture is too small.'); return; }
      setChosen(downscale(img, img.naturalWidth, img.naturalHeight));
    } catch {
      toast('Couldn’t open that picture. Try a JPEG or PNG.');
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  let resumeUrl = null;
  async function refreshResume() {
    const st = await dbGet('state');
    const art = await dbGet('art');
    const card = $('resume');
    if (!st || !art || st.done) { card.hidden = true; return; }
    if (resumeUrl) URL.revokeObjectURL(resumeUrl);
    resumeUrl = URL.createObjectURL(art);
    $('resumeThumb').src = resumeUrl;
    const placed = st.pieces.filter((p) => p[3]).length;
    $('resumeInfo').textContent = `${placed} of ${st.pieces.length} pieces placed · ${fmt(st.elapsed)}`;
    card.hidden = false;
  }

  function renderSound() { $('soundBtn').textContent = soundOn ? 'Sound: on' : 'Sound: off'; }

  function initStart() {
    renderCounts();
    renderSound();
    drawPreview();
    $('file').addEventListener('change', (e) => { loadImageFile(e.target.files[0]); e.target.value = ''; });
    $('changeBtn').addEventListener('click', () => $('file').click());
    $('sampleBtn').addEventListener('click', () => setChosen(sampleImage()));
    $('photoBtn').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (btn.disabled) return;
      btn.disabled = true;
      btn.textContent = 'Fetching a photo…';
      try {
        await loadImageFile(await onlinePhoto());
      } catch {
        toast('Couldn’t get a photo online, so here’s a drawn one.');
        setChosen(sampleImage());
      } finally {
        btn.disabled = false;
        btn.textContent = 'Random online photo';
      }
    });
    $('startBtn').addEventListener('click', async () => {
      if (!$('resume').hidden && !confirm('Start a new puzzle? The one in progress will be replaced.')) return;
      startNew();
    });
    $('resumeBtn').addEventListener('click', resume);
    $('soundBtn').addEventListener('click', () => {
      soundOn = !soundOn;
      settings.set('sound', soundOn);
      renderSound();
      if (soundOn) playSnap();
    });

    const drop = $('drop');
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('over');
      loadImageFile([...e.dataTransfer.files].find((f) => f.type.startsWith('image/')));
    });
    document.addEventListener('paste', (e) => {
      if ($('start').hidden) return;
      const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
      if (f) loadImageFile(f);
    });
    refreshResume();
  }

  function showScreen(id) {
    $('start').hidden = id !== 'start';
    $('game').hidden = id !== 'game';
  }

  // ===================== The puzzle =====================

  const table = $('table'), world = $('world'), frame = $('frame');
  const hitCtx = document.createElement('canvas').getContext('2d');
  let P = null;             // the puzzle being played
  const view = { z: 1, tx: 0, ty: 0, fitZ: 1 };
  let tableRect = null;

  async function startNew() {
    if (!chosen) return;
    const { cols, rows } = gridFor(count, chosen.width / chosen.height);
    const cr = cropFor(chosen.width, chosen.height, cols, rows);
    const W = cols * S, H = rows * S;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    // Canvas pixels per world unit: sharp enough when zoomed in, without
    // blowing the phone's memory on big puzzles or upscaling small pictures.
    const res = clamp(Math.min(1.6, 0.9 * dpr, cr.sw / W, 4096 / Math.max(W, H)), 0.3, 2);
    const art = document.createElement('canvas');
    art.width = Math.round(W * res);
    art.height = Math.round(H * res);
    art.getContext('2d').drawImage(chosen, cr.sx, cr.sy, cr.sw, cr.sh, 0, 0, art.width, art.height);

    showScreen('game');
    const av = availableArea();
    const bounds = makeBounds(cols, rows, cols * rows, av.w / av.h);
    const slots = shuffle(slotsIn(bounds, cols, rows)).slice(0, cols * rows);
    const jitter = () => (Math.random() - 0.5) * S * 0.16;
    const pieces = [];
    for (let i = 0; i < cols * rows; i++) pieces.push([slots[i].x + jitter(), slots[i].y + jitter(), i, 0]);
    const st = { v: 1, cols, rows, seed: chosenSeed, bounds, elapsed: 0, pieces, edgesOnly: false };
    begin(art, st);
    dbDel('state');
    const blob = await canvasBlob(art, 'image/jpeg', 0.92);
    if (blob) await dbSet('art', blob);
    saveNow();
  }

  async function resume() {
    if (P && !P.done) { showScreen('game'); onShowGame(); return; }
    const st = await dbGet('state');
    const blob = await dbGet('art');
    if (!st || !blob) { refreshResume(); return; }
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const art = document.createElement('canvas');
      art.width = img.naturalWidth;
      art.height = img.naturalHeight;
      art.getContext('2d').drawImage(img, 0, 0);
      showScreen('game');
      begin(art, st);
    } catch {
      toast('Couldn’t load the saved puzzle.');
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function begin(art, st) {
    const W = st.cols * S, H = st.rows * S;
    P = {
      cols: st.cols, rows: st.rows, seed: st.seed, bounds: st.bounds,
      elapsed: st.elapsed || 0, edgesOnly: !!st.edgesOnly, done: false,
      art, W, H, res: art.width / W,
      groups: new Map(), pieces: [], zTop: 10,
    };
    const E = Shapes.edges(P.cols, P.rows, P.seed);

    for (const el of [...world.querySelectorAll('.piece')]) el.remove();
    frame.style.width = W + 'px';
    frame.style.height = H + 'px';
    for (const id of ['ghost', 'finalArt']) {
      const c = $(id);
      c.width = art.width; c.height = art.height;
      c.getContext('2d').drawImage(art, 0, 0);
    }
    $('finalArt').classList.remove('show');
    $('ghost').classList.toggle('on', settings.get('ghost', false));
    $('win').hidden = true;
    $('peek').hidden = true;

    const frag = document.createDocumentFragment();
    st.pieces.forEach((s, i) => {
      const c = i % P.cols, r = Math.floor(i / P.cols);
      const path = Shapes.path(P.cols, P.rows, S, E, c, r);
      const p = {
        i, c, r, x: s[0], y: s[1], g: s[2], locked: !!s[3], path, hidden: false,
        edge: c === 0 || r === 0 || c === P.cols - 1 || r === P.rows - 1,
        z: 0, el: renderPiece(c, r, path),
      };
      P.pieces.push(p);
      if (!P.groups.has(p.g)) P.groups.set(p.g, []);
      P.groups.get(p.g).push(p);
      frag.appendChild(p.el);
    });
    world.appendChild(frag);
    for (const p of P.pieces) {
      if (p.locked) { p.el.classList.add('locked'); p.z = 1; } else { p.z = ++P.zTop; }
      p.el.style.zIndex = p.z;
      place(p);
    }
    applyEdges();
    syncTools();
    onShowGame();
    fit();
    updateProgress();
  }

  function renderPiece(c, r, path) {
    const res = P.res, size = S + 2 * PAD;
    const cv = document.createElement('canvas');
    cv.className = 'piece';
    cv.width = Math.ceil(size * res);
    cv.height = Math.ceil(size * res);
    cv.style.width = size + 'px';
    cv.style.height = size + 'px';
    const g = cv.getContext('2d');
    g.setTransform(res, 0, 0, res, 0, 0);
    g.translate(PAD - c * S, PAD - r * S);
    g.save();
    g.clip(path);
    // Only copy the patch of the picture this piece covers (kept inside the
    // picture, as Safari draws nothing for out-of-range source rectangles).
    const x0 = Math.max(0, c * S - PAD), y0 = Math.max(0, r * S - PAD);
    const x1 = Math.min(P.W, (c + 1) * S + PAD), y1 = Math.min(P.H, (r + 1) * S + PAD);
    g.drawImage(P.art, x0 * P.res, y0 * P.res, (x1 - x0) * P.res, (y1 - y0) * P.res, x0, y0, x1 - x0, y1 - y0);
    // A soft bevel: light on the top-left inside edge, shade on the bottom-right.
    g.lineWidth = 2.6;
    g.translate(1.3, 1.3);
    g.strokeStyle = 'rgba(255,255,255,0.3)';
    g.stroke(path);
    g.translate(-2.6, -2.6);
    g.strokeStyle = 'rgba(0,0,0,0.32)';
    g.stroke(path);
    g.restore();
    g.lineWidth = 0.8;
    g.strokeStyle = 'rgba(0,0,0,0.35)';
    g.stroke(path);
    return cv;
  }

  function place(p) {
    p.el.style.transform = `translate3d(${p.x - PAD}px, ${p.y - PAD}px, 0)`;
  }

  function moveGroup(gid, dx, dy) {
    for (const q of P.groups.get(gid)) { q.x += dx; q.y += dy; place(q); }
  }

  function raise(gid) {
    for (const q of P.groups.get(gid)) { q.z = ++P.zTop; q.el.style.zIndex = q.z; }
  }

  function lockGroup(gid) {
    for (const q of P.groups.get(gid)) {
      q.locked = true;
      q.z = 1;
      q.el.style.zIndex = 1;
      q.el.classList.add('locked');
      q.el.classList.remove('lifted');
    }
  }

  function merge(a, b) {
    const A = P.groups.get(a), B = P.groups.get(b);
    const [keep, gone] = A.length >= B.length ? [a, b] : [b, a];
    const K = P.groups.get(keep);
    const locked = A[0].locked || B[0].locked;
    for (const q of P.groups.get(gone)) { q.g = keep; K.push(q); }
    P.groups.delete(gone);
    if (locked) lockGroup(keep); else raise(keep);
    return keep;
  }

  function flash(list) {
    for (const q of list.slice(0, 80)) {
      q.el.classList.remove('snap');
      void q.el.offsetWidth;
      q.el.classList.add('snap');
      setTimeout(() => q.el.classList.remove('snap'), 500);
    }
  }

  // After a drop: join any neighbours that line up, then snap into the frame
  // if close enough to the right spot.
  function settle(gid) {
    const moved = [...P.groups.get(gid)];
    const snap = clamp(16 / view.z, S * 0.18, S * 0.4);
    let joined = false;
    for (let again = true; again;) {
      again = false;
      outer:
      for (const p of P.groups.get(gid)) {
        for (const [dc, dr] of DIRS) {
          const c = p.c + dc, r = p.r + dr;
          if (c < 0 || r < 0 || c >= P.cols || r >= P.rows) continue;
          const q = P.pieces[r * P.cols + c];
          if (q.g === p.g || q.hidden) continue;
          const ex = q.x - (p.x + dc * S), ey = q.y - (p.y + dr * S);
          if (Math.hypot(ex, ey) < snap) {
            moveGroup(gid, ex, ey);
            gid = merge(gid, q.g);
            joined = again = true;
            break outer;
          }
        }
      }
    }
    const G = P.groups.get(gid);
    let locked = G[0].locked;
    if (!locked) {
      const p = G[0];
      const dx = p.c * S - p.x, dy = p.r * S - p.y;
      if (Math.hypot(dx, dy) < snap) {
        moveGroup(gid, dx, dy);
        lockGroup(gid);
        locked = true;
      }
    }
    if (joined || locked) {
      flash(moved);
      playSnap(locked);
      if (navigator.vibrate) navigator.vibrate(8);
    }
    applyEdges();
    updateProgress();
    checkWin();
    save();
  }

  function checkWin() {
    if (P.done) return;
    if (P.pieces.every((p) => p.locked)) { win(); return; }
    if (P.groups.size === 1) {
      // All joined up but off to the side: glide it into the frame.
      const [gid] = P.groups.keys();
      const p = P.pieces[0];
      glide(() => moveGroup(gid, p.c * S - p.x, p.r * S - p.y));
      lockGroup(gid);
      setTimeout(win, 450);
    }
  }

  function glide(fn) {
    world.classList.add('glide');
    void world.offsetWidth;
    fn();
    setTimeout(() => world.classList.remove('glide'), 450);
  }

  function win() {
    if (P.done) return;
    P.done = true;
    stopTimer();
    updateProgress();
    dbDel('state');
    dbDel('art');
    playWin();
    setTimeout(() => $('finalArt').classList.add('show'), 150);
    setTimeout(() => {
      $('winInfo').textContent = `${P.pieces.length} pieces in ${fmt(P.elapsed)}.`;
      $('win').hidden = false;
      confetti();
    }, 900);
  }

  function confetti() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const colors = ['#f2b544', '#f4efe6', '#e0952f', '#7fd1b9', '#f08a5d', '#a78bfa'];
    const box = $('game');
    for (let i = 0; i < 90; i++) {
      const d = document.createElement('span');
      d.className = 'confetti';
      d.style.left = Math.random() * 100 + 'vw';
      d.style.background = colors[i % colors.length];
      d.style.setProperty('--dx', (Math.random() - 0.5) * 200 + 'px');
      d.style.setProperty('--rot', (Math.random() * 1080 - 540) + 'deg');
      d.style.animationDuration = 1.8 + Math.random() * 1.6 + 's';
      d.style.animationDelay = Math.random() * 0.4 + 's';
      box.appendChild(d);
      setTimeout(() => d.remove(), 4000);
    }
  }

  function updateProgress() {
    const placed = P.pieces.filter((p) => p.locked).length;
    $('progress').textContent = `${placed} / ${P.pieces.length}`;
  }

  // "Edges" hides loose middle pieces so the border is easier to find.
  function applyEdges() {
    for (const p of P.pieces) {
      const hide = P.edgesOnly && !p.locked && !p.edge && P.groups.get(p.g).length === 1;
      if (hide !== p.hidden) { p.hidden = hide; p.el.style.display = hide ? 'none' : ''; }
    }
  }

  function spread() {
    const loose = P.pieces.filter((p) => !p.locked && !p.hidden && P.groups.get(p.g).length === 1);
    if (!loose.length) return;
    // Keep clear of groups already built up on the table.
    const boxes = [];
    for (const G of P.groups.values()) {
      if (G.length < 2 || G[0].locked) continue;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const q of G) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x + S); y1 = Math.max(y1, q.y + S); }
      boxes.push([x0 - PAD, y0 - PAD, x1 + PAD, y1 + PAD]);
    }
    const free = slotsIn(P.bounds, P.cols, P.rows).filter((s) =>
      !boxes.some(([x0, y0, x1, y1]) => s.x + S + PAD > x0 && s.x - PAD < x1 && s.y + S + PAD > y0 && s.y - PAD < y1));
    // Fill the spots nearest the frame first, so pieces stay close at hand.
    const cx = P.W / 2, cy = P.H / 2;
    free.sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy));
    const spots = shuffle(free.slice(0, loose.length));
    shuffle(loose);
    glide(() => {
      loose.forEach((p, i) => {
        const s = spots[i] || { x: P.bounds.x + Math.random() * (P.bounds.w - S), y: P.bounds.y + Math.random() * (P.bounds.h - S) };
        p.x = s.x + (Math.random() - 0.5) * S * 0.12;
        p.y = s.y + (Math.random() - 0.5) * S * 0.12;
        p.z = ++P.zTop;
        p.el.style.zIndex = p.z;
        place(p);
      });
    });
    save();
  }

  // ---------- timer & saving ----------

  let tick = null, lastT = 0;
  function startTimer() {
    stopTimer();
    if (!P || P.done) return;
    lastT = performance.now();
    tick = setInterval(() => {
      const now = performance.now();
      P.elapsed += now - lastT;
      lastT = now;
      $('timer').textContent = fmt(P.elapsed);
    }, 500);
  }
  function stopTimer() {
    if (tick && P) P.elapsed += performance.now() - lastT;
    clearInterval(tick);
    tick = null;
  }

  let saveT = null;
  function save() { clearTimeout(saveT); saveT = setTimeout(saveNow, 400); }
  function saveNow() {
    clearTimeout(saveT);
    if (!P || P.done) return Promise.resolve();
    if (tick) { const now = performance.now(); P.elapsed += now - lastT; lastT = now; }
    return dbSet('state', {
      v: 1, cols: P.cols, rows: P.rows, seed: P.seed, bounds: P.bounds,
      elapsed: P.elapsed, edgesOnly: P.edgesOnly,
      pieces: P.pieces.map((p) => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10, p.g, p.locked ? 1 : 0]),
    });
  }

  function onShowGame() {
    tableRect = table.getBoundingClientRect();
    $('timer').textContent = fmt(P.elapsed);
    startTimer();
  }

  document.addEventListener('visibilitychange', () => {
    if ($('game').hidden || !P) return;
    if (document.hidden) { stopTimer(); saveNow(); } else startTimer();
  });
  window.addEventListener('pagehide', () => { if (P && !$('game').hidden) saveNow(); });

  // ---------- view: pan & zoom ----------

  function availableArea() {
    tableRect = table.getBoundingClientRect();
    const top = $('topbar').getBoundingClientRect().bottom - tableRect.top + 8;
    const bottom = tableRect.bottom - $('toolbar').getBoundingClientRect().top + 8;
    return { top, w: Math.max(100, tableRect.width - 16), h: Math.max(100, tableRect.height - top - bottom) };
  }

  function applyView() {
    world.style.transform = `translate(${view.tx}px, ${view.ty}px) scale(${view.z})`;
  }

  const minZ = () => view.fitZ * 0.6;
  const maxZ = () => Math.max(view.fitZ * 4, 3);

  function fit() {
    const b = P.bounds, av = availableArea();
    view.fitZ = Math.min(av.w / b.w, av.h / b.h);
    view.z = view.fitZ;
    view.tx = (tableRect.width - b.w * view.z) / 2 - b.x * view.z;
    view.ty = av.top + (av.h - b.h * view.z) / 2 - b.y * view.z;
    applyView();
  }

  function clampView() {
    const b = P.bounds, w = tableRect.width, h = tableRect.height, z = view.z;
    view.tx = clamp(view.tx, w * 0.3 - (b.x + b.w) * z, w * 0.7 - b.x * z);
    view.ty = clamp(view.ty, h * 0.3 - (b.y + b.h) * z, h * 0.7 - b.y * z);
  }

  function zoomAt(pt, z) {
    z = clamp(z, minZ(), maxZ());
    const wx = (pt.x - view.tx) / view.z, wy = (pt.y - view.ty) / view.z;
    view.z = z;
    view.tx = pt.x - wx * z;
    view.ty = pt.y - wy * z;
    clampView();
    applyView();
  }

  const local = (e) => ({ x: e.clientX - tableRect.left, y: e.clientY - tableRect.top });
  const toWorld = (pt) => ({ x: (pt.x - view.tx) / view.z, y: (pt.y - view.ty) / view.z });

  // The top loose piece under a world point. On touch, a near miss on a small
  // piece still counts.
  function hitTest(w, touch) {
    let best = null;
    for (const p of P.pieces) {
      if (p.locked || p.hidden || (best && p.z < best.z)) continue;
      const lx = w.x - p.x, ly = w.y - p.y;
      if (lx < -PAD || ly < -PAD || lx > S + PAD || ly > S + PAD) continue;
      if (hitCtx.isPointInPath(p.path, lx + p.c * S, ly + p.r * S)) best = p;
    }
    if (best || !touch) return best;
    const m = 14 / view.z;
    for (const p of P.pieces) {
      if (p.locked || p.hidden || (best && p.z < best.z)) continue;
      if (w.x > p.x - m && w.x < p.x + S + m && w.y > p.y - m && w.y < p.y + S + m) best = p;
    }
    return best;
  }

  // ---------- pointer input ----------

  const pointers = new Map();
  let drag = null;

  function startPinch() {
    const [a, b] = [...pointers.values()];
    drag = {
      type: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      m0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, z0: view.z, tx0: view.tx, ty0: view.ty,
    };
  }

  function endPieceDrag() {
    const gid = drag.gid;
    table.classList.remove('dragging');
    drag = null;
    if (!P.groups.has(gid)) return;
    for (const q of P.groups.get(gid)) q.el.classList.remove('lifted');
    settle(gid);
  }

  table.addEventListener('pointerdown', (e) => {
    if (!P || P.done || (e.pointerType === 'mouse' && e.button !== 0)) return;
    audio();
    tableRect = table.getBoundingClientRect();
    try { table.setPointerCapture(e.pointerId); } catch { /* already gone */ }
    pointers.set(e.pointerId, local(e));
    if (pointers.size === 2) {
      if (drag && drag.type === 'piece') endPieceDrag();
      startPinch();
      return;
    }
    if (pointers.size > 2) return;
    const w = toWorld(local(e));
    const p = hitTest(w, e.pointerType !== 'mouse');
    if (p) {
      raise(p.g);
      for (const q of P.groups.get(p.g)) q.el.classList.add('lifted');
      drag = { type: 'piece', id: e.pointerId, gid: p.g, wx: w.x, wy: w.y };
      table.classList.add('dragging');
    } else {
      const pt = local(e);
      drag = { type: 'pan', id: e.pointerId, x: pt.x, y: pt.y };
      table.classList.add('panning');
    }
  });

  table.addEventListener('pointermove', (e) => {
    if (!P) return;
    if (!pointers.has(e.pointerId)) {
      if (e.pointerType === 'mouse' && !P.done) {
        table.classList.toggle('over-piece', !!hitTest(toWorld(local(e)), false));
      }
      return;
    }
    const pt = local(e);
    pointers.set(e.pointerId, pt);
    if (!drag) return;
    if (drag.type === 'pinch' && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const z = clamp(drag.z0 * d / drag.d0, minZ(), maxZ());
      const wx = (drag.m0.x - drag.tx0) / drag.z0, wy = (drag.m0.y - drag.ty0) / drag.z0;
      view.z = z;
      view.tx = m.x - wx * z;
      view.ty = m.y - wy * z;
      clampView();
      applyView();
    } else if (drag.type === 'piece' && drag.id === e.pointerId) {
      const w = toWorld(pt);
      let dx = w.x - drag.wx, dy = w.y - drag.wy;
      const G = P.groups.get(drag.gid);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const q of G) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
      const b = P.bounds, m = S * 0.3;
      dx = clamp(dx, b.x - m - x0, b.x + b.w + m - S - x1);
      dy = clamp(dy, b.y - m - y0, b.y + b.h + m - S - y1);
      moveGroup(drag.gid, dx, dy);
      drag.wx += dx;
      drag.wy += dy;
    } else if (drag.type === 'pan' && drag.id === e.pointerId) {
      view.tx += pt.x - drag.x;
      view.ty += pt.y - drag.y;
      drag.x = pt.x;
      drag.y = pt.y;
      clampView();
      applyView();
    }
  });

  function onUp(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (!drag) return;
    if (drag.type === 'piece' && drag.id === e.pointerId) {
      endPieceDrag();
    } else if (drag.type === 'pinch') {
      if (pointers.size === 1) {
        const [[id, pt]] = [...pointers.entries()];
        drag = { type: 'pan', id, x: pt.x, y: pt.y };
      } else if (pointers.size === 0) {
        drag = null;
      }
    } else if (drag.type === 'pan' && drag.id === e.pointerId) {
      drag = null;
    }
    if (!drag) table.classList.remove('panning');
  }
  table.addEventListener('pointerup', onUp);
  table.addEventListener('pointercancel', onUp);
  table.addEventListener('lostpointercapture', onUp);

  table.addEventListener('wheel', (e) => {
    if (!P) return;
    e.preventDefault();
    tableRect = table.getBoundingClientRect();
    const k = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
    zoomAt(local(e), view.z * k);
  }, { passive: false });

  // Stop Safari's own page pinch-zoom from fighting ours.
  document.addEventListener('gesturestart', (e) => e.preventDefault());

  let resizeT = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeT);
    resizeT = setTimeout(() => { if (P && !$('game').hidden) fit(); }, 150);
  });

  // ---------- toolbar ----------

  function syncTools() {
    $('ghostBtn').setAttribute('aria-pressed', String(settings.get('ghost', false)));
    $('edgesBtn').setAttribute('aria-pressed', String(P.edgesOnly));
    $('peekBtn').setAttribute('aria-pressed', String(!$('peek').hidden));
  }

  $('peekBtn').addEventListener('click', () => {
    const peek = $('peek');
    if (peek.hidden) {
      const c = $('peekCanvas');
      c.width = P.art.width;
      c.height = P.art.height;
      c.getContext('2d').drawImage(P.art, 0, 0);
    }
    peek.hidden = !peek.hidden;
    syncTools();
  });
  $('peek').addEventListener('click', () => { $('peek').hidden = true; syncTools(); });

  $('ghostBtn').addEventListener('click', () => {
    const on = !settings.get('ghost', false);
    settings.set('ghost', on);
    $('ghost').classList.toggle('on', on);
    syncTools();
  });

  $('edgesBtn').addEventListener('click', () => {
    P.edgesOnly = !P.edgesOnly;
    applyEdges();
    syncTools();
    save();
    if (P.edgesOnly) toast('Showing edge pieces only');
  });

  $('spreadBtn').addEventListener('click', spread);
  $('fitBtn').addEventListener('click', fit);

  $('menuBtn').addEventListener('click', async () => {
    stopTimer();
    $('peek').hidden = true;
    await saveNow();
    showScreen('start');
    refreshResume();
  });

  $('admireBtn').addEventListener('click', () => { $('win').hidden = true; });
  $('newBtn').addEventListener('click', () => {
    $('win').hidden = true;
    showScreen('start');
    refreshResume();
  });

  // ---------- go ----------

  initStart();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline support is optional */ });
  }
})();
