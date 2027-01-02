import { getNet, DEMO, pidFromSecret } from './net.js';
import * as G from './game.js';
import { h, camUrl, applyTheme } from './util.js';
import { renderEditor } from './editor.js';
import { hintList } from './reveal.js';
import { db } from './store.js';

const app = document.getElementById('app');
let lastShown = 0;
let net, cfg, s, meta, history = [], tab = 'live';
const lastSeen = new Map();
let online = new Set();
const uploaded = new Set();

const save = () => Promise.all([db.set('config', cfg), db.set('session', s), db.set('meta', meta)]);

function toast(text) {
  const n = h('div', { class: 'notice' }, text);
  document.body.append(n);
  setTimeout(() => n.remove(), 3500);
}

// ---------- Veröffentlichen ----------
let publishing = false, dirty = false;
async function publish() {
  if (publishing) return (dirty = true);
  publishing = true;
  try {
    let logoId = '';
    if (cfg.logo) {
      logoId = `logo-${cfg.logo.length}-${cfg.logo.slice(-12).replace(/[^A-Za-z0-9]/g, '')}`;
      await upload(logoId, cfg.logo);
    }
    await net.publish(meta.code, G.publicState(cfg, s, { online, logoId, hostCam: meta.camOn ? meta.camId : '' }));
  } catch (e) { toast(`Senden fehlgeschlagen: ${e.message}`); }
  publishing = false;
  if (dirty) { dirty = false; publish(); }
}
async function upload(id, data) {
  const key = `${meta.code}/${id}`;
  if (uploaded.has(key)) return;
  await net.putAsset(meta.code, id, data);
  uploaded.add(key);
}

// Bilder erst hochladen, wenn sie gezeigt werden sollen (vorher kann niemand spicken)
async function shareImages() {
  const q = G.question(cfg, s.open);
  if (!q) return;
  const open = s.open;
  for (const [slot, data] of [['q', q.img], ['a', s.phase === 'answer' ? q.aimg : '']]) {
    if (!data || open.assets[slot]) continue;
    const id = `img-${G.uid()}`;
    try { await upload(id, data); } catch (e) { toast(`Bild-Upload fehlgeschlagen: ${e.message}`); continue; }
    if (s.open === open) {
      open.assets[slot] = id;
      // Aufdecken beginnt, sobald das Bild da ist (nicht, wenn schon jemand gebuzzert hat)
      const buzzed = s.answering && G.isOpenQ(cfg, q);
      if (slot === 'q' && q.fx && q.fx.type !== 'hints' && cfg.autoReveal && s.phase === 'question' && !buzzed && !open.fx?.done) G.fxRun(cfg, s, true);
      save(); render(); publish();
    }
  }
}

// Jede Änderung am Spiel läuft hier durch
function change(fn, { undo = true } = {}) {
  const before = structuredClone(s);
  const wasOpen = s.buzzOpen;
  fn();
  if (s.phase !== 'lobby' && !s.startedAt) s.startedAt = Date.now();
  if (s.buzzOpen && !wasOpen) s.round++;
  if (undo) { history.push(before); if (history.length > 60) history.shift(); }
  save();
  render();
  publish();
  shareImages();
}

function undo() {
  const prev = history.pop();
  if (!prev) return;
  // Wer gerade beigetreten ist, soll nicht wieder verschwinden
  for (const p of s.players) if (!prev.players.some((x) => x.pid === p.pid) && !prev.banned.includes(p.pid)) prev.players.push(p);
  prev.round = s.round + 1;
  G.stopTimer(prev);
  s = prev;
  G.fxRun(cfg, s, false);
  save(); render(); publish(); shareImages();
}

