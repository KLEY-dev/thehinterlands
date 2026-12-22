// Keep the non-exportable signing key in this browser, not on the Worker.
export async function identity() {
  const keys = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign', 'verify'],
  );
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('hinterlands', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('account');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result,
        tx = db.transaction('account', 'readwrite'),
        store = tx.objectStore('account'),
        req = store.get('key');
      req.onsuccess = () => {
        if (!req.result) store.put(keys, 'key');
      };
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => resolve(req.result || keys);
      db.close();
    };
  });
}
// Convert WebCrypto's raw P-256 (r,s) into the positive DER integers
// expected by the same verifier that handles Android Signature.sign().
function integer(bytes) {
  let i = 0;
  while (i < 31 && !bytes[i]) i++;
  const n = Array.from(bytes.slice(i));
  if (n[0] & 128) n.unshift(0);
  return [2, n.length, ...n];
}
export async function login(keys, name, nonce) {
  const utf8 = new TextEncoder(),
    data = new Uint8Array([
      ...utf8.encode('Hinterlands:player-login:v2:'),
      ...nonce,
      ...utf8.encode(name),
    ]);
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      keys.privateKey,
      data,
    ),
  );
  const seq = [...integer(sig.slice(0, 32)), ...integer(sig.slice(32))];
  return {
    profile: { name, colors_customization: [-1, -1, -1, -1, -1, -1, -1] },
    publicKey: Array.from(
      new Int8Array(await crypto.subtle.exportKey('spki', keys.publicKey)),
    ),
    proof: Array.from(new Int8Array([48, seq.length, ...seq])),
  };
}
export function protocols(password) {
  const p = ['cloud-4'];
  if (password)
    p.push(
      'pw.' +
        btoa(String.fromCharCode(...new TextEncoder().encode(password)))
          .replaceAll('+', '-')
          .replaceAll('/', '_')
          .replace(/=+$/, ''),
    );
  return p;
}
