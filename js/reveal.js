// Aufdeck-Effekte für Bilder und Text. p läuft von 0 (versteckt) bis 1 (alles sichtbar).
export const FORMATS = [
  ['tiles', 'Kacheln erscheinen'],
  ['blur', 'Wird scharf'],
  ['pixel', 'Wird entpixelt'],
  ['wipe', 'Wird aufgedeckt (Richtung)'],
  ['zoom', 'Herauszoomen'],
  ['spot', 'Suchscheinwerfer'],
];
export const MAX_HINTS = 6;

// Welche Zusatz-Einstellung ein Format hat: [Beschriftung, Min, Max, Standard]
export const SIZE_OPTION = {
  tiles: ['Kachelgröße (px)', 10, 300, 60],
  blur: ['Unschärfe am Anfang (px)', 5, 150, 40],
  pixel: ['Blockgröße am Anfang (px)', 8, 250, 80],
  zoom: ['Zoom am Anfang (x)', 2, 30, 8],
  spot: ['Größe des Scheinwerfers (px)', 30, 300, 90],
};

export const DIRECTIONS = [
  ['top', 'von oben'], ['bottom', 'von unten'], ['left', 'von links'], ['right', 'von rechts'],
  ['diagonal', 'schräg'], ['center', 'aus der Mitte'],
];

const clamp = (v, min, max, fallback) => {
  const n = v === '' || v == null ? NaN : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export function normalizeFx(fx) {
  if (fx?.type === 'hints') {
    return {
      type: 'hints',
      sec: clamp(fx.sec, 2, 300, 15),
      auto: fx.auto !== false,
      hints: Array.from({ length: MAX_HINTS }, (_, i) => String(fx.hints?.[i] ?? '')),
      start: clamp(fx.start, 0, 10, 1),
      end: clamp(fx.end, 0, 10, 0.4),
    };
  }
  if (!fx || !FORMATS.some(([v]) => v === fx.type)) return null;
  const opt = SIZE_OPTION[fx.type];
  return {
    type: fx.type,
    sec: clamp(fx.sec, 2, 300, 20),
    size: opt ? clamp(fx.size, opt[1], opt[2], opt[3]) : 0,
    dir: DIRECTIONS.some(([v]) => v === fx.dir) ? fx.dir : 'top',
  };
}

export const hintList = (fx) => (fx?.type === 'hints' ? fx.hints.filter((x) => x.trim()) : []);
// Multiplikator beim i-ten von n Hinweisen, gleichmäßig von start bis end
export const hintMult = (fx, i, n) => (n > 1 ? fx.start + ((fx.end - fx.start) * i) / (n - 1) : fx.start);

// Gleicher Zufall auf allen Bildschirmen
function random(seed) {
  let x = 2166136261;
  for (const ch of seed) x = Math.imul(x ^ ch.charCodeAt(0), 16777619);
  return () => {
    x = (x + 0x6d2b79f5) | 0;
    let t = Math.imul(x ^ (x >>> 15), 1 | x);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Liefert { el, draw(p) } für ein Bild
export function imageReveal(src, fx, seed) {
  const canvas = document.createElement('canvas');
  const el = document.createElement('div');
  el.className = 'fxwrap';
  el.append(canvas);
  const ctx = canvas.getContext('2d');
  const small = document.createElement('canvas');
  const img = new Image();
  let order = [], last = -1, want = 0, focus = [0.5, 0.5];

  img.onload = () => {
    // Kleine Bilder hochrechnen, damit Größenangaben überall ähnlich wirken
    const k = 900 / Math.max(img.width, img.height);
    canvas.width = Math.round(img.width * k);
    canvas.height = Math.round(img.height * k);
    const rnd = random(seed);
    focus = [0.25 + rnd() * 0.5, 0.25 + rnd() * 0.5];
    if (fx.type === 'tiles') {
      const n = Math.ceil(canvas.width / fx.size) * Math.ceil(canvas.height / fx.size);
      order = Array.from({ length: n }, (_, i) => i);
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
    }
    last = -1;
    draw(want);
  };
  img.src = src;

  function draw(p) {
    want = p;
    const w = canvas.width, h = canvas.height;
    if (!img.naturalWidth || p === last) return;
    last = p;
    ctx.clearRect(0, 0, w, h);
    canvas.style.filter = '';
    if (p >= 1) return ctx.drawImage(img, 0, 0, w, h);
    ctx.fillStyle = '#0008';
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    if (fx.type === 'tiles') {
      const cols = Math.ceil(w / fx.size);
      ctx.beginPath();
      for (const i of order.slice(0, Math.floor(p * order.length))) ctx.rect((i % cols) * fx.size, Math.floor(i / cols) * fx.size, fx.size, fx.size);
      ctx.clip();
      ctx.drawImage(img, 0, 0, w, h);
    } else if (fx.type === 'blur') {
      canvas.style.filter = `blur(${(fx.size * (1 - p)).toFixed(1)}px)`;
      ctx.drawImage(img, 0, 0, w, h);
    } else if (fx.type === 'pixel') {
      const block = Math.max(1, fx.size * Math.pow(1 - p, 1.5));
      small.width = Math.max(1, Math.round(w / block));
      small.height = Math.max(1, Math.round(h / block));
      small.getContext('2d').drawImage(img, 0, 0, small.width, small.height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(small, 0, 0, w, h);
    } else if (fx.type === 'wipe') {
      ctx.beginPath();
      if (fx.dir === 'top') ctx.rect(0, 0, w, h * p);
      if (fx.dir === 'bottom') ctx.rect(0, h * (1 - p), w, h * p);
      if (fx.dir === 'left') ctx.rect(0, 0, w * p, h);
      if (fx.dir === 'right') ctx.rect(w * (1 - p), 0, w * p, h);
      if (fx.dir === 'diagonal') { ctx.moveTo(0, 0); ctx.lineTo(2 * p * w, 0); ctx.lineTo(0, 2 * p * h); }
      if (fx.dir === 'center') ctx.arc(w / 2, h / 2, (Math.hypot(w, h) / 2) * p, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(img, 0, 0, w, h);
    } else if (fx.type === 'zoom') {
      const z = Math.pow(fx.size, 1 - p);
      const sw = img.width / z, sh = img.height / z;
      ctx.drawImage(img, (img.width - sw) * focus[0], (img.height - sh) * focus[1], sw, sh, 0, 0, w, h);
    } else if (fx.type === 'spot') {
      // Wandert über das Bild und wird im letzten Fünftel groß
      const t = p * Math.PI * 2;
      const x = w * (0.5 + 0.38 * Math.sin(t * 3)), y = h * (0.5 + 0.38 * Math.sin(t * 2 + 1.3));
      const grow = Math.max(0, (p - 0.8) / 0.2);
      ctx.beginPath();
      ctx.arc(x, y, fx.size + grow * grow * Math.hypot(w, h), 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(img, 0, 0, w, h);
    } else ctx.drawImage(img, 0, 0, w, h);
    ctx.restore();
  }

  return { el, draw };
}
