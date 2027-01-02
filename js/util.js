// Kleiner DOM-Helfer. Texte laufen immer über textContent (kein HTML-Einschleusen).
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid);
  return el;
}

export const CAM_ID = /^[A-Za-z0-9_]{4,64}$/;

export function camUrl(id, kind, relay) {
  const base = kind === 'push'
    ? `https://vdo.ninja/?push=${id}&webcam&audiodevice=0`
    : `https://vdo.ninja/?view=${id}&cleanoutput&noaudio&cover`;
  return base + (relay ? '&relay' : '');
}

export const COLOR = /^#[0-9a-f]{6}$/i;
// [Schlüssel, Beschriftung, Min, Max, Standard, Einheit]
export const SHAPES = [
  ['radiusCam', 'Cam-Rahmen: Ecken', 0, 60, 16, 'px'],
  ['borderCam', 'Cam-Rahmen: Dicke', 0, 12, 4, 'px'],
  ['radiusCat', 'Kategorien: Ecken', 0, 44, 16, 'px'],
  ['radiusTile', 'Punkte-Buttons: Ecken', 0, 60, 14, 'px'],
  ['radiusCard', 'Fragenfenster: Ecken', 0, 60, 22, 'px'],
  ['radiusBuzz', 'Buzzer: Rundung', 0, 50, 50, '%'],
  ['radiusPill', 'Namensschilder: Ecken', 0, 30, 22, 'px'],
];
export const DEFAULT_THEME = {
  bgFrom: '#5c0a2c', bgTo: '#0a1650',
  catFrom: '#7b2d8e', catTo: '#451656',
  tileFrom: '#2b3a78', tileTo: '#171f4a',
  buzz: '#f0386b', buzzTo: '#8a1c7c',
  ...Object.fromEntries(SHAPES.map(([key, , , , value]) => [key, value])),
};
const OLD_DEFAULT = { bgFrom: '#0a1440', bgTo: '#3a0a1c', catFrom: '#c2103c', catTo: '#7c0b2c', tileFrom: '#2a5ea8', tileTo: '#163a74' };

// Nur bekannte, gültige Werte übernehmen (auch für importierte Designs)
export function cleanTheme(raw) {
  // Unveränderte alte Standardfarben durch die neuen ersetzen
  if (raw && Object.entries(OLD_DEFAULT).every(([k, v]) => raw[k] === v)) {
    // selbst gewählte Buzzer-Farben behalten
    raw = raw.buzz === '#e0203f' && raw.buzzTo === '#7a0a22' ? {} : { buzz: raw.buzz, buzzTo: raw.buzzTo };
  }
  const out = { ...DEFAULT_THEME };
  for (const key of Object.keys(out)) {
    const v = raw?.[key];
    const shape = SHAPES.find((x) => x[0] === key);
    if (shape) { if (Number.isFinite(v)) out[key] = Math.min(shape[3], Math.max(shape[2], v)); }
    else if (COLOR.test(v)) out[key] = v;
  }
  return out;
}

export function applyTheme(el, theme) {
  for (const [k, v] of Object.entries(cleanTheme(theme))) {
    const shape = SHAPES.find((x) => x[0] === k);
    el.style.setProperty(`--${k}`, shape ? `${v}${shape[5]}` : v);
  }
}
