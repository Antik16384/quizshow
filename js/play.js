import { getNet, pidFromSecret, DEMO } from './net.js';
import { createStage } from './stage.js';
import { h, CAM_ID } from './util.js';

const params = new URLSearchParams(location.search);
const overlay = params.get('view') === 'overlay';
const app = document.getElementById('app');
// Im Demo-Modus soll jeder Tab eine eigene Person sein
const store = DEMO ? sessionStorage : localStorage;

const clean = (c) => (c || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function message(text) {
  let n = document.querySelector('.notice');
  if (!text) return n?.remove();
  if (!n) document.body.append((n = h('div', { class: 'notice' })));
  n.textContent = text;
}

function camIdFrom(input) {
  const v = input.trim();
  if (!v) return '';
  const m = v.match(/[?&](?:view|push)=([A-Za-z0-9_]+)/);
  const id = m ? m[1] : v;
  return CAM_ID.test(id) ? id : null;
}

function joinForm(saved) {
  return new Promise((resolve) => {
    const code = h('input', { value: params.get('room') || saved.code || '', placeholder: 'Raumcode', required: true, maxLength: 24 });
    const name = h('input', { value: saved.name || '', placeholder: 'Dein Name', required: true, maxLength: 20 });
    const ext = h('input', { value: saved.ext || '', placeholder: 'optional: eigene VDO.Ninja Stream-ID oder Link' });
    const camOn = h('input', { type: 'checkbox', checked: saved.camOn ?? true });
    const error = h('p', { class: 'error' });
    const form = h('form', { class: 'panel join', onsubmit: (e) => {
      e.preventDefault();
      const extId = camIdFrom(ext.value);
      if (extId === null) return (error.textContent = 'Die VDO.Ninja-ID sieht ungültig aus.');
      form.remove();
      resolve({ code: clean(code.value), name: name.value.trim(), ext: ext.value.trim(), extId, camOn: camOn.checked });
    } },
    h('h1', {}, 'Mitspielen'),
    DEMO && h('p', { class: 'demo' }, 'Demo-Modus: funktioniert nur zwischen Tabs dieses Browsers.'),
    code, name,
    h('label', { class: 'row' }, camOn, 'Cam direkt auf dieser Seite starten'),
    ext, error, h('button', { class: 'primary' }, 'Beitreten'));
    app.append(form);
  });
}

async function main() {
  const net = await getNet();
  const saved = JSON.parse(store.getItem('gs-player') || '{}');
  let code, me = null, secret, name, cam = '', ownPush = null;

  if (overlay) {
    document.body.classList.add('overlay');
    code = clean(params.get('room'));
  } else {
    const f = await joinForm(saved);
    code = f.code;
    name = f.name;
    secret = saved.secret || crypto.randomUUID();
    const ownId = saved.ownId || 'gs' + crypto.randomUUID().replace(/-/g, '').slice(0, 14);
    me = await pidFromSecret(secret);
    cam = f.extId || (f.camOn ? ownId : '');
    ownPush = !f.extId && f.camOn ? ownId : null;
    store.setItem('gs-player', JSON.stringify({ code, name, ext: f.ext, camOn: f.camOn, secret, ownId }));
  }

  let state = null;
  const first = await net.getState(code);
  if (!first) {
    message('Diesen Raum gibt es nicht. Prüf den Code und lade die Seite neu.');
    return;
  }

  const send = (type, payload) => net.send(code, secret, type, payload).catch((e) => message(e.message));
  const buzz = () => {
    const mine = state?.players.find((p) => p.pid === me);
    if (state?.buzzOpen && !state.answering && mine && !mine.locked) send('buzz', { r: state.round });
  };
  const stage = createStage(app, {
    me, ownPush,
    getAsset: (id) => net.getAsset(code, id),
    onBuzz: overlay ? null : buzz,
    onPick: overlay ? null : (cat, idx) => send('pick', { cat, idx }),
  });
  if (!overlay) {
    addEventListener('keydown', (e) => {
      if (!['Space', 'Enter', 'NumpadEnter'].includes(e.code)) return;
      e.preventDefault(); // sonst würde Enter/Space auch einen fokussierten Button drücken
      if (!e.repeat) buzz();
    });
  }

  let joinSent = 0, wasIn = false;
  function apply(next) {
    if (!next) return message('Warte auf den Moderator …');
    state = next;
    stage.render(state);
    if (overlay) return message('');
    const inGame = state.players.some((p) => p.pid === me);
    if (inGame) { wasIn = true; message(''); return; }
    if (wasIn) return message('Du wurdest aus der Runde entfernt.');
    message(state.players.length >= state.slots ? 'Alle Plätze sind belegt.' : 'Warte auf den Moderator …');
    if (Date.now() - joinSent > 6000) { joinSent = Date.now(); send('join', { name, cam }); }
  }

  let loading = false, again = false;
  async function refresh() {
    if (loading) return (again = true);
    loading = true;
    try { apply((await net.getState(code))?.state); } catch (e) { message('Verbindung weg, versuche es weiter …'); }
    loading = false;
    if (again) { again = false; refresh(); }
  }

  await net.listen(code, (m) => { if (m.t === 'state') refresh(); });
  apply(first.state);
  refresh();
  setInterval(refresh, 5000);
  if (!overlay) {
    const alive = () => net.ping(code, { t: 'alive', pid: me });
    alive();
    setInterval(alive, 4000);
  }
}

main().catch((e) => message(`Fehler: ${e.message}`));
