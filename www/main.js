'use strict';

/* ============ МИР ============ */
const WORLD_W = 960;
const WORLD_H = 600;
const CELL = 24;
const COLS = WORLD_W / CELL;   // 40 клеточек в ширину
const ROWS = WORLD_H / CELL;   // 25 в высоту

const canvas = document.getElementById('scene');
const ctx = canvas.getContext('2d');
const stage = document.getElementById('stage');
const hint = document.getElementById('hint');

let viewScale = 1;
let dpr = 1;

const state = {
  mode: 'raise',
  brush: 3,
  treeCount: 8,
  leafCount: 14,
  leafSize: 1,
  grass: 50,
  heights: new Float32Array(COLS * ROWS),  // высота каждой клеточки 0..1
  water: new Float32Array(COLS * ROWS),    // сколько воды в клеточке 0..1
  trees: [],
  blades: []                               // травинки
};

const tex = {
  leafColor: null, leafMask: null,
  soil: null, soilRelief: null,
  bark: null, barkRelief: null,
  leafSprites: [], trunk: null, base: null
};

const pointer = { x: -100, y: -100, down: false, inside: false, drag: null };

/* ============ МЕЛОЧИ ============ */
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function hash(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi);
  const c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function cellIndex(x, y) {
  const c = clamp(Math.floor(x / CELL), 0, COLS - 1);
  const r = clamp(Math.floor(y / CELL), 0, ROWS - 1);
  return r * COLS + c;
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/* ============ ЛАНДШАФТ ============ */
function genTerrain() {
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const h =
        0.55 * noise(c / 8, r / 8) +
        0.30 * noise(c / 3.5 + 40, r / 3.5 + 40) +
        0.15 * hash(c * 3 + 7, r * 5 + 1);
      const i = r * COLS + c;
      state.heights[i] = clamp(h, 0, 1);
      state.water[i] = h < 0.33 ? 1 : 0;   // низины сразу с озёрами
    }
  }
}

function regenGrass() {
  state.blades = [];
  const per = state.grass / 100 * 6;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const n = Math.floor(per + hash(c + 11, r + 17));
      for (let k = 0; k < n; k++) {
        const x = c * CELL + hash(c * 7 + k, r * 13 + k * 3) * CELL;
        const y = r * CELL + hash(c * 17 + k * 5, r * 7 + k) * CELL;
        state.blades.push({
          x, y,
          len: 4 + hash(x, y) * 7,
          ph: hash(y, x) * 6.28,
          col: Math.floor(hash(x * 3, y * 5) * 3)
        });
        if (state.blades.length > 7000) return;  // чтобы телефон не тормозил
      }
    }
  }
}

/* ============ ДЕРЕВЬЯ ============ */
function randomLandPos() {
  for (let i = 0; i < 80; i++) {
    const x = 30 + Math.random() * (WORLD_W - 60);
    const y = 40 + Math.random() * (WORLD_H - 60);
    if (state.water[cellIndex(x, y)] < 0.5) return { x, y };
  }
  return { x: WORLD_W / 2, y: WORLD_H / 2 };
}

function makeTree(x, y) {
  const leaves = [];
  for (let i = 0; i < 40; i++) {
    leaves.push({
      a: i * 2.39996 + Math.random() * 0.5,   // "золотой угол", красиво раскидывает листья
      r: Math.random() * Math.PI * 2,
      s: 0.7 + Math.random() * 0.6,
      idx: Math.floor(Math.random() * 8),
      ph: Math.random() * 6.28
    });
  }
  return { x, y, trunkH: 34 + Math.random() * 20, leaves };
}

function setTreeCount(n) {
  while (state.trees.length < n) {
    const p = randomLandPos();
    state.trees.push(makeTree(p.x, p.y));
  }
  if (state.trees.length > n) state.trees.length = n;
}

function pickTree(x, y) {
  const sorted = state.trees.slice().sort((a, b) => b.y - a.y);
  const R = 30 * state.leafSize;
  for (const t of sorted) {
    const cy = t.y - t.trunkH - 4;
    if (Math.hypot(x - t.x, y - cy) < R + 10) return t;
    if (Math.abs(x - t.x) < 14 && y > t.y - t.trunkH && y < t.y + 6) return t;
  }
  return null;
}

