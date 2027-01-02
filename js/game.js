// Komplette Spiellogik. Läuft nur im Moderator-Browser.
import { normalizeFx, hintList, hintMult } from './reveal.js';
import { DEFAULT_THEME, cleanTheme } from './util.js';

export const TEAM_COLORS = ['#d81f3c', '#1e6fe0', '#1d9e4b', '#d99a14', '#8b46d6', '#0f9aa8', '#d4477f', '#6f8f1f'];
const range = (v, min, max, fallback) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Math.min(max, Math.max(min, Number(v))) : fallback);

export function uid(len = 8) {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  const r = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(r, (b) => abc[b % abc.length]).join('');
}

export function defaultConfig() {
  const cat = (name) => ({
    name,
    questions: [100, 200, 300, 500].map((points) => ({
      points, q: `Beispielfrage ${name} für ${points}`, a: 'Beispielantwort', img: '', aimg: '',
    })),
  });
  return {
    title: 'Quiz Show',
    hostName: 'Moderation',
    logo: '',
    logoScale: 100,
    playerColors: [...TEAM_COLORS],
    categories: ['Kategorie 1', 'Kategorie 2', 'Kategorie 3', 'Kategorie 4', 'Kategorie 5', 'Kategorie 6'].map(cat),
    mode: 'priority', // 'priority' = wer dran ist zuerst, 'open' = alle buzzern
    teams: false,
    teamList: [1, 2, 3].map((n) => ({ name: `Team ${n}`, color: TEAM_COLORS[n - 1] })),
    rules: { ownRight: 100, ownWrong: 50, stealRight: 50, stealWrong: 50, openRight: 100, openWrong: 50, lockout: true },
    autoBuzz: true,
    selfPick: false,
    autoReveal: true,
    timerSec: 20,
    slots: 6,
    camPos: 'bottom',
    relay: true,
    theme: { ...DEFAULT_THEME },
  };
}