// ---------- Aktionen der Gäste ----------
function handle(a) {
  const p = a.payload || {};
  if (a.type === 'join') {
    const name = String(p.name || '').trim().slice(0, 20);
    if (!name || s.banned.includes(a.pid)) return false;
    const cam = /^[A-Za-z0-9_]{4,64}$/.test(p.cam) ? p.cam : '';
    const old = s.players.find((x) => x.pid === a.pid);
    lastSeen.set(a.pid, Date.now());
    online.add(a.pid);
    if (old) { Object.assign(old, { name, cam }); return true; }
    if (s.players.length >= cfg.slots) return false;
    let team = null;
    if (cfg.teams) {
      const sizes = cfg.teamList.map((_, i) => s.players.filter((x) => x.team === i).length);
      team = sizes.indexOf(Math.min(...sizes));
    }
    s.players.push({ pid: a.pid, name, cam, team, score: 0 });
    return true;
  }
  if (a.type === 'buzz') return p.r === s.round && G.buzz(cfg, s, a.pid);
  if (a.type === 'pick') {
    const mine = G.unitOf(cfg, s, a.pid);
    return cfg.selfPick && s.phase === 'board' && mine && mine === G.turnUnit(cfg, s)?.id && G.openQuestion(cfg, s, Number(p.cat), Number(p.idx));
  }
  return false;
}

let pulling = false, pullAgain = false;
async function pull() {
  if (pulling) return (pullAgain = true);
  pulling = true;
  try {
    const actions = await net.fetchActions(meta.code);
    if (actions.length) {
      let changed = false;
      const wasOpen = s.buzzOpen;
      for (const a of actions) {
        const before = structuredClone(s);
        if (handle(a)) {
          changed = true;
          if (a.type !== 'join') history.push(before);
        }
      }
      if (s.buzzOpen && !wasOpen) s.round++;
      if (changed) { save(); render(); publish(); shareImages(); }
      await net.clearActions(meta.code, actions.map((a) => a.id));
    }
  } catch (e) { console.warn(e); }
  pulling = false;
  if (pullAgain) { pullAgain = false; pull(); }
}

function checkOnline() {
  const now = new Set([...lastSeen].filter(([, t]) => Date.now() - t < 13000).map(([pid]) => pid));
  if (now.size !== online.size || [...now].some((p) => !online.has(p))) {
    online = now;
    render();
    publish();
  }
}

// ---------- Oberfläche ----------
const link = (query) => new URL(`index.html?${query}`, location.href).href;
function copy(text) {
  navigator.clipboard.writeText(text).then(() => toast('Kopiert!'), () => prompt('Zum Kopieren:', text));
}

const camBox = h('div', { class: 'panel hostcam' });
let camSrc = '';
function renderCamBox() {
  const src = meta.camOn ? camUrl(meta.camId, 'push', cfg.relay) : '';
  if (src === camSrc && camBox.childElementCount) return;
  camSrc = src;
  camBox.replaceChildren(
    h('div', { class: 'row' }, h('b', {}, 'Deine Cam'), h('button', { onclick: () => {
      meta.camOn = !meta.camOn; save(); renderCamBox(); publish();
    } }, meta.camOn ? 'Cam stoppen' : 'Cam starten')),
    ...(src ? [h('iframe', { src, allow: 'camera; microphone; autoplay', title: 'Deine Cam' })] : []));
}

function boardPanel() {
  return h('div', { class: 'panel' },
    h('div', { class: 'hboard', style: `grid-template-columns: repeat(${cfg.categories.length || 1}, minmax(0, 1fr))` },
      cfg.categories.map((c, ci) => h('div', { class: 'col' },
        h('div', { class: 'cat' }, c.name),
        c.questions.map((q, i) => {
          const used = s.used.includes(`${ci}:${i}`);
          return h('button', {
            class: used ? 'used' : '', title: `${q.q}\nLösung: ${q.a}`,
            onclick: () => {
              if (s.open) return toast('Erst die offene Frage schließen.');
              if (used) {
                if (confirm('Diese Frage wieder freigeben?')) change(() => { s.used = s.used.filter((k) => k !== `${ci}:${i}`); });
                return;
              }
              if (!s.players.length && !confirm('Noch niemand da. Trotzdem öffnen?')) return;
              change(() => G.openQuestion(cfg, s, ci, i));
            },
          }, q.points);
        })))));
}

