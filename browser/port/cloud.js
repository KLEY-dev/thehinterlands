// Cloud-4 browser adapter. The server verifies the same nonce and P-256 proof
// as on Android. The device root private key never leaves this origin's IndexedDB.
window.hlCloud = (() => {
  const utf8 = new TextEncoder();
  const signed = (bytes) => Array.from(new Int8Array(bytes));
  const base64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
  let session;

  async function device() {
    if (hlSaves.account) return recovery(hlSaves.account);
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

  // Recovery.java: the root authorizes one portable key; a restored client
  // reuses that grant instead of extending the chain or changing account IDs.
  const curve = { name: 'ECDSA', namedCurve: 'P-256' };
  const algorithm = { name: 'ECDSA', hash: 'SHA-256' };
  const label = utf8.encode('Hinterlands:account-recovery:v1:');
  const subtle = crypto.subtle;
  function check(ok) {
    if (!ok) throw Error('Invalid recovery login');
  }
  function rawSignature(bytes) {
    const raw = new Uint8Array(64);
    let at = 2;
    for (const end of [32, 64]) {
      check(bytes[at++] === 2);
      const length = bytes[at++];
      check(length > 0 && length <= 33 && at + length <= bytes.length);
      const start = at + (length === 33 ? 1 : 0);
      at += length;
      raw.set(bytes.subarray(start, at), end - (at - start));
    }
    const canonical = der(raw);
    check(
      canonical.length === bytes.length &&
        canonical.every((v, i) => bytes[i] === v),
    );
    return raw;
  }
  async function recovery(account) {
    const size = account[0];
    check(
      size >= 190 &&
        size <= 254 &&
        size + 1 < account.length &&
        account.length <= 1024,
    );
    const chain = account.slice(1, 1 + size);
    const root = chain.slice(0, 91),
      delegate = chain.slice(91, 182);
    const decode = async (bytes) => {
      const key = await subtle.importKey('spki', bytes, curve, true, [
        'verify',
      ]);
      const canonical = new Uint8Array(await subtle.exportKey('spki', key));
      check(
        canonical.length === 91 && canonical.every((v, i) => v === bytes[i]),
      );
      return key;
    };
    check(
      await subtle.verify(
        algorithm,
        await decode(root),
        rawSignature(chain.slice(182)),
        Uint8Array.of(...label, ...delegate),
      ),
    );
    const privateKey = await subtle.importKey(
      'pkcs8',
      account.slice(size + 1),
      curve,
      false,
      ['sign'],
    );
    const test = await subtle.sign(algorithm, privateKey, label);
    check(await subtle.verify(algorithm, await decode(delegate), test, label));
    return {
      keys: { privateKey },
      spki: chain.buffer,
      id: base64(await subtle.digest('SHA-256', root)),
    };
  }
  async function issue() {
    if (hlSaves.account) return hlSaves.account;
    const root = await device();
    const pair = await subtle.generateKey(curve, true, ['sign', 'verify']);
    const delegate = new Uint8Array(
      await subtle.exportKey('spki', pair.publicKey),
    );
    const signature = await subtle.sign(
      algorithm,
      root.keys.privateKey,
      Uint8Array.of(...label, ...delegate),
    );
    const secret = await subtle.exportKey('pkcs8', pair.privateKey);
    const chain = Uint8Array.of(
      ...new Uint8Array(root.spki),
      ...delegate,
      ...der(new Uint8Array(signature)),
    );
    return Uint8Array.of(chain.length, ...chain, ...new Uint8Array(secret));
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
    recovery,
    issue,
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