// Fehlende Felder (z.B. aus alten Exporten) auffüllen
export function normalizeConfig(raw) {
  const d = defaultConfig();
  const c = { ...d, ...(raw || {}) };
  c.rules = { ...d.rules, ...(raw?.rules || {}) };
  c.theme = cleanTheme(raw?.theme);
  c.slots = range(c.slots, 2, 8, 6);
  c.logoScale = range(c.logoScale, 30, 100, 100);
  c.playerColors = d.playerColors.map((color, i) => (/^#[0-9a-f]{6}$/i.test(raw?.playerColors?.[i]) ? raw.playerColors[i] : color));
  if (c.hostName === 'Moderator') c.hostName = 'Moderation';
  c.teamList = c.teamList?.length ? c.teamList : d.teamList;
  c.teamList = c.teamList.slice(0, c.slots);
  // Alte Standardnamen mit Farben ersetzen
  c.teamList = c.teamList.map((t, i) => (['Team Rot', 'Team Blau', 'Team Grün'][i] === t.name ? { ...t, name: `Team ${i + 1}` } : t));
  c.pool = (Array.isArray(c.pool) ? c.pool : []).map((x) => ({
    category: String(x.category || 'Import'), points: Number(x.points) || 0, q: String(x.q || ''), a: String(x.a || ''), img: '', aimg: '', fx: normalizeFx(x.fx),
  }));
  c.categories = (c.categories || []).map((k) => ({
    name: String(k.name ?? ''),
    questions: (k.questions || []).map((q) => ({ points: Number(q.points) || 0, q: q.q || '', a: q.a || '', img: q.img || '', aimg: q.aimg || '', fx: normalizeFx(q.fx), scale: range(q.scale, 30, 100, 100) })),
  }));
  return c;
}

export function newSession() {
  return {
    phase: 'lobby', // lobby | board | question | answer
    players: [], // {pid,name,cam,team,score}
    banned: [],
    teamScores: {},
    used: [],
    turn: 0,
    open: null, // {cat, idx, stolen, assets:{q,a}}
    answering: null, // pid
    buzzOpen: false,
    locked: [], // unit ids
    timer: { id: '', running: false, left: 0, endsAt: 0 },
    round: 0, // zählt jedes neue Freigeben des Buzzers
    flash: null, // {pid, delta, id}
  };
}

// "Unit" = Team (bei Teamspiel) oder einzelne Person
export function unitOf(cfg, s, pid) {
  const p = s.players.find((x) => x.pid === pid);
  if (!p) return null;
  return cfg.teams ? (p.team == null ? null : `t${p.team}`) : p.pid;
}

export function units(cfg, s) {
  if (cfg.teams) {
    return cfg.teamList
      .map((t, i) => ({ id: `t${i}`, name: t.name, color: t.color, members: s.players.filter((p) => p.team === i), score: s.teamScores[`t${i}`] || 0 }))
      .filter((u) => u.members.length);
  }
  return s.players.map((p, i) => ({ id: p.pid, name: p.name, color: cfg.playerColors[i % cfg.playerColors.length], members: [p], score: p.score || 0 }));
}

export function turnUnit(cfg, s) {
  const u = units(cfg, s);
  return u.length ? u[((s.turn % u.length) + u.length) % u.length] : null;
}

export function setScore(cfg, s, unitId, value) {
  if (cfg.teams) s.teamScores[unitId] = value;
  else {
    const p = s.players.find((x) => x.pid === unitId);
    if (p) p.score = value;
  }
}

export function addScore(cfg, s, unitId, delta) {
  if (!delta) return;
  if (cfg.teams) s.teamScores[unitId] = (s.teamScores[unitId] || 0) + delta;
  else {
    const p = s.players.find((x) => x.pid === unitId);
    if (p) p.score = (p.score || 0) + delta;
  }
  s.flash = { unit: unitId, delta, id: uid(5) };
}

export function question(cfg, open) {
  return open ? cfg.categories[open.cat]?.questions[open.idx] : null;
}

// Nach Änderungen im Editor: ungültige Teams und verschwundene Fragen aufräumen
export function repair(cfg, s) {
  if (cfg.teams) {
    for (const p of s.players) {
      if (p.team != null && p.team < cfg.teamList.length) continue;
      const sizes = cfg.teamList.map((_, i) => s.players.filter((x) => x.team === i).length);
      p.team = sizes.indexOf(Math.min(...sizes));
    }
  }
  if (s.open && !question(cfg, s.open)) closeQuestion(cfg, s, false);
}

// ---------- Aufdecken & Hinweise ----------
// Diese Formate haben immer einen offenen Buzzer, auch im Vorrecht-Modus
export const isOpenQ = (cfg, q) => cfg.mode === 'open' || !!q?.fx;
const autoStart = (cfg, fx) => (fx.type === 'hints' ? fx.auto : cfg.autoReveal);

export function fxTotal(fx) {
  if (!fx) return 0;
  return fx.sec * 1000 * (fx.type === 'hints' ? Math.max(0, hintList(fx).length - 1) : 1);
}

export function fxDone(cfg, s, now = Date.now()) {
  const st = s.open?.fx;
  const fx = question(cfg, s.open)?.fx;
  if (!st || !fx) return 0;
  return Math.min(fxTotal(fx), st.done + (st.running ? now - st.since : 0));
}

export function fxRun(cfg, s, running) {
  if (!s.open?.fx) return;
  s.open.fx = { id: uid(5), running, done: fxDone(cfg, s), since: Date.now() };
}

export function fxSet(cfg, s, done) {
  if (!s.open?.fx) return;
  s.open.fx = { id: uid(5), running: false, done, since: 0 };
}

const fxFull = (cfg, s) => fxSet(cfg, s, fxTotal(question(cfg, s.open)?.fx));

export function hintsShown(cfg, s, now = Date.now()) {
  const fx = question(cfg, s.open)?.fx;
  const n = hintList(fx).length;
  return n ? Math.min(n, 1 + Math.floor(fxDone(cfg, s, now) / (fx.sec * 1000))) : 0;
}

export function nextHint(cfg, s) {
  const fx = question(cfg, s.open)?.fx;
  const running = s.open?.fx?.running;
  fxSet(cfg, s, Math.min(fxTotal(fx), hintsShown(cfg, s) * fx.sec * 1000));
  if (running) fxRun(cfg, s, true);
}

// Was die Frage gerade wert ist (bei Hinweisen sinkt bzw. steigt der Wert)
export function currentValue(cfg, s) {
  const q = question(cfg, s.open);
  if (!q) return 0;
  if (s.open.final != null) return s.open.final;
  const n = hintList(q.fx).length;
  return n ? Math.round(q.points * hintMult(q.fx, hintsShown(cfg, s) - 1, n)) : q.points;
}

export function stopTimer(s) {
  s.timer = { id: '', running: false, left: 0, endsAt: 0 };
}

export function openQuestion(cfg, s, cat, idx) {
  if (!cfg.categories[cat]?.questions[idx] || s.used.includes(`${cat}:${idx}`)) return false;
  s.phase = 'question';
  s.open = { cat, idx, stolen: false, assets: {} };
  s.locked = [];
  stopTimer(s);
  const fx = cfg.categories[cat].questions[idx].fx;
  if (fx) {
    s.open.fx = { id: uid(5), running: false, done: 0, since: 0 };
    // Bild-Effekte starten erst, wenn das Bild hochgeladen ist
    if (fx.type === 'hints' && fx.auto) fxRun(cfg, s, true);
  }
  const owner = turnUnit(cfg, s);
  if (!isOpenQ(cfg, cfg.categories[cat].questions[idx]) && owner) {
    // Bei Solo steht die Person direkt fest, im Team darf jedes Mitglied antworten
    s.answering = cfg.teams ? `unit:${owner.id}` : owner.id;
    s.buzzOpen = false;
  } else {
    s.answering = null;
    s.buzzOpen = cfg.autoBuzz;
  }
  return true;
}

export function answeringUnit(cfg, s) {
  if (!s.answering) return null;
  if (s.answering.startsWith('unit:')) return s.answering.slice(5);
  return unitOf(cfg, s, s.answering);
}

export function canBuzz(cfg, s, pid) {
  if (s.phase !== 'question' || !s.buzzOpen || s.answering) return false;
  const u = unitOf(cfg, s, pid);
  return !!u && !s.locked.includes(u);
}

export function buzz(cfg, s, pid) {
  if (!canBuzz(cfg, s, pid)) return false;
  s.answering = pid;
  s.buzzOpen = false;
  stopTimer(s);
  fxRun(cfg, s, false);
  return true;
}

export function judgeValue(cfg, s, right) {
  const q = question(cfg, s.open);
  if (!q) return 0;
  let key;
  if (isOpenQ(cfg, q)) key = right ? 'openRight' : 'openWrong';
  else {
    const isOwner = !s.open.stolen && answeringUnit(cfg, s) === turnUnit(cfg, s)?.id;
    key = isOwner ? (right ? 'ownRight' : 'ownWrong') : (right ? 'stealRight' : 'stealWrong');
  }
  const v = Math.round((currentValue(cfg, s) * (Number(cfg.rules[key]) || 0)) / 100);
  return right ? v : -v;
}

export function judge(cfg, s, right) {
  const unit = answeringUnit(cfg, s);
  if (s.phase !== 'question' || !unit) return;
  addScore(cfg, s, unit, judgeValue(cfg, s, right));
  stopTimer(s);
  if (right) {
    s.open.final = currentValue(cfg, s);
    s.phase = 'answer';
    s.buzzOpen = false;
    fxFull(cfg, s);
    return;
  }
  if (cfg.rules.lockout && !s.locked.includes(unit)) s.locked.push(unit);
  s.open.stolen = true;
  s.answering = null;
  s.buzzOpen = units(cfg, s).some((u) => !s.locked.includes(u.id));
  const fx = question(cfg, s.open)?.fx;
  if (fx && autoStart(cfg, fx)) fxRun(cfg, s, true);
}

export function reveal(cfg, s) {
  if (s.phase !== 'question') return;
  s.open.final = currentValue(cfg, s);
  s.phase = 'answer';
  s.buzzOpen = false;
  stopTimer(s);
  fxFull(cfg, s);
}

export function closeQuestion(cfg, s, markUsed = true) {
  if (!s.open) return;
  if (markUsed) {
    s.used.push(`${s.open.cat}:${s.open.idx}`);
    const n = units(cfg, s).length;
    if (n) s.turn = (s.turn + 1) % n;
  }
  s.phase = 'board';
  s.open = null;
  s.answering = null;
  s.buzzOpen = false;
  s.locked = [];
  stopTimer(s);
}

export function timerLeft(s, now = Date.now()) {
  return s.timer.running ? Math.max(0, s.timer.endsAt - now) : s.timer.left;
}

// Öffentlicher Zustand: nur das, was alle sehen dürfen
export function publicState(cfg, s, extra) {
  const q = question(cfg, s.open);
  const owner = turnUnit(cfg, s);
  const us = units(cfg, s);
  return {
    v: 1,
    title: cfg.title,
    hostName: cfg.hostName,
    hostCam: extra.hostCam,
    logo: extra.logoId || '',
    logoScale: cfg.logoScale,
    theme: cfg.theme,
    camPos: cfg.camPos,
    relay: cfg.relay,
    slots: cfg.slots,
    mode: cfg.mode,
    teams: cfg.teams,
    teamList: cfg.teamList,
    selfPick: cfg.selfPick,
    phase: s.phase,
    categories: cfg.categories.map((c, ci) => ({
      name: c.name,
      tiles: c.questions.map((x, i) => ({ points: x.points, used: s.used.includes(`${ci}:${i}`) })),
    })),
    players: s.players.map((p) => {
      const u = unitOf(cfg, s, p.pid);
      const unit = us.find((x) => x.id === u);
      return {
        pid: p.pid, name: p.name, cam: p.cam, team: p.team, unit: u,
        color: unit?.color || '#5b6380', score: unit?.score ?? p.score ?? 0,
        locked: s.locked.includes(u), online: extra.online.has(p.pid),
      };
    }),
    turn: owner ? { id: owner.id, name: owner.name, color: owner.color } : null,
    open: s.open && q ? {
      cat: s.open.cat, idx: s.open.idx, category: cfg.categories[s.open.cat].name,
      points: currentValue(cfg, s), q: q.q, scale: q.scale || 100,
      hints: q.fx?.type === 'hints' ? hintList(q.fx).slice(0, hintsShown(cfg, s)) : null,
      hintTotal: hintList(q.fx).length, qImg: s.open.assets.q || '',
      a: s.phase === 'answer' ? q.a : null,
      aImg: s.phase === 'answer' ? s.open.assets.a || '' : '',
      fx: q.fx && q.fx.type !== 'hints' && s.open.fx ? { ...q.fx, id: s.open.fx.id, running: s.open.fx.running, done: fxDone(cfg, s) } : null,
    } : null,
    answering: s.answering,
    answeringUnit: answeringUnit(cfg, s),
    buzzOpen: s.buzzOpen,
    timer: { id: s.timer.id, running: s.timer.running, left: timerLeft(s), total: s.timer.total },
    round: s.round,
    flash: s.flash,
  };
}
