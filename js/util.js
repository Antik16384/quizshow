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

const COLOR = /^#[0-9a-f]{6}$/i;
export function applyTheme(el, theme) {
  for (const [k, v] of Object.entries(theme || {})) if (COLOR.test(v)) el.style.setProperty(`--${k}`, v);
}
