// Fragen als CSV (Semikolon, damit Excel auf Deutsch es direkt richtig öffnet)
import { normalizeFx, MAX_HINTS } from './reveal.js';

const FORMAT_NAMES = { '': '', hints: 'hinweise', tiles: 'kacheln', blur: 'unschärfe', pixel: 'verpixelt', wipe: 'aufdecken', zoom: 'zoom', spot: 'scheinwerfer' };
const DIR_NAMES = { top: 'oben', bottom: 'unten', left: 'links', right: 'rechts', diagonal: 'schräg', center: 'mitte' };
const HEAD = ['Kategorie', 'Punkte', 'Frage', 'Lösung', 'Format', 'Sekunden', 'Stärke', 'Richtung', 'Start', 'Ende', ...Array.from({ length: MAX_HINTS }, (_, i) => `Hinweis ${i + 1}`)];
const keyOf = (map, value) => Object.keys(map).find((k) => map[k] === value);
const number = (v) => Number(String(v).trim().replace(',', '.'));

export function toCsv(cfg) {
  const cell = (v) => (/[";\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const rows = cfg.categories.flatMap((c) => c.questions.map((q) => {
    const fx = q.fx;
    const hints = fx?.type === 'hints';
    return [c.name, q.points, q.q, q.a, FORMAT_NAMES[fx?.type || ''],
      !fx ? '' : hints && !fx.auto ? 0 : fx.sec, fx?.size || '', fx?.dir ? DIR_NAMES[fx.dir] : '',
      hints ? String(fx.start).replace('.', ',') : '', hints ? String(fx.end).replace('.', ',') : '',
      ...Array.from({ length: MAX_HINTS }, (_, i) => (hints ? fx.hints[i] : ''))].map((v) => cell(String(v)));
  }));
  return '\ufeff' + [HEAD, ...rows].map((r) => r.join(';')).join('\r\n');
}

function split(text, sep) {
  const rows = [];
  let row = [], value = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') value += ch;
      else if (text[i + 1] === '"') { value += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && !value) quoted = true;
    else if (ch === sep) { row.push(value); value = ''; }
    else if (ch === '\n') { row.push(value); rows.push(row); row = []; value = ''; }
    else if (ch !== '\r') value += ch;
  }
  if (value || row.length) { row.push(value); rows.push(row); }
  return rows;
}

// Spalten werden über die Kopfzeile erkannt; Pflicht sind nur "Frage" oder "Kategorie"
export function parseCsv(text) {
  const clean = text.replace(/^\ufeff/, '');
  const first = clean.split('\n')[0];
  const sep = [';', '\t', ','].find((x) => first.includes(x)) || ';';
  const [head = [], ...rows] = split(clean, sep);
  const col = (name) => head.findIndex((x) => x.trim().toLowerCase() === name.toLowerCase());
  if (col('Frage') < 0 && col('Kategorie') < 0) return [];
  return rows.filter((r) => r.some((x) => x.trim())).map((r) => {
    const get = (name) => (r[col(name)] ?? '').trim();
    const type = keyOf(FORMAT_NAMES, get('Format').toLowerCase()) || '';
    const fx = type ? normalizeFx({
      type, sec: get('Sekunden') ? number(get('Sekunden')) || undefined : undefined,
      auto: get('Sekunden') !== '0', size: number(get('Stärke')) || undefined, dir: keyOf(DIR_NAMES, get('Richtung').toLowerCase()),
      start: get('Start') ? number(get('Start')) : undefined, end: get('Ende') ? number(get('Ende')) : undefined,
      hints: Array.from({ length: MAX_HINTS }, (_, i) => get(`Hinweis ${i + 1}`)),
    }) : null;
    return { category: get('Kategorie').slice(0, 40) || 'Import', points: number(get('Punkte')) || 100, q: get('Frage'), a: get('Lösung'), img: '', aimg: '', fx };
  });
}

// Fügt Fragen nach Kategoriename ein; gibt zurück, was nicht mehr gepasst hat
export function addToBoard(cfg, items) {
  return items.filter((item) => {
    let cat = cfg.categories.find((c) => c.name.toLowerCase() === item.category.toLowerCase());
    if (!cat) {
      if (cfg.categories.length >= 8) return true;
      cfg.categories.push((cat = { name: item.category, questions: [] }));
    }
    if (cat.questions.length >= 8) return true;
    const { category, ...q } = item;
    cat.questions.push(q);
    return false;
  });
}
