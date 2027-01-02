// Die eigentliche Show-Ansicht (Spieler + OBS-Overlay), feste Größe 1920x1080.
import { h, camUrl, applyTheme, CAM_ID } from './util.js';
import { imageReveal } from './reveal.js';

export function createStage(root, { getAsset, me = null, ownPush = null, onBuzz, onPick }) {
  const hostSlot = h('div', { class: 'hostslot' });
  const logo = h('div', { class: 'logo' });
  const buzzBtn = h('button', { class: 'buzz', onclick: () => onBuzz?.() }, 'BUZZ');
  const turn = h('div', { class: 'turn' });
  const timerText = h('span');
  const timer = h('div', { class: 'timer' }, timerText);
  const board = h('div', { class: 'board' });
  const cams = h('div', { class: 'cams' });
  const modal = h('div', { class: 'modal' });
  const stage = h('div', { class: 'stage' },
    h('header', {}, hostSlot, logo, h('div', { class: 'side' }, h('div', { class: 'siderow' }, timer, buzzBtn), turn)),
    board, cams, modal);
  root.append(stage);
  if (!onBuzz) buzzBtn.remove();

  const fit = () => {
    const s = Math.min(innerWidth / 1920, innerHeight / 1080);
    stage.style.transform = `translate(-50%, -50%) scale(${s})`;
  };
  addEventListener('resize', fit);
  fit();

  const assets = new Map();
  const asset = (id) => {
    if (!assets.has(id)) {
      const p = getAsset(id).then((d) => (/^data:image\/|^https:\/\//.test(d) ? d : ''));
      p.then((d) => { if (!d) assets.delete(id); }, () => assets.delete(id));
      assets.set(id, p);
    }
    return assets.get(id);
  };
  const image = (id, cls) => {
    const img = h('img', { class: cls, alt: '' });
    asset(id).then((d) => { if (d) img.src = d; });
    return img;
  };

  const tiles = new Map(); // key -> Kachel. Kacheln werden nie verschoben, sonst lädt die Cam neu.
  let timerEnd = 0, timerLeft = 0, timerRunning = false, timerId = '', timerTotal = 1;
  let fx = null, effect = null; // laufender Aufdeck-Effekt
  let logoId = null, boardKey = '', modalKey = '';

  function camTile(key, parent) {
    let t = tiles.get(key);
    if (!t) {
      const video = h('div', { class: 'video' });
      const score = h('div', { class: 'score' });
      const name = h('div', { class: 'name' });
      const dot = h('div', { class: 'dot' });
      const el = h('div', { class: 'tile' }, video, score, dot, name);
      parent.append(el);
      t = { el, video, score, name, dot, src: '' };
      tiles.set(key, t);
    }
    return t;
  }
  function setCam(t, camId, isOwn, relay) {
    const src = CAM_ID.test(camId || '') ? camUrl(camId, isOwn ? 'push' : 'view', relay) : '';
    if (src === t.src) return;
    t.src = src;
    t.video.replaceChildren();
    t.el.querySelector('.grow')?.remove();
    if (!src) return;
    t.video.append(h('iframe', { src, allow: 'camera; microphone; autoplay', title: 'Cam' }));
    if (isOwn) {
      const grow = h('button', { class: 'grow', onclick: () => {
        const big = t.el.classList.toggle('big');
        grow.textContent = big ? 'Fertig' : 'Cam einrichten';
      } }, 'Cam einrichten');
      t.el.append(grow);
    }
  }

  function renderCams(st) {
    const host = camTile('host', hostSlot);
    host.el.classList.add('host');
    host.name.textContent = st.hostName;
    host.score.hidden = host.dot.hidden = true;
    setCam(host, st.hostCam, false, st.relay);

    const wanted = new Set(['host']);
    // Teammitglieder nebeneinander – über CSS "order", nicht durch Umsortieren im DOM
    st.players.forEach((p, i) => {
      const key = `p:${p.pid}`;
      wanted.add(key);
      const t = camTile(key, cams);
      t.el.style.order = st.teams ? (p.team ?? 9) * 10 + i : i;
      t.el.style.setProperty('--c', p.color);
      t.name.textContent = p.name;
      t.score.textContent = p.score;
      t.dot.classList.toggle('on', p.online);
      t.el.classList.toggle('locked', p.locked);
      const active = st.answering === p.pid || st.answering === `unit:${p.unit}`;
      t.el.classList.toggle('active', active);
      t.el.classList.toggle('turn-now', !!st.turn && st.phase === 'board' && st.turn.id === p.unit);
      setCam(t, p.cam, p.pid === me && ownPush === p.cam, st.relay);
    });
    for (let i = st.players.length; i < st.slots; i++) {
      const key = `empty:${i}`;
      wanted.add(key);
      const t = camTile(key, cams);
      t.el.classList.add('empty');
      t.el.style.order = 1000 + i;
      t.name.textContent = 'frei';
      t.score.hidden = t.dot.hidden = true;
    }
    for (const [key, t] of tiles) if (!wanted.has(key)) { t.el.remove(); tiles.delete(key); }
  }

  function renderBoard(st) {
    const mine = st.players.find((p) => p.pid === me);
    const canPick = !!onPick && st.selfPick && st.phase === 'board' && mine && st.turn?.id === mine.unit;
    const key = JSON.stringify([st.categories, canPick]);
    if (key === boardKey) return;
    boardKey = key;
    board.style.gridTemplateColumns = `repeat(${st.categories.length || 1}, minmax(0, 1fr))`;
    board.replaceChildren(...st.categories.map((c, ci) => h('div', { class: 'col' },
      h('div', { class: 'cat' }, h('span', {}, c.name)),
      c.tiles.map((t, i) => h('button', {
        class: `pts${t.used ? ' used' : ''}`, disabled: !canPick || t.used,
        onclick: () => onPick(ci, i),
      }, t.points)))));
  }

  function renderModal(st) {
    const o = st.open;
    stage.classList.toggle('asking', !!o);
    stage.classList.toggle('withimg', !!(o && (o.qImg || o.aImg || o.hintTotal)));
    if (!o) { modal.replaceChildren(); modalKey = ''; fx = effect = null; return; }
    // Fortschritt nur neu setzen, wenn der Moderator etwas geändert hat
    if (o.fx && o.fx.id !== fx?.id) fx = { ...o.fx, at: Date.now() };
    if (!o.fx) fx = null;
    let who = null;
    if (st.answering) {
      const p = st.players.find((x) => x.pid === st.answering);
      const t = st.answering.startsWith('unit:') ? st.teamList[Number(st.answering.slice(6))] : null;
      const color = p?.color || t?.color;
      who = h('div', { class: 'who', style: `--c:${color}` }, p?.name || t?.name || '');
    } else if (st.buzzOpen) who = h('div', { class: 'who open' }, 'Buzzer offen!');
    if (st.phase === 'answer') who = null;

    // Bild nicht bei jedem Update neu laden
    const key = JSON.stringify([o.cat, o.idx]);
    if (key !== modalKey) {
      modalKey = key;
      effect = null;
      modal.replaceChildren(h('div', { class: 'card' },
        h('div', { class: 'tag' }, `# ${o.category}`), h('div', { class: 'value' }, `${o.points} PTS`),
        h('div', { class: 'qtext' }, o.q), h('div', { class: 'qimg' }), h('div', { class: 'hints' }), h('div', { class: 'answer' }), h('div', { class: 'whobox' })));
    }
    const qimg = modal.querySelector('.qimg');
    const solved = st.phase === 'answer' && o.aImg;
    const shown = solved ? o.aImg : o.qImg;
    qimg.style.setProperty('--s', `${o.scale || 100}%`);
    const type = o.fx && !solved ? o.fx.type : '';
    const imgKey = `${shown}|${type}`;
    if (qimg.dataset.id !== imgKey) {
      qimg.dataset.id = imgKey;
      effect = null;
      qimg.replaceChildren();
      if (shown && !type) qimg.append(image(shown, ''));
      if (shown && type) {
        asset(shown).then((data) => {
          if (!data || qimg.dataset.id !== imgKey) return;
          effect = imageReveal(data, o.fx, `${o.cat}:${o.idx}`);
          qimg.replaceChildren(effect.el);
          tickFx();
        });
      }
    }
    tickFx();
    modal.querySelector('.value').textContent = `${o.points} PTS`;
    modal.querySelector('.hints').replaceChildren(...Array.from({ length: o.hintTotal || 0 }, (_, i) =>
      h('div', { class: `hint${o.hints?.[i] ? '' : ' hidden-hint'}` }, o.hints?.[i] || `Hinweis ${i + 1}`)));
    const ans = modal.querySelector('.answer');
    ans.textContent = o.a || '';
    ans.hidden = st.phase !== 'answer';
    modal.querySelector('.whobox').replaceChildren(...(who ? [who] : []));
  }

  function tickFx() {
    if (!effect || !fx) return;
    const done = fx.done + (fx.running ? Date.now() - fx.at : 0);
    effect.draw(Math.min(1, done / (fx.sec * 1000)));
  }

  function tick() {
    const left = timerRunning ? Math.max(0, timerEnd - Date.now()) : timerLeft;
    timer.hidden = !timerId;
    timerText.textContent = Math.ceil(left / 1000);
    timer.style.setProperty('--p', Math.min(1, left / timerTotal));
    timer.classList.toggle('low', left <= 5000);
    timer.classList.toggle('paused', !timerRunning && left > 0);
  }
  setInterval(() => { tick(); tickFx(); }, 50);

  return {
    render(st) {
      applyTheme(document.documentElement, st.theme);
      stage.dataset.cam = ['bottom', 'top', 'left', 'right'].includes(st.camPos) ? st.camPos : 'bottom';
      if (st.logo !== logoId) {
        logoId = st.logo;
        logo.replaceChildren(st.logo ? image(st.logo, '') : h('h1', {}, st.title));
      }
      logo.style.setProperty('--logoH', `${(230 * (st.logoScale || 100)) / 100}px`);
      if (!st.logo) logo.firstChild.textContent = st.title;
      turn.hidden = !st.turn || st.phase === 'lobby';
      turn.style.setProperty('--c', st.turn?.color || '#555');
      turn.textContent = st.turn ? `${st.turn.name} ist dran` : '';
      const mine = st.players.find((p) => p.pid === me);
      buzzBtn.disabled = !(mine && mine.unit && st.buzzOpen && !st.answering && !mine.locked);

      if (st.timer.id !== timerId || st.timer.running !== timerRunning) {
        timerId = st.timer.id;
        timerRunning = st.timer.running;
        timerLeft = st.timer.left;
        timerTotal = st.timer.total || st.timer.left || 1;
        timerEnd = Date.now() + st.timer.left;
      }
      tick();
      renderCams(st);
      renderBoard(st);
      renderModal(st);
    },
  };
}
