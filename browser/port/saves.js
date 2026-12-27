// IndexedDB outside the TeaVM heap. Load the last complete snapshot before
// starting the APK, and never replace it with defaults after a read failure.
(() => {
  const status = document.createElement('div');
  status.setAttribute('role', 'status');
  status.style.cssText =
    'position:fixed;bottom:12px;left:50%;transform:translateX(-50%);background:#101923ea;color:white;font:14px system-ui;border-radius:8px;padding:8px 14px;pointer-events:none;z-index:20;text-align:center';
  let timer;
  function notice(message, persistent = false) {
    clearTimeout(timer);
    status.textContent = message;
    document.body.append(status);
    if (!persistent) timer = setTimeout(() => status.remove(), 2300);
  }

  let waiter;
  function finish(error) {
    if (!waiter) return;
    clearTimeout(waiter.timeout);
    if (error) waiter.reject(error);
    else waiter.resolve(saves.files);
    waiter = null;
  }
  let db,
    revision = 0,
    busy = false,
    blocked = false;
  const saves = (window.hlSaves = {
    files: {},
    extras: {},
    ready: false,
    snapshot() {
      if (!this.ready || blocked || waiter) throw Error('Storage unavailable');
      this.requested = true;
      return new Promise((resolve, reject) => {
        waiter = {
          resolve,
          reject,
          timeout: setTimeout(() => {
            this.requested = false;
            finish(Error('No save confirmation'));
          }, 15000),
        };
      });
    },
    async replace({ files, extras, account }) {
      if (!this.ready || blocked || busy || waiter) throw Error('Storage busy');
      busy = true;
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction('saves', 'readwrite');
          const store = tx.objectStore('saves');
          const read = store.get('revision');
          read.onsuccess = () => {
            if ((read.result ?? 0) !== revision) return tx.abort();
            store.put(files, 'files');
            store.put(extras, 'extras');
            store.put(account, 'account');
            store.put(revision + 1, 'revision');
          };
          tx.onabort = () =>
            reject(tx.error || Error('Another tab saved progress'));
          tx.oncomplete = resolve;
        });
        blocked = true; // Never flush the old TeaVM heap, even during reload.
        hlCloud.stop();
      } finally {
        busy = false;
      }
    },
    paths: [],
    requested: false,
    begin() {
      if (busy || blocked) return false;
      this.pending = Object.create(null);
      this.requested = false;
      return true;
    },
    fail() {
      finish(Error('Save failed'));
      busy = false;
      notice(
        'Could not save. Check browser storage and free disk space, then press Ctrl+S to retry.',
        true,
      );
    },
    commit(manual) {
      const files = this.pending;
      const paths = Object.keys(files);
      if (
        paths.length === this.paths.length &&
        paths.every((p) => files[p] === this.files[p])
      ) {
        if (manual) {
          finish();
          notice('No unsaved changes');
        }
        return;
      }
      busy = true;
      try {
        const tx = db.transaction('saves', 'readwrite');
        const store = tx.objectStore('saves');
        // Compare and write in one transaction so an older tab cannot clobber a newer save.
        const read = store.get('revision');
        read.onsuccess = () => {
          if ((read.result ?? 0) !== revision) {
            finish(Error('Another tab saved progress'));
            blocked = true;
            tx.abort();
            return;
          }
          store.put(files, 'files');
          store.put(revision + 1, 'revision');
        };
        tx.onabort = () => {
          if (blocked)
            notice(
              'Another tab saved progress. Close this tab and reopen the game to load it.',
              true,
            );
          else this.fail();
        };
        tx.oncomplete = () => {
          revision++;
          this.files = files;
          if (manual) finish();
          this.paths = paths;
          busy = false;
          notice('Saved on this device');
        };
      } catch {
        this.fail();
      }
    },
  });
  window.startHinterlands = () => {
    if (location.search === '?parity') return main();
    const unavailable = () =>
      notice(
        'Could not load local saves. Allow browser storage and reload. Existing saves have not been replaced.',
        true,
      );
    try {
      const open = indexedDB.open('hinterlands-offline', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('saves');
      open.onerror = open.onblocked = unavailable;
      open.onsuccess = () => {
        db = open.result;
        db.onversionchange = () => db.close();
        const tx = db.transaction('saves');
        const store = tx.objectStore('saves');
        const data = store.get('files');
        const extras = store.get('extras');
        const account = store.get('account');
        const version = store.get('revision');
        tx.onabort = unavailable;
        tx.oncomplete = () => {
          revision = version.result ?? 0;
          saves.files = data.result ?? {};
          saves.account = account.result;
          saves.extras = extras.result ?? {};
          saves.paths = Object.keys(saves.files);
          if (
            (revision && !data.result) ||
            saves.paths.some(
              (p) =>
                p.includes('\\') ||
                p.split('/').some((s) => !s || s === '.' || s === '..') ||
                typeof saves.files[p] !== 'string',
            )
          )
            return unavailable();
          window.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') {
              e.preventDefault();
              if (!blocked) saves.requested = true;
            }
          });
          saves.ready = true;
          main();
        };
      };
    } catch {
      unavailable();
    }
  };
})();
