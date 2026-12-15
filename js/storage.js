/* storage.js – IndexedDB wrapper (projects + small meta store) */
(function () {
  'use strict';
  const SHC = (window.SHC = window.SHC || {});
  const DB_NAME = 'shc-db', DB_VERSION = 1;
  let dbPromise = null;

  function open() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        if (!window.indexedDB) return reject(new Error('IndexedDB is not supported'));
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }

  // Run one request inside a transaction; resolves when the transaction completes.
  function run(store, mode, fn) {
    return open().then(db => new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = tx.onabort = () => reject(tx.error);
    }));
  }

  SHC.storage = {
    getProject:    id => run('projects', 'readonly',  s => s.get(id)),
    saveProject:   p  => run('projects', 'readwrite', s => s.put(p)),
    deleteProject: id => run('projects', 'readwrite', s => s.delete(id)),
    listProjects:  () => run('projects', 'readonly',  s => s.getAll()),
    getMeta:  key => run('meta', 'readonly', s => s.get(key)).then(r => (r ? r.value : null)),
    setMeta: (key, value) => run('meta', 'readwrite', s => s.put({ key, value }))
  };
})();