/* ============ КИСТЬ (высота и вода) ============ */
function applyBrush(x, y) {
  const rad = state.brush * CELL;
  const c0 = clamp(Math.floor((x - rad) / CELL), 0, COLS - 1);
  const c1 = clamp(Math.floor((x + rad) / CELL), 0, COLS - 1);
  const r0 = clamp(Math.floor((y - rad) / CELL), 0, ROWS - 1);
  const r1 = clamp(Math.floor((y + rad) / CELL), 0, ROWS - 1);

  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const cx = c * CELL + CELL / 2;
      const cy = r * CELL + CELL / 2;
      const d = Math.hypot(cx - x, cy - y);
      if (d > rad) continue;
      const f = 1 - d / rad;
      const i = r * COLS + c;

      if (state.mode === 'raise') state.heights[i] = clamp(state.heights[i] + 0.05 * f, 0, 1);
      else if (state.mode === 'lower') state.heights[i] = clamp(state.heights[i] - 0.05 * f, 0, 1);
      else if (state.mode === 'water_add') state.water[i] = clamp(state.water[i] + 0.30 * f, 0, 1);
      else if (state.mode === 'water_remove') state.water[i] = clamp(state.water[i] - 0.35 * f, 0, 1);
    }
  }
}

/* ============ ТЕКСТУРЫ ============ */
function buildBase() {
  const c = document.createElement('canvas');
  c.width = WORLD_W; c.height = WORLD_H;
  const g = c.getContext('2d');

  if (tex.soil) {
    g.fillStyle = g.createPattern(tex.soil, 'repeat');
    g.fillRect(0, 0, WORLD_W, WORLD_H);
  } else {
    g.fillStyle = '#7a5a3d';
    g.fillRect(0, 0, WORLD_W, WORLD_H);
  }

  if (tex.soilRelief) {
    g.globalAlpha = 0.4;
    g.globalCompositeOperation = 'multiply';
    g.drawImage(tex.soilRelief, 0, 0, WORLD_W, WORLD_H);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }
  tex.base = c;
}

function buildTrunk() {
  const c = document.createElement('canvas');
  c.width = 22; c.height = 64;
  const g = c.getContext('2d');

  g.fillStyle = tex.bark ? g.createPattern(tex.bark, 'repeat') : '#6d4a2f';
  roundRect(g, 1, 0, 20, 64, 6);
  g.fill();

  if (tex.barkRelief) {
    g.save();
    roundRect(g, 1, 0, 20, 64, 6);
    g.clip();
    g.globalAlpha = 0.5;
    g.globalCompositeOperation = 'multiply';
    g.drawImage(tex.barkRelief, 0, 0, 22, 64);
    g.restore();
  }

  g.globalCompositeOperation = 'source-atop';
  const grad = g.createLinearGradient(0, 0, 22, 0);
  grad.addColorStop(0, 'rgba(0,0,0,0.35)');
  grad.addColorStop(0.5, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.35)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 22, 64);
  g.globalCompositeOperation = 'source-over';

  tex.trunk = c;
}

function fallbackLeaf() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 80;
  const g = c.getContext('2d');
  g.fillStyle = '#4c8f36';
  g.beginPath();
  g.moveTo(32, 2);
  g.bezierCurveTo(58, 26, 60, 52, 32, 74);
  g.bezierCurveTo(4, 52, 6, 26, 32, 2);
  g.fill();
  g.strokeStyle = '#2f6b22';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(32, 8);
  g.lineTo(32, 72);
  g.stroke();
  return c;
}

/* Самое интересное: сама режет лист на отдельные листики по маске */
function cutLeaves() {
  const color = tex.leafColor;
  const mask = tex.leafMask;
  if (!mask) { tex.leafSprites = [fallbackLeaf()]; return; }

  try {
    const scale = Math.min(1, 600 / mask.width);
    const mw = Math.max(1, Math.round(mask.width * scale));
    const mh = Math.max(1, Math.round(mask.height * scale));

    const tmp = document.createElement('canvas');
    tmp.width = mw; tmp.height = mh;
    const g = tmp.getContext('2d', { willReadFrequently: true });
    g.drawImage(mask, 0, 0, mw, mh);
    const data = g.getImageData(0, 0, mw, mh).data;

    const seen = new Uint8Array(mw * mh);
    const comps = [];

    for (let i = 0; i < mw * mh; i++) {
      if (seen[i] || data[i * 4] < 120) continue;

      const stack = [i];
      seen[i] = 1;
      let count = 0, minx = mw, maxx = 0, miny = mh, maxy = 0;

      const tryPush = q => {
        if (q >= 0 && q < mw * mh && !seen[q] && data[q * 4] >= 120) {
          seen[q] = 1;
          stack.push(q);
        }
      };

      while (stack.length) {
        const p = stack.pop();
        const px = p % mw, py = (p / mw) | 0;
        count++;
        if (px < minx) minx = px;
        if (px > maxx) maxx = px;
        if (py < miny) miny = py;
        if (py > maxy) maxy = py;
        if (px > 0) tryPush(p - 1);
        if (px < mw - 1) tryPush(p + 1);
        if (py > 0) tryPush(p - mw);
        if (py < mh - 1) tryPush(p + mw);
      }

      if (count > mw * mh * 0.002) comps.push({ minx, miny, maxx, maxy });
    }

    comps.sort((a, b) => a.minx - b.minx);

    const sprites = [];
    for (const cp of comps.slice(0, 8)) {
      const sx = cp.minx / scale, sy = cp.miny / scale;
      const sw = Math.max(1, (cp.maxx - cp.minx + 1) / scale);
      const sh = Math.max(1, (cp.maxy - cp.miny + 1) / scale);

      const sc = document.createElement('canvas');
      sc.width = Math.round(sw);
      sc.height = Math.round(sh);
      const sg = sc.getContext('2d');

      if (color) sg.drawImage(color, sx, sy, sw, sh, 0, 0, sc.width, sc.height);
      else { sg.fillStyle = '#4c8f36'; sg.fillRect(0, 0, sc.width, sc.height); }

      sg.globalCompositeOperation = 'destination-in';
      sg.drawImage(mask, sx, sy, sw, sh, 0, 0, sc.width, sc.height);
      sg.globalCompositeOperation = 'source-over';

      sprites.push(sc);
    }

    tex.leafSprites = sprites.length ? sprites : [fallbackLeaf()];
  } catch (e) {
    tex.leafSprites = [fallbackLeaf()];
  }
}