function timerRow() {
  const left = Math.ceil(G.timerLeft(s) / 1000);
  const start = (ms, total = ms) => change(() => { s.timer = { id: G.uid(4), running: true, left: ms, total, endsAt: Date.now() + ms }; }, { undo: false });
  const secs = h('input', { type: 'number', min: 3, max: 600, value: cfg.timerSec, class: 'amount', onchange: (e) => { cfg.timerSec = Math.max(3, Number(e.target.value) || 20); save(); } });
  return h('div', { class: 'row' }, h('b', {}, 'Timer'), secs, 's',
    h('button', { onclick: () => start(cfg.timerSec * 1000) }, 'Start'),
    s.timer.running && h('button', { onclick: () => change(() => { s.timer = { ...s.timer, running: false, left: G.timerLeft(s) }; }, { undo: false }) }, 'Pause'),
    !s.timer.running && s.timer.left > 0 && h('button', { onclick: () => start(s.timer.left, s.timer.total) }, 'Weiter'),
    s.timer.id && h('button', { onclick: () => change(() => G.stopTimer(s), { undo: false }) }, 'Ausblenden'),
    s.timer.id && h('b', { id: 'tleft' }, `${left}s`));
}

function fxRow(q) {
  if (!q.fx || !s.open.fx) return null;
  const total = G.fxTotal(q.fx);
  const done = G.fxDone(cfg, s);
  const act = (fn) => () => change(fn, { undo: false });
  const playPause = s.open.fx.running && done < total
    ? h('button', { onclick: act(() => G.fxRun(cfg, s, false)) }, 'Pause')
    : h('button', { disabled: done >= total, onclick: act(() => G.fxRun(cfg, s, true)) }, 'Start');
  if (q.fx.type === 'hints') {
    const list = hintList(q.fx);
    const shown = G.hintsShown(cfg, s);
    return h('div', { class: 'field' },
      h('ol', { class: 'hlist' }, list.map((x, i) => h('li', { class: i < shown ? 'shown' : '' }, x))),
      h('div', { class: 'row' }, h('b', {}, `Hinweis ${shown}/${list.length} · jetzt ${G.currentValue(cfg, s)} Punkte`),
        h('button', { class: 'primary', disabled: shown >= list.length, onclick: act(() => G.nextHint(cfg, s)) }, 'Nächster Hinweis'),
        q.fx.auto && playPause));
  }
  return h('div', { class: 'row' }, h('b', {}, 'Aufdecken'), playPause,
    h('button', { onclick: act(() => G.fxSet(cfg, s, total)) }, 'Alles zeigen'),
    h('button', { onclick: act(() => G.fxSet(cfg, s, 0)) }, 'Von vorn'),
    h('b', { id: 'fxpct' }, `${Math.round((done / total) * 100)}%`));
}

function questionPanel() {
  const q = G.question(cfg, s.open);
  if (!q) {
    return h('div', { class: 'panel' }, h('b', {}, s.phase === 'lobby' ? 'Lobby: Warte auf Spieler:innen' : 'Wähle eine Frage auf dem Board'),
      s.phase === 'lobby' && h('button', { class: 'primary', onclick: () => change(() => { s.phase = 'board'; }) }, 'Show starten'),
      timerRow());
  }
  const unit = G.answeringUnit(cfg, s);
  const unitName = G.units(cfg, s).find((u) => u.id === unit)?.name;
  const who = s.players.find((p) => p.pid === s.answering)?.name;
  const asking = s.phase === 'question';
  return h('div', { class: 'panel qbox' },
    h('div', { class: 'muted' }, `${cfg.categories[s.open.cat].name} · ${q.points} Punkte`),
    h('div', { class: 'big' }, q.q),
    h('div', { class: 'sol' }, `Lösung: ${q.a}`),
    (q.img || q.aimg) && h('div', { class: 'row' }, q.img && h('img', { src: q.img }), q.aimg && h('img', { src: q.aimg })),
    asking && fxRow(q),
    asking && h('div', {}, unit ? `Dran: ${who && who !== unitName ? `${who} (${unitName})` : unitName}` : s.buzzOpen ? 'Buzzer ist offen …' : 'Buzzer ist zu'),
    asking && h('div', { class: 'row judge' },
      h('button', { class: 'good', disabled: !unit, onclick: () => change(() => G.judge(cfg, s, true)) }, `Richtig${unit ? ` (+${G.judgeValue(cfg, s, true)})` : ''}`),
      h('button', { class: 'bad', disabled: !unit, onclick: () => change(() => G.judge(cfg, s, false)) }, `Falsch${unit ? ` (${G.judgeValue(cfg, s, false)})` : ''}`)),
    asking && h('div', { class: 'row' },
      h('button', { onclick: () => change(() => { s.buzzOpen = !s.buzzOpen; if (s.buzzOpen) s.answering = null; if (s.buzzOpen && !G.isOpenQ(cfg, q)) s.open.stolen = true; }) }, s.buzzOpen ? 'Buzzer sperren' : 'Buzzer freigeben'),
      s.locked.length > 0 && h('button', { onclick: () => change(() => { s.locked = []; }) }, 'Sperren aufheben'),
      h('button', { onclick: () => change(() => G.reveal(cfg, s)) }, 'Lösung zeigen')),
    h('div', { class: 'row' },
      h('button', { class: 'primary', onclick: () => change(() => G.closeQuestion(cfg, s, true)) }, 'Frage abschließen'),
      h('button', { onclick: () => change(() => G.closeQuestion(cfg, s, false)) }, 'Abbrechen (bleibt auf dem Board)')),
    timerRow());
}

