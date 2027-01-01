// Fragen und Spielstand bleiben im Browser des Moderators (IndexedDB, damit auch Bilder passen)
const open = new Promise((resolve, reject) => {
  const req = indexedDB.open('gameshow', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('kv');
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

const run = (mode, fn) => open.then((idb) => new Promise((resolve, reject) => {
  const tx = idb.transaction('kv', mode);
  const req = fn(tx.objectStore('kv'));
  tx.oncomplete = () => resolve(req.result);
  tx.onerror = () => reject(tx.error);
}));

export const db = {
  get: (key) => run('readonly', (st) => st.get(key)),
  set: (key, value) => run('readwrite', (st) => st.put(value, key)),
};
