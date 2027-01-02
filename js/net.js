// Verbindung: entweder Supabase oder Demo-Modus (localStorage + BroadcastChannel).
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

export const DEMO = !SUPABASE_URL || !SUPABASE_KEY;

export async function pidFromSecret(secret) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------------- Demo ----------------
const allowed = async (room, pass) => !room.pass || room.pass === (await pidFromSecret(pass || ''));

function demoNet() {
  const key = (code) => `gs-demo:${code}`;
  const load = (code) => JSON.parse(localStorage.getItem(key(code)) || 'null');
  const save = (code, room) => localStorage.setItem(key(code), JSON.stringify(room));
  const channels = {};
  const chan = (code) => (channels[code] ||= new BroadcastChannel(`gs:${code}`));
  const withLock = (code, fn) => (navigator.locks ? navigator.locks.request(key(code), fn) : fn());

  return {
    async login() {},
    async session() { return true; },
    async logout() {},
    async setPass(code, hash) {
      await withLock(code, () => { const r = load(code); r.pass = hash; save(code, r); });
      chan(code).postMessage({ t: 'state' });
    },
    async createRoom(code) {
      await withLock(code, () => { if (!load(code)) save(code, { state: null, actions: [], seq: 0, assets: {} }); });
    },
    async publish(code, state) {
      await withLock(code, () => { const r = load(code); r.state = state; save(code, r); });
      chan(code).postMessage({ t: 'state' });
    },
    async putAsset(code, id, data) {
      await withLock(code, () => { const r = load(code); r.assets[id] = data; save(code, r); });
    },
    async getAsset(code, id, pass) { const r = load(code); return r && (await allowed(r, pass)) ? r.assets[id] || '' : ''; },
    async getState(code, pass) {
      const r = load(code);
      if (!r) return null;
      return (await allowed(r, pass)) ? { state: r.state } : { locked: true };
    },
    async send(code, secret, type, payload = {}, pass) {
      if (!(await allowed(load(code) || {}, pass))) throw new Error('Falsches Passwort');
      const pid = await pidFromSecret(secret);
      await withLock(code, () => {
        const r = load(code);
        if (!r) throw new Error('Raum nicht gefunden');
        r.actions.push({ id: ++r.seq, pid, type, payload });
        save(code, r);
      });
      chan(code).postMessage({ t: 'action' });
    },
    async fetchActions(code) { return load(code)?.actions || []; },
    async clearActions(code, ids) {
      await withLock(code, () => { const r = load(code); r.actions = r.actions.filter((a) => !ids.includes(a.id)); save(code, r); });
    },
    ping(code, msg) { chan(code).postMessage(msg); },
    async listen(code, handler) {
      chan(code).addEventListener('message', (e) => handler(e.data));
    },
  };
}

// ---------------- Supabase ----------------
async function supabaseNet() {
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
  const db = createClient(SUPABASE_URL, SUPABASE_KEY);
  const channels = {};
  const handlers = {};
  const check = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

  function chan(code) {
    if (!channels[code]) {
      const c = db.channel(`room:${code}`, { config: { broadcast: { self: false } } });
      handlers[code] = [];
      c.on('broadcast', { event: 'm' }, ({ payload }) => handlers[code].forEach((h) => h(payload)));
      channels[code] = { c, ready: new Promise((res) => c.subscribe((st) => { if (st === 'SUBSCRIBED') res(); })) };
    }
    return channels[code];
  }
  function ping(code, msg) {
    const { c, ready } = chan(code);
    ready.then(() => c.send({ type: 'broadcast', event: 'm', payload: msg }));
  }

  // p_pass nur mitschicken, wenn es eins gibt (läuft so auch mit der alten setup.sql)
  const withPass = (args, pass) => (pass ? { ...args, p_pass: pass } : args);

  return {
    async setPass(code, hash) {
      check(await db.from('rooms').update({ pass: hash }).eq('code', code));
      ping(code, { t: 'state' });
    },
    async login(email, password) { check(await db.auth.signInWithPassword({ email, password })); },
    async session() { return !!(await db.auth.getSession()).data.session; },
    async logout() { await db.auth.signOut(); },
    async createRoom(code) {
      const found = check(await db.from('rooms').select('code').eq('code', code).maybeSingle());
      if (found) return;
      const { error } = await db.from('rooms').insert({ code });
      if (error) throw new Error(error.code === '23505' ? 'Dieser Raumcode ist schon vergeben.' : error.message);
    },
    async publish(code, state) {
      check(await db.from('rooms').update({ state, updated_at: new Date().toISOString() }).eq('code', code));
      ping(code, { t: 'state' });
    },
    async putAsset(code, id, data) { check(await db.from('assets').upsert({ room: code, id, data })); },
    async getAsset(code, id, pass) { return check(await db.rpc('get_asset', withPass({ p_room: code, p_id: id }, pass))) || ''; },
    async getState(code, pass) { return check(await db.rpc('get_state', withPass({ p_room: code }, pass))); },
    async send(code, secret, type, payload = {}, pass) {
      check(await db.rpc('send_action', withPass({ p_room: code, p_secret: secret, p_type: type, p_payload: payload }, pass)));
      ping(code, { t: 'action' });
    },
    async fetchActions(code) {
      return check(await db.from('actions').select('id,pid,type,payload').eq('room', code).order('id').limit(200));
    },
    async clearActions(code, ids) { check(await db.from('actions').delete().eq('room', code).in('id', ids)); },
    ping,
    async listen(code, handler) {
      const ch = chan(code);
      handlers[code].push(handler);
      // Nicht ewig warten: ohne Realtime greift das regelmäßige Nachfragen
      await Promise.race([ch.ready, new Promise((r) => setTimeout(r, 4000))]);
    },
  };
}

let instance;
export function getNet() {
  return (instance ||= DEMO ? Promise.resolve(demoNet()) : supabaseNet());
}