let amount = 100;
// Eigenes Fenster, damit es beim Neuzeichnen des Panels offen bleibt
function pointsDialog(unitId, title) {
  const input = h('input', { type: 'number', value: amount, step: 50 });
  const apply = (fn) => () => {
    const value = Math.round(Number(input.value));
    if (input.value === '' || !Number.isFinite(value)) return input.focus();
    dialog.close();
    change(() => fn(value));
  };
  const add = (sign) => apply((v) => { amount = Math.abs(v); G.addScore(cfg, s, unitId, sign * amount); });
  const dialog = h('dialog', { class: 'qdialog points', onclose: () => dialog.remove() },
    h('div', { class: 'qform' },
      h('h3', {}, `Punkte: ${title}`),
      h('div', { class: 'muted' }, `Aktuell: ${G.units(cfg, s).find((u) => u.id === unitId)?.score ?? 0}`),
      input,
      h('div', { class: 'row' }, [50, 100, 200, 300, 500].map((n) => h('button', { onclick: () => { input.value = n; } }, n))),
      h('div', { class: 'row' },
        h('button', { class: 'good', onclick: add(1) }, 'Hinzufügen'),
        h('button', { class: 'bad', onclick: add(-1) }, 'Abziehen'),
        h('button', { class: 'primary', onclick: apply((v) => G.setScore(cfg, s, unitId, v)) }, 'Setzen'),
        h('span', { class: 'spacer' }),
        h('button', { onclick: () => dialog.close() }, 'Abbrechen'))));
  document.body.append(dialog);
  dialog.showModal();
  input.select();
}

function playersPanel() {
  const us = G.units(cfg, s);
  const current = G.turnUnit(cfg, s);

  const row = (p) => {
    const unit = G.unitOf(cfg, s, p.pid);
    const u = us.find((x) => x.id === unit);
    return h('div', { class: `prow${s.answering === p.pid ? ' active' : ''}`, style: `--c:${u?.color || '#666'}` },
      h('div', { class: 'pname' }, h('span', { class: `odot${online.has(p.pid) ? ' on' : ''}`, title: online.has(p.pid) ? 'online' : 'offline' }), `${p.name}${s.locked.includes(unit) ? ' (gesperrt)' : ''}`),
      h('div', { class: 'pscore' }, cfg.teams ? '' : p.score),
      h('div', { class: 'row' },
        !cfg.teams && h('button', { onclick: () => pointsDialog(unit, p.name) }, 'Punkte'),
        cfg.teams && h('select', { onchange: (e) => change(() => { p.team = Number(e.target.value); }) },
          cfg.teamList.map((t, i) => h('option', { value: i, selected: p.team === i }, t.name))),
        s.phase === 'question' && h('button', { onclick: () => change(() => { s.answering = p.pid; s.buzzOpen = false; G.fxRun(cfg, s, false); if (unit !== current?.id) s.open.stolen = true; }) }, 'Drannehmen'),
        s.phase !== 'question' && !cfg.teams && h('button', { onclick: () => change(() => { s.turn = us.findIndex((x) => x.id === unit); }) }, 'Ist dran'),
        h('button', { title: 'Entfernen', onclick: () => {
          if (confirm(`${p.name} entfernen?`)) change(() => { s.players = s.players.filter((x) => x.pid !== p.pid); s.banned.push(p.pid); });
        } }, 'Entfernen')));
  };

  return h('div', { class: 'panel' },
    h('div', { class: 'row' }, h('b', {}, `Spieler:innen ${s.players.length}/${cfg.slots}`)),
    current && h('div', { class: 'muted' }, `Reihum dran: ${current.name}`),
    cfg.teams && us.map((u) => h('div', { class: 'prow', style: `--c:${u.color}` },
      h('div', { class: 'pname' }, u.name), h('div', { class: 'pscore' }, u.score),
      h('div', { class: 'row' },
        h('button', { onclick: () => pointsDialog(u.id, u.name) }, 'Punkte'),
        h('button', { onclick: () => change(() => { s.turn = G.units(cfg, s).findIndex((x) => x.id === u.id); }) }, 'Ist dran')))),
    s.players.map(row),
    !s.players.length && h('div', { class: 'muted' }, 'Schick den Einladungslink an deine Gäste.'),
    s.banned.length > 0 && h('button', { onclick: () => change(() => { s.banned = []; }) }, 'Entfernte wieder zulassen'));
}

