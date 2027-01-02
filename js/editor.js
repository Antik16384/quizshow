import { h } from './util.js';
import { defaultConfig, normalizeConfig, TEAM_COLORS } from './game.js';
import { FORMATS, SIZE_OPTION, DIRECTIONS, MAX_HINTS, normalizeFx, imageReveal, hintList, hintMult } from './reveal.js';
import { toCsv, parseCsv, addToBoard } from './csv.js';

// Bilder verkleinern, damit sie schnell bei allen ankommen
async function readImage(file, max, type) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = h('canvas', { width: Math.round(bmp.width * scale), height: Math.round(bmp.height * scale) });
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL(type, 0.82);
}

let view = 'board';
try { view = localStorage.getItem('gs-editor-view') || 'board'; } catch {}

export function renderEditor(root, cfg, { changed, redraw, replace }) {
  const set = (obj, key, val) => { obj[key] = val; changed(); };
  const text = (obj, key, props = {}) => h('input', { ...props, value: obj[key], oninput: (e) => set(obj, key, e.target.value) });
  const area = (obj, key, placeholder) => h('textarea', { rows: 2, placeholder, value: obj[key], oninput: (e) => set(obj, key, e.target.value) });
  const num = (obj, key, min, max) => h('input', { type: 'number', min, max, value: obj[key], class: 'amount',
    onchange: (e) => { const v = Math.min(max, Math.max(min, Number(e.target.value) || 0)); e.target.value = v; set(obj, key, v); } });
  const check = (obj, key, label) => h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: obj[key], onchange: (e) => set(obj, key, e.target.checked) }), label);
  const select = (obj, key, options) => h('select', { onchange: (e) => set(obj, key, e.target.value) },
    options.map(([v, l]) => h('option', { value: v, selected: obj[key] === v }, l)));
  const field = (label, ...els) => h('div', { class: 'field' }, h('span', { class: 'muted' }, label), ...els);
  const section = (title, ...els) => h('section', { class: 'panel' }, h('h3', {}, title), ...els);

  const imageInput = (obj, key, label, max = 1280, type = 'image/webp', after = redraw) => h('div', { class: 'row' },
    h('label', { class: 'muted' }, `${label}: `, h('input', { type: 'file', accept: 'image/*', onchange: async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const data = await readImage(file, max, type);
        if (data.length >= 1500000) return alert('Das Bild ist zu groß.');
        set(obj, key, data); after();
      } catch { alert('Das Bild konnte nicht gelesen werden.'); }
    } })),
    obj[key] && h('img', { class: 'thumb', src: obj[key] }),
    obj[key] && h('button', { onclick: () => { set(obj, key, ''); after(); } }, '✕'));

  const move = (list, i, d) => { const [x] = list.splice(i, 1); list.splice(i + d, 0, x); changed(); redraw(); };

  const rules = [['Wer dran ist (Modus „Vorrecht“)', 'ownRight', 'ownWrong'], ['Wer klaut (Modus „Vorrecht“)', 'stealRight', 'stealWrong'], ['Offener Buzzer, Aufdecken, Hinweise', 'openRight', 'openWrong']];
  const colors = [['Hintergrund', 'bgFrom', 'bgTo'], ['Kategorie-Panels', 'catFrom', 'catTo'], ['Punkte-Buttons & Frage', 'tileFrom', 'tileTo']];

  const file = h('input', { type: 'file', accept: '.json', hidden: true, onchange: async (e) => {
    try {
      const raw = JSON.parse(await e.target.files[0].text());
      if (!Array.isArray(raw.categories)) throw new Error();
      // Nur echte Bild-Daten übernehmen
      const ok = (v) => (typeof v === 'string' && v.startsWith('data:image/') ? v : '');
      const next = normalizeConfig(raw);
      next.logo = ok(next.logo);
      next.categories.forEach((c) => c.questions.forEach((q) => { q.img = ok(q.img); q.aimg = ok(q.aimg); }));
      replace(next);
    } catch { alert('Das ist keine gültige Show-Datei.'); }
  } });

  // ---------- Fragenformat ----------
  function formatFields(q) {
    const box = h('div', { class: 'field fx' });
    let playing = 0;
    const draw = () => {
      clearInterval(playing);
      const fx = q.fx;
      const kind = !fx ? '' : fx.type === 'hints' ? 'hints' : 'reveal';
      const setKind = (next) => {
        q.fx = next === 'hints' ? normalizeFx({ type: 'hints' }) : next === 'reveal' ? normalizeFx({ type: 'tiles' }) : null;
        changed(); draw();
      };
      box.replaceChildren(
        h('span', { class: 'muted' }, 'Fragenformat'),
        h('select', { class: 'fxkind', onchange: (e) => setKind(e.target.value) },
          [['', 'Normal'], ['reveal', 'Aufdecken (Bild)'], ['hints', 'Hinweise']].map(([v, l]) => h('option', { value: v, selected: kind === v }, l))),
        ...(kind === 'reveal' ? revealFields() : kind === 'hints' ? hintFields() : []));
    };
    const update = (key, value) => { q.fx = normalizeFx({ ...q.fx, [key]: value }); changed(); };
    const numberIn = (key, min, max, step, after) => h('input', { type: 'number', class: 'amount', min, max, step, value: q.fx[key],
      onchange: (e) => { update(key, e.target.value); e.target.value = q.fx[key]; after?.(); } });

    function revealFields() {
      const fx = q.fx;
      const opt = SIZE_OPTION[fx.type];
      const stagebox = h('div', { class: 'fxpreview' });
      const preview = () => {
        clearInterval(playing);
        if (!q.img) return stagebox.replaceChildren('Dafür braucht die Frage ein Bild.');
        const effect = imageReveal(q.img, q.fx, 'vorschau');
        stagebox.replaceChildren(effect.el);
        const begin = Date.now(), total = q.fx.sec * 1000;
        effect.draw(0);
        playing = setInterval(() => {
          const p = Math.min(1, (Date.now() - begin) / total);
          effect.draw(p);
          if (p >= 1 || !stagebox.isConnected) clearInterval(playing);
        }, 50);
      };
      return [
        h('select', { class: 'fxtype', onchange: (e) => { q.fx = normalizeFx({ sec: fx.sec, dir: fx.dir, type: e.target.value }); changed(); draw(); } },
          FORMATS.map(([v, l]) => h('option', { value: v, selected: fx.type === v }, l))),
        h('div', { class: 'row' },
          'Dauer', numberIn('sec', 2, 300, 1), 's',
          opt && h('span', { class: 'gap' }, opt[0]),
          opt && numberIn('size', opt[1], opt[2], 1),
          fx.type === 'wipe' && h('select', { onchange: (e) => update('dir', e.target.value) }, DIRECTIONS.map(([v, l]) => h('option', { value: v, selected: fx.dir === v }, l)))),
        h('div', { class: 'row' }, h('button', { onclick: preview }, '▶ Vorschau')),
        stagebox,
      ];
    }

    function hintFields() {
      const values = h('div', { class: 'muted' });
      const showValues = () => {
        const n = hintList(q.fx).length;
        values.textContent = n
          ? `Punkte je Hinweis: ${Array.from({ length: n }, (_, i) => Math.round(q.points * hintMult(q.fx, i, n))).join(' → ')}`
          : 'Trag mindestens zwei Hinweise ein. Leere Felder werden übersprungen.';
      };
      showValues();
      return [
        ...Array.from({ length: MAX_HINTS }, (_, i) => h('input', { placeholder: `Hinweis ${i + 1}`, maxLength: 200, value: q.fx.hints[i],
          oninput: (e) => { q.fx.hints[i] = e.target.value; changed(); showValues(); } })),
        h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: q.fx.auto, onchange: (e) => update('auto', e.target.checked) }), 'Automatisch aufdecken, alle', numberIn('sec', 2, 300, 1), 's'),
        h('div', { class: 'row' }, 'Multiplikator am Anfang', numberIn('start', 0, 10, 0.1, showValues), h('span', { class: 'gap' }, 'am Ende'), numberIn('end', 0, 10, 0.1, showValues)),
        values,
      ];
    }
    draw();
    return box;
  }

  // ---------- Board-Ansicht ----------
  function editCell(ci, qi) {
    const dialog = h('dialog', { class: 'qdialog', onclose: () => redraw() });
    const fill = () => {
      const cat = cfg.categories[ci];
      const q = cat.questions[qi];
      // Nächstes/voriges Feld, über Kategorien hinweg
      const all = cfg.categories.flatMap((c, a) => c.questions.map((_, b) => [a, b]));
      const pos = all.findIndex(([a, b]) => a === ci && b === qi);
      const go = (d) => { [ci, qi] = all[pos + d]; fill(); };
      dialog.replaceChildren(h('div', { class: 'qform' },
        h('h3', {}, cat.name || `Kategorie ${ci + 1}`),
        field('Punkte', h('input', { type: 'number', min: 0, class: 'amount', value: q.points, oninput: (e) => set(q, 'points', Math.max(0, Number(e.target.value) || 0)) })),
        field('Frage', area(q, 'q', 'Frage'), imageInput(q, 'img', 'Bild zur Frage', 1280, 'image/webp', fill)),
        field('Lösung', area(q, 'a', 'Lösung'), imageInput(q, 'aimg', 'Bild zur Lösung', 1280, 'image/webp', fill)),
        formatFields(q),
        h('div', { class: 'row' },
          h('button', { disabled: pos <= 0, onclick: () => go(-1) }, '‹ Zurück'),
          h('button', { disabled: pos >= all.length - 1, onclick: () => go(1) }, 'Weiter ›'),
          h('button', { class: 'bad', onclick: () => { if (confirm('Dieses Feld löschen?')) { cat.questions.splice(qi, 1); changed(); dialog.close(); } } }, 'Löschen'),
          h('span', { class: 'spacer' }),
          h('button', { class: 'primary', onclick: () => dialog.close() }, 'Fertig'))));
    };
    fill();
    root.append(dialog);
    dialog.showModal();
  }

  const addQuestion = (cat) => { cat.questions.push({ points: (cat.questions.at(-1)?.points || 0) + 100, q: '', a: '', img: '', aimg: '' }); changed(); };

  const boardView = () => h('section', { class: 'panel' },
    h('div', { class: 'muted' }, 'Feld anklicken zum Bearbeiten. Gestrichelte Felder sind noch unvollständig.'),
    h('div', { class: 'eboard', style: `grid-template-columns: repeat(${cfg.categories.length || 1}, minmax(130px, 1fr))` },
      cfg.categories.map((cat, ci) => h('div', { class: 'ecol' },
        text(cat, 'name', { class: 'ecat', maxLength: 40, placeholder: 'Name' }),
        cat.questions.map((q, qi) => h('button', {
          class: `ecell${(q.q || q.img) && (q.a || q.aimg) ? '' : ' incomplete'}`,
          onclick: () => editCell(ci, qi),
        }, h('b', {}, `${q.points}${q.img || q.aimg ? ' 🖼' : ''}`), h('span', {}, q.q || 'noch leer'))),
        cat.questions.length < 8 && h('button', { onclick: () => { addQuestion(cat); redraw(); editCell(ci, cat.questions.length - 1); } }, '+ Frage'),
        h('div', { class: 'etools' },
          h('button', { title: 'Nach links', disabled: ci === 0, onclick: () => move(cfg.categories, ci, -1) }, '←'),
          h('button', { title: 'Nach rechts', disabled: ci === cfg.categories.length - 1, onclick: () => move(cfg.categories, ci, 1) }, '→'),
          h('button', { title: 'Kategorie löschen', onclick: () => { if (confirm(`„${cat.name}“ löschen?`)) { cfg.categories.splice(ci, 1); changed(); redraw(); } } }, '🗑'))))));

  const setView = (v) => { view = v; try { localStorage.setItem('gs-editor-view', v); } catch {} redraw(); };
  const viewSwitch = h('div', { class: 'row tabs' }, h('b', {}, 'Fragen bearbeiten als:'),
    [['board', 'Board'], ['list', 'Liste']].map(([v, l]) => h('button', { class: view === v ? 'on' : '', onclick: () => setView(v) }, l)));

  // ---------- CSV ----------
  const download = (name, content, type) => {
    const a = h('a', { href: URL.createObjectURL(new Blob([content], { type })), download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const csvFile = h('input', { type: 'file', accept: '.csv,text/csv', hidden: true, onchange: async (e) => {
    const bytes = await e.target.files[0].arrayBuffer();
    let content;
    // Excel speichert oft nicht als UTF-8
    try { content = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { content = new TextDecoder('windows-1252').decode(bytes); }
    const items = parseCsv(content);
    if (!items.length) return alert('Keine Fragen gefunden. Nimm eine exportierte CSV als Vorlage.');
    cfg.pool = [...(cfg.pool || []), ...items].slice(0, 500);
    changed(); redraw();
  } });

  const take = (items) => {
    const left = addToBoard(cfg, items);
    cfg.pool = cfg.pool.filter((x) => !items.includes(x) || left.includes(x));
    changed(); redraw();
    if (left.length) alert(`${left.length} Frage(n) passen nicht mehr aufs Board (höchstens 8 Kategorien mit je 8 Fragen).`);
  };

  const pool = cfg.pool || [];
  const csvPanel = section('Fragen importieren / exportieren (CSV)',
    h('div', { class: 'muted' }, 'Importierte Fragen landen erst hier, das Board ändert sich noch nicht. Bilder sind in CSV nicht enthalten.'),
    h('div', { class: 'row' },
      h('button', { onclick: () => csvFile.click() }, '⬆ CSV importieren'), csvFile,
      h('button', { onclick: () => download('fragen.csv', toCsv(cfg), 'text/csv;charset=utf-8') }, '⬇ Board als CSV exportieren')),
    pool.length > 0 && h('div', { class: 'row' },
      h('b', {}, `${pool.length} im Import`),
      h('button', { class: 'primary', onclick: () => take([...cfg.pool]) }, 'Alle aufs Board'),
      h('button', { onclick: () => {
        if (!confirm('Das jetzige Board durch die importierten Fragen ersetzen?')) return;
        cfg.categories = [];
        take([...cfg.pool]);
      } }, 'Board ersetzen'),
      h('button', { onclick: () => { cfg.pool = []; changed(); redraw(); } }, 'Import leeren')),
    pool.length > 0 && h('div', { class: 'pool' }, pool.map((item) => h('div', { class: 'row poolrow' },
      h('span', { class: 'pooltext' }, h('b', {}, `${item.category} · ${item.points}`), ` ${item.q || '(ohne Text)'}`),
      h('button', { onclick: () => take([item]) }, 'Aufs Board'),
      h('button', { onclick: () => { cfg.pool.splice(cfg.pool.indexOf(item), 1); changed(); redraw(); } }, '✕')))));

  root.append(
    section('Speichern',
      h('div', { class: 'muted' }, 'Alles wird automatisch in diesem Browser gespeichert. Für ein Backup oder einen anderen PC: exportieren.'),
      h('div', { class: 'row' },
        h('button', { onclick: () => {
          const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(cfg, null, 1)], { type: 'application/json' })), download: 'gameshow.json' });
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        } }, '⬇ Exportieren'),
        h('button', { onclick: () => file.click() }, '⬆ Importieren'), file,
        h('button', { onclick: () => { if (confirm('Wirklich alles auf die Beispiel-Show zurücksetzen?')) replace(defaultConfig()); } }, 'Zurücksetzen'))),

    section('Show',
      h('div', { class: 'grid2' },
        field('Titel', text(cfg, 'title', { maxLength: 40 })),
        field('Name unter der Moderator-Cam', text(cfg, 'hostName', { maxLength: 20 })),
        field('Cam-Slots für Gäste', num(cfg, 'slots', 1, 8)),
        field('Position der Cams', select(cfg, 'camPos', [['bottom', 'unten'], ['top', 'oben'], ['left', 'links'], ['right', 'rechts']])),
        field('Timer (Sekunden)', num(cfg, 'timerSec', 3, 600))),
      imageInput(cfg, 'logo', 'Logo (ersetzt den Titel)', 800, 'image/png'),
      check(cfg, 'relay', 'IP-Adressen bei den Cams verbergen (Relay)')),

    section('Spielregeln',
      h('div', { class: 'grid2' },
        field('Modus', select(cfg, 'mode', [['priority', 'Vorrecht: wer dran ist, antwortet zuerst'], ['open', 'Offener Buzzer: reihum wählen, alle buzzern']]))),
      check(cfg, 'autoReveal', 'Aufdeck-Formate starten automatisch (pausieren beim Buzzern)'),
      check(cfg, 'autoBuzz', 'Offener Buzzer: beim Öffnen der Frage direkt freigeben'),
      check(cfg.rules, 'lockout', 'Nach falscher Antwort für diese Frage gesperrt'),
      check(cfg, 'selfPick', 'Wer dran ist, darf die Frage selbst anklicken'),
      h('div', { class: 'muted' }, 'Prozent vom Fragenwert. „Falsch“ wird abgezogen, 0 = keine Minuspunkte.'),
      rules.map(([label, right, wrong]) => h('div', { class: 'row' }, h('span', { style: 'width:260px' }, label),
        h('span', { class: 'row' }, 'richtig +', num(cfg.rules, right, 0, 500), '%'),
        h('span', { class: 'row gap' }, 'falsch −', num(cfg.rules, wrong, 0, 500), '%')))),

    section('Teams',
      h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: cfg.teams, onchange: (e) => { set(cfg, 'teams', e.target.checked); redraw(); } }), 'Mit Teams spielen (gemeinsamer Punktestand)'),
      cfg.teams && cfg.teamList.map((t, i) => h('div', { class: 'row' },
        text(t, 'name', { maxLength: 20 }),
        h('input', { type: 'color', value: t.color, oninput: (e) => set(t, 'color', e.target.value) }),
        cfg.teamList.length > 2 && i === cfg.teamList.length - 1 && h('button', { onclick: () => { cfg.teamList.pop(); changed(); redraw(); } }, '✕'))),
      cfg.teams && cfg.teamList.length < 4 && h('button', { onclick: () => { cfg.teamList.push({ name: `Team ${cfg.teamList.length + 1}`, color: TEAM_COLORS[cfg.teamList.length] }); changed(); redraw(); } }, '+ Team'),
      cfg.teams && h('div', { class: 'muted' }, 'Wer in welchem Team ist, stellst du live in der Mitspielerliste ein.')),

    section('Farben',
      h('div', { class: 'preview' },
        ['Kategorie', 'Kategorie', 'Kategorie'].map((n) => h('div', { class: 'cat' }, n)),
        [100, 100, 100, 200, 200, 200].map((n) => h('button', { class: 'pts' }, n))),
      colors.map(([label, from, to]) => h('div', { class: 'row' }, h('span', { style: 'width:220px' }, label),
        'Anfang', h('input', { type: 'color', value: cfg.theme[from], oninput: (e) => set(cfg.theme, from, e.target.value) }),
        'Ende', h('input', { type: 'color', value: cfg.theme[to], oninput: (e) => set(cfg.theme, to, e.target.value) }))),
      h('div', { class: 'row' }, h('span', { style: 'width:220px' }, 'Buzzer'),
        'Anfang', h('input', { type: 'color', value: cfg.theme.buzz, oninput: (e) => set(cfg.theme, 'buzz', e.target.value) }),
        'Ende', h('input', { type: 'color', value: cfg.theme.buzzTo, oninput: (e) => set(cfg.theme, 'buzzTo', e.target.value) })),
      h('button', { onclick: () => { cfg.theme = defaultConfig().theme; changed(); redraw(); } }, 'Standardfarben')),

    csvPanel,
    viewSwitch,
    ...(view === 'board' ? [boardView()] : cfg.categories.map((cat, ci) => section(`Kategorie ${ci + 1}`,
      h('div', { class: 'row' },
        text(cat, 'name', { maxLength: 40, placeholder: 'Name' }),
        h('button', { disabled: ci === 0, onclick: () => move(cfg.categories, ci, -1) }, '↑'),
        h('button', { disabled: ci === cfg.categories.length - 1, onclick: () => move(cfg.categories, ci, 1) }, '↓'),
        h('button', { onclick: () => { if (confirm(`„${cat.name}“ löschen?`)) { cfg.categories.splice(ci, 1); changed(); redraw(); } } }, 'Kategorie löschen')),
      cat.questions.map((q, qi) => h('div', { class: 'qrow' },
        field('Punkte', num(q, 'points', 0, 100000),
          h('button', { onclick: () => { cat.questions.splice(qi, 1); changed(); redraw(); } }, 'löschen')),
        field('Frage', area(q, 'q', 'Frage'), imageInput(q, 'img', 'Bild zur Frage'), formatFields(q)),
        field('Lösung', area(q, 'a', 'Lösung'), imageInput(q, 'aimg', 'Bild zur Lösung')))),
      cat.questions.length < 8 && h('button', { onclick: () => {
        cat.questions.push({ points: (cat.questions.at(-1)?.points || 0) + 100, q: '', a: '', img: '', aimg: '' }); changed(); redraw();
      } }, '+ Frage')))),

    cfg.categories.length < 8 && h('button', { class: 'primary', onclick: () => {
      cfg.categories.push({ name: 'Neue Kategorie', questions: [100, 200, 300, 500].map((points) => ({ points, q: '', a: '', img: '', aimg: '' })) });
      changed(); redraw();
    } }, '+ Kategorie') || '');
}
