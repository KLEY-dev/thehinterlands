// Cloud-4 browser adapter. The server verifies the same nonce and P-256 proof
// as on Android. The private key never needs to leave this origin's IndexedDB.
window.hlCloud = (() => {
  const utf8 = new TextEncoder();
  const signed = (bytes) => Array.from(new Int8Array(bytes));
  const base64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
  let session;

  async function device() {
    const request = indexedDB.open('hinterlands-cloud', 1);
    const db = await new Promise((resolve, reject) => {
      request.onupgradeneeded = () =>
        request.result.createObjectStore('identity');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    try {
      const candidate = await crypto.subtle.generateKey(
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['sign', 'verify'],
      );
      // Serialize first use across tabs. Do not silently replace an existing identity.
      const keys = await new Promise((resolve, reject) => {
        const tx = db.transaction('identity', 'readwrite');
        const store = tx.objectStore('identity');
        const read = store.get('device');
        read.onsuccess = () => {
          if (!read.result) store.add(candidate, 'device');
        };
        tx.oncomplete = () => resolve(read.result || candidate);
        tx.onabort = () => reject(tx.error);
      });
      const spki = await crypto.subtle.exportKey('spki', keys.publicKey);
      const id = base64(await crypto.subtle.digest('SHA-256', spki));
      return { keys, spki, id };
    } finally {
      db.close();
    }
  }

  // WebCrypto returns two fixed-size unsigned integers; Android uses ASN.1 DER.
  function der(raw) {
    const integer = (bytes) => {
      while (bytes.length > 1 && !bytes[0]) bytes = bytes.subarray(1);
      const pad = bytes[0] & 128 ? [0] : [];
      return [2, bytes.length + pad.length, ...pad, ...bytes];
    };
    const r = integer(raw.subarray(0, 32)),
      s = integer(raw.subarray(32));
    return Uint8Array.of(48, r.length + s.length, ...r, ...s);
  }

  async function answer(link, profile) {
    const nonce = link.nonce;
    link.nonce = null;
    if (nonce?.length !== 32) throw Error('Invalid Cloud challenge');
    const payload = Uint8Array.of(
      ...utf8.encode('Hinterlands:player-login:v2:'),
      ...nonce,
      ...utf8.encode(profile.name),
    );
    const signature = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      link.device.keys.privateKey,
      payload,
    );
    if (link !== session) return;
    link.socket.send(
      'Login\n' +
        JSON.stringify({
          profile,
          publicKey: signed(link.device.spki),
          proof: signed(der(new Uint8Array(signature))),
        }),
    );
  }
  function fail(link, error) {
    if (link !== session || link.closed) return;
    console.warn('Cloud connection closed:', error);
    link.closed = true;
    link.socket?.close();
    link.messages = [''];
  }
  return {
    status: {},
    async refresh() {
      const status = (this.status = {});
      const start = performance.now();
      try {
        const response = await fetch('/health', { cache: 'no-store' });
        if (!response.ok) throw Error('Server unavailable');
        Object.assign(status, await response.json(), {
          ping: Math.max(1, Math.round(performance.now() - start)),
        });
      } catch (error) {
        console.warn('Cloud status unavailable', error);
      }
    },
    async open(password, legacy) {
      this.stop();
      const link = (session = { messages: [] });
      try {
        link.device = await device();
        if (session !== link) return;
        this.identity = link.device.id;
        const url = new URL('/play', location.href);
        url.searchParams.set('balance', '1');
        url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        if (legacy) url.searchParams.set('world', 'legacy');
        const protocols = ['hinterlands.cloud4'];
        if (password)
          protocols.push(
            'password.' +
              base64(utf8.encode(password))
                .replaceAll('+', '-')
                .replaceAll('/', '_')
                .replaceAll('=', ''),
          );
        const ws = (link.socket = new WebSocket(url, protocols));
        ws.onclose = (e) => fail(link, e.reason || e.code);
        ws.onmessage = ({ data }) => {
          if (link !== session || link.closed) return;
          try {
            if (data.startsWith('Login\n'))
              link.nonce = JSON.parse(data.slice(6)).nonce;
            if (link.messages.length >= 8192)
              throw Error('Cloud message backlog');
            link.messages.push(data);
          } catch (error) {
            fail(link, error);
          }
        };
      } catch (error) {
        fail(link, error);
      }
    },
    stop() {
      const old = session;
      session = null;
      old?.socket?.close();
    },
    next() {
      return session?.messages.shift() ?? null;
    },
    send(text) {
      const link = session;
      if (!link || link.closed) return;
      try {
        if (text.startsWith('Login\n')) {
          const { profile } = JSON.parse(text.slice(6));
          if (profile) {
            answer(link, profile).catch((error) => fail(link, error));
            return;
          }
        }
        link.socket.send(text);
      } catch (error) {
        fail(link, error);
      }
    },
  };
})();