const live = h('div', { class: 'live' });
const left = h('div', { class: 'stack' });
const right = h('div', { class: 'stack' });
right.append(h('div'), camBox);
live.append(left, right);
const content = h('div');
const topbar = h('div', { class: 'topbar' });

const applyPass = async (pass) => net.setPass(meta.code, pass ? await pidFromSecret(pass) : null);

function renderTop() {
  const code = h('input', { value: meta.code, maxLength: 24, style: 'width:150px', title: 'Raumcode (= Passwort für die Gäste)', onchange: async (e) => {
    const next = e.target.value.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (next.length < 4) { toast('Mindestens 4 Zeichen (a–z, 0–9).'); e.target.value = meta.code; return; }
    try { await net.createRoom(next); } catch (err) { toast(err.message); e.target.value = meta.code; return; }
    meta.code = next; save(); location.reload();
  } });
  topbar.replaceChildren(...[
    h('div', { class: 'row tabs' }, ['live', 'editor'].map((t) => h('button', { class: tab === t ? 'on' : '', onclick: () => { tab = t; renderTop(); render(); } }, t === 'live' ? 'Live' : 'Editor'))),
    h('span', {}, 'Raum:'), code,
    h('button', { onclick: () => copy(link(`room=${meta.code}`)) }, 'Einladungslink kopieren'),
    h('button', { onclick: () => copy(link(`view=overlay&room=${meta.code}`)) }, 'OBS-Link kopieren'),
    h('button', { onclick: () => window.open(link(`view=overlay&room=${meta.code}`), 'overlay', 'width=1280,height=720') }, 'Show-Fenster öffnen'),
    h('input', { type: 'password', value: meta.pass || '', maxLength: 40, style: 'width:170px', placeholder: 'Passwort (optional)', title: 'Zweites Passwort für Gäste und Overlay, steht nicht im Link', autocomplete: 'new-password', onchange: async (e) => {
      const next = e.target.value.trim();
      try { await applyPass(next); meta.pass = next; save(); toast(next ? 'Passwort gesetzt.' : 'Passwort entfernt.'); publish(); }
      catch (err) { toast(`Passwort NICHT gesetzt: ${err.message} (setup.sql neu ausführen?)`); e.target.value = meta.pass || ''; }
    } }),
    h('span', { class: 'spacer' }),
    h('b', { id: 'showtime', title: 'Zeit seit „Show starten“' }, 'Showzeit 0:00:00'),
    DEMO && h('span', { class: 'demo' }, 'Demo-Modus'),
    h('button', { onclick: undo }, 'Rückgängig'),
    h('button', { onclick: () => {
      if (!confirm('Punkte und Board zurücksetzen? Die Spieler:innen bleiben.')) return;
      change(() => {
        const players = s.players.map((p) => ({ ...p, score: 0 }));
        s = { ...G.newSession(), players, banned: s.banned, round: s.round };
      });
    } }, 'Neue Runde'),
    !DEMO && h('button', { onclick: async () => { await net.logout(); location.reload(); } }, 'Abmelden')].filter(Boolean));
}