const FILES = [
  ['leafColor', './assets/textures/leaves/leaf_sheet_color.png'],
  ['leafMask', './assets/textures/leaves/leaf_sheet_mask.png'],
  ['soil', './assets/textures/ground/ground_01_color.jpg'],
  ['soilRelief', './assets/textures/ground/ground_01_height.png'],
  ['bark', './assets/textures/bark/bark_01_color.jpg'],
  ['barkRelief', './assets/textures/bark/bark_01_height.png']
];

Promise.all(FILES.map(([key, url]) => new Promise(res => {
  const img = new Image();
  img.onload = () => { tex[key] = img; res(); };
  img.onerror = () => res();   // нет файла — не страшно, работаем без него
  img.src = url;
}))).then(() => {
  buildBase();
  buildTrunk();
  cutLeaves();
});

/* ============ РИСОВАНИЕ ============ */
function drawSprite(spr, x, y, s, rot) {
  if (!spr) return;
  const h = s * spr.height / spr.width;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.drawImage(spr, -s / 2, -h / 2, s, h);
  ctx.restore();
}

function render(t) {
  ctx.setTransform(viewScale * dpr, 0, 0, viewScale * dpr, 0, 0);
  ctx.clearRect(0, 0, WORLD_W, WORLD_H);

  // земля
  ctx.drawImage(tex.base, 0, 0);

  // свет и тень от высоты
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const h = state.heights[r * COLS + c] - 0.5;
      if (h > 0.02) {
        ctx.fillStyle = 'rgba(255,246,214,' + (h * 0.5).toFixed(3) + ')';
        ctx.fillRect(c * CELL, r * CELL, CELL, CELL);
      } else if (h < -0.02) {
        ctx.fillStyle = 'rgba(15,10,6,' + (-h * 0.55).toFixed(3) + ')';
        ctx.fillRect(c * CELL, r * CELL, CELL, CELL);
      }
    }
  }

  // вода
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const w = state.water[r * COLS + c];
      if (w <= 0.02) continue;
      ctx.fillStyle = 'rgba(38,110,180,' + (w * 0.85).toFixed(3) + ')';
      ctx.fillRect(c * CELL, r * CELL, CELL, CELL);
      const sh = 0.5 + 0.5 * Math.sin(t / 600 + (c + r) * 0.8);
      ctx.fillStyle = 'rgba(160,220,255,' + (w * 0.12 * sh).toFixed(3) + ')';
      ctx.fillRect(c * CELL, r * CELL, CELL, CELL);
    }
  }

  // трава (тремя пучками, чтобы быстро)
  const grassCols = ['#396f2a', '#468a33', '#57a341'];
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  for (let gI = 0; gI < 3; gI++) {
    ctx.strokeStyle = grassCols[gI];
    ctx.beginPath();
    for (const b of state.blades) {
      if (b.col !== gI) continue;
      if (state.water[cellIndex(b.x, b.y)] > 0.4) continue;  // под водой травы нет
      const sway = Math.sin(t / 700 + b.ph) * 1.6;
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x + sway, b.y - b.len);
    }
    ctx.stroke();
  }

  // деревья (снизу вверх, чтобы ближние были поверх)
  const sorted = state.trees.slice().sort((a, b) => a.y - b.y);
  const R = 30 * state.leafSize;

  for (const tr of sorted) {
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.ellipse(tr.x, tr.y + 3, R * 0.8, R * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.drawImage(tex.trunk, tr.x - 10, tr.y - tr.trunkH, 20, tr.trunkH);

    const cy = tr.y - tr.trunkH - 4;
    const n = state.leafCount;
    for (let i = 0; i < n; i++) {
      const L = tr.leaves[i];
      const d = Math.sqrt((i + 0.5) / n) * R;
      const px = tr.x + Math.cos(L.a) * d;
      const py = cy + Math.sin(L.a) * d * 0.85;
      const s = 30 * state.leafSize * L.s;
      const spr = tex.leafSprites[L.idx % tex.leafSprites.length];
      drawSprite(spr, px, py, s, L.r + Math.sin(t / 900 + L.ph) * 0.06);
    }
  }

  // кружок кисти
  if (pointer.inside && state.mode !== 'move') {
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.arc(pointer.x, pointer.y, state.brush * CELL, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // подсветка дерева, которое тащим
  if (pointer.drag) {
    const tr = pointer.drag;
    ctx.strokeStyle = 'rgba(255,255,120,0.9)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(tr.x, tr.y - tr.trunkH - 4, R + 8, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function frame(t) {
  render(t);
  requestAnimationFrame(frame);
}

/* ============ РАЗМЕР ЭКРАНА ============ */
function resize() {
  const cw = stage.clientWidth, ch = stage.clientHeight;
  viewScale = Math.max(0.1, Math.min(cw / WORLD_W, ch / WORLD_H));
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.style.width = WORLD_W * viewScale + 'px';
  canvas.style.height = WORLD_H * viewScale + 'px';
  canvas.width = Math.round(WORLD_W * viewScale * dpr);
  canvas.height = Math.round(WORLD_H * viewScale * dpr);
}
window.addEventListener('resize', resize);

/* ============ ПАЛЕЦ / МЫШКА ============ */
function toWorld(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: (e.clientX - rect.left) / viewScale, y: (e.clientY - rect.top) / viewScale };
}

canvas.addEventListener('pointerdown', e => {
  e.preventDefault();
  canvas.setPointerCapture(e.pointerId);
  const p = toWorld(e);
  pointer.x = p.x; pointer.y = p.y;
  pointer.down = true; pointer.inside = true;
  if (state.mode === 'move') pointer.drag = pickTree(p.x, p.y);
  else applyBrush(p.x, p.y);
});

canvas.addEventListener('pointermove', e => {
  const p = toWorld(e);
  pointer.x = p.x; pointer.y = p.y; pointer.inside = true;
  if (!pointer.down) return;
  if (pointer.drag) {
    pointer.drag.x = clamp(p.x, 10, WORLD_W - 10);
    pointer.drag.y = clamp(p.y, 30, WORLD_H - 6);
  } else if (state.mode !== 'move') {
    applyBrush(p.x, p.y);
  }
});

['pointerup', 'pointercancel'].forEach(ev =>
  canvas.addEventListener(ev, () => { pointer.down = false; pointer.drag = null; })
);
canvas.addEventListener('pointerleave', () => { pointer.inside = false; });

/* ============ КНОПКИ И ПОЛЗУНКИ ============ */
const HINTS = {
  raise: 'Зажми и води по земле — холмы растут.',
  lower: 'Зажми и води — земля опускается.',
  water_add: 'Зажми и води — появляется вода.',
  water_remove: 'Зажми и води — вода уходит.',
  move: 'Зажми дерево и тащи его куда хочешь.'
};

document.querySelectorAll('#modes button').forEach(btn => {
  btn.addEventListener('click', () => {
    state.mode = btn.dataset.mode;
    document.querySelectorAll('#modes button').forEach(b => b.classList.toggle('active', b === btn));
    hint.textContent = HINTS[state.mode];
  });
});

function bindSlider(id, outId, apply) {
  const el = document.getElementById(id);
  const out = document.getElementById(outId);
  const f = () => { out.textContent = el.value; apply(parseFloat(el.value)); };
  el.addEventListener('input', f);
  f();
}

document.getElementById('regen').addEventListener('click', () => {
  genTerrain();
  regenGrass();
  for (const tr of state.trees) {
    if (state.water[cellIndex(tr.x, tr.y)] > 0.5) {
      const p = randomLandPos();
      tr.x = p.x; tr.y = p.y;
    }
  }
});

/* ============ СТАРТ ============ */
resize();
genTerrain();
buildBase();
buildTrunk();
tex.leafSprites = [fallbackLeaf()];

bindSlider('trees', 'treesOut', v => { state.treeCount = v; setTreeCount(v); });
bindSlider('leaves', 'leavesOut', v => { state.leafCount = v; });
bindSlider('leafSize', 'leafSizeOut', v => { state.leafSize = v; });
bindSlider('grass', 'grassOut', v => { state.grass = v; regenGrass(); });
bindSlider('brush', 'brushOut', v => { state.brush = v; });

requestAnimationFrame(frame);