function render() {
  applyTheme(document.documentElement, cfg.theme);
  if (tab === 'live') {
    if (!live.isConnected) content.replaceChildren(live);
    left.replaceChildren(questionPanel(), boardPanel());
    right.firstChild.replaceWith(playersPanel());
    renderCamBox();
  } else if (!content.querySelector('.editor')) {
    // Cam-Vorschau läuft weiter, darum wird die Live-Ansicht nur versteckt
    live.hidden = true;
    const ed = h('div', { class: 'editor' });
    content.append(ed);
    drawEditor(ed);
  }
  if (tab === 'live') {
    live.hidden = false;
    content.querySelector('.editor')?.remove();
  }
}

let editTimer;
function drawEditor(el) {
  renderEditor(el, cfg, {
    redraw: () => { const y = scrollY; el.replaceChildren(); drawEditor(el); scrollTo(0, y); },
    changed: () => {
      G.repair(cfg, s);
      applyTheme(document.documentElement, cfg.theme);
      clearTimeout(editTimer);
      editTimer = setTimeout(() => { save(); publish(); renderCamBox(); }, 400);
    },
    replace: (next) => {
      cfg = next;
      G.repair(cfg, s);
      s.used = []; s.open = null; s.answering = null; s.buzzOpen = false; s.locked = [];
      if (s.phase !== 'lobby') s.phase = 'board';
      history = [];
      save(); publish(); el.replaceChildren(); drawEditor(el);
    },
  });
}

function login() {
  return new Promise((resolve) => {
    const email = h('input', { type: 'email', placeholder: 'E-Mail', required: true, autocomplete: 'username' });
    const pw = h('input', { type: 'password', placeholder: 'Passwort', required: true, autocomplete: 'current-password' });
    const error = h('p', { class: 'error' });
    const form = h('form', { class: 'panel join', onsubmit: async (e) => {
      e.preventDefault();
      try { await net.login(email.value, pw.value); form.remove(); resolve(); }
      catch (err) { error.textContent = err.message; }
    } }, h('h1', {}, 'Login Moderation'), email, pw, error, h('button', { class: 'primary' }, 'Anmelden'));
    app.append(form);
  });
}

async function main() {
  net = await getNet();
  if (!(await net.session())) await login();
  cfg = G.normalizeConfig(await db.get('config'));
  s = { ...G.newSession(), ...(await db.get('session')) };
  G.repair(cfg, s);
  meta = (await db.get('meta')) || { code: G.uid(6), camId: `gs${G.uid(14)}`, camOn: false };
  await net.createRoom(meta.code);
  await save();
  await applyPass(meta.pass).catch((e) => meta.pass && toast(`Passwort NICHT aktiv: ${e.message}`));
  app.append(topbar, content);
  renderTop();
  render();
  await net.listen(meta.code, (m) => {
    if (m.t === 'action') pull();
    if (m.t === 'alive') { lastSeen.set(m.pid, Date.now()); checkOnline(); }
  });
  publish();
  pull();
  setInterval(pull, 2000);
  setInterval(checkOnline, 3000);
  setInterval(() => {
    const el = document.getElementById('tleft');
    if (el) el.textContent = `${Math.ceil(G.timerLeft(s) / 1000)}s`;
    const pct = document.getElementById('fxpct');
    const fx = G.question(cfg, s.open)?.fx;
    if (pct && fx) pct.textContent = `${Math.round((G.fxDone(cfg, s) / G.fxTotal(fx)) * 100)}%`;
    // Automatisch aufgedeckter Hinweis: neu zeichnen und an alle senden
    const shown = s.open ? G.hintsShown(cfg, s) : 0;
    if (shown !== lastShown) { lastShown = shown; save(); render(); publish(); }
    const clock = document.getElementById('showtime');
    if (clock) {
      const sec = s.startedAt ? Math.floor((Date.now() - s.startedAt) / 1000) : 0;
      const text = `Showzeit ${Math.floor(sec / 3600)}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
      if (clock.textContent !== text) clock.textContent = text;
    }
  }, 250);
}

main().catch((e) => { app.append(h('p', { class: 'error' }, `Fehler: ${e.message}`)); console.error(e); });
