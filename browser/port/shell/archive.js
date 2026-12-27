// Android Archive.java v1. Authenticate every block (including the empty end
// record) and validate the recovery key before handing anything to IndexedDB.
window.hlArchive = (() => {
  const magic = 0x484c4201,
    chunk = 65536,
    limit = 128 * 1024 * 1024;
  const check = (ok) => {
    if (!ok) throw Error('Invalid or incomplete backup');
  };
  const view = (bytes) =>
    new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  function number(n) {
    const bytes = new Uint8Array(4);
    view(bytes).setUint32(0, n);
    return bytes;
  }
  async function cipher(password, salt) {
    check(password.length >= 12);
    const subtle = crypto.subtle;
    const material = await subtle.importKey(
      'raw',
      new TextEncoder().encode(password),
      'PBKDF2',
      false,
      ['deriveKey'],
    );
    const key = await subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-1', iterations: 1300000, salt },
      material,
      { name: 'AES-GCM', length: 128 },
      false,
      ['encrypt', 'decrypt'],
    );
    let index = 0;
    return async (mode, data) => {
      const iv = new Uint8Array(12);
      iv.set(number(magic));
      view(iv).setBigUint64(4, BigInt(index++));
      return new Uint8Array(
        await subtle[mode]({ name: 'AES-GCM', iv }, key, data),
      );
    };
  }
  // DataOutputStream.writeUTF encodes UTF-16 code units (including each
  // surrogate separately). NUL isn't legal in an archive path.
  function encode(path) {
    const bytes = [];
    for (let i = 0; i < path.length; i++) {
      const n = path.charCodeAt(i);
      if (n < 128) bytes.push(n);
      else if (n < 2048) bytes.push(192 | (n >> 6), 128 | (n & 63));
      else bytes.push(224 | (n >> 12), 128 | ((n >> 6) & 63), 128 | (n & 63));
    }
    return bytes;
  }
  function decode(bytes) {
    let path = '',
      at = 0;
    function next() {
      const b = bytes[at++];
      check((b & 192) === 128);
      return b & 63;
    }
    while (at < bytes.length) {
      let b = bytes[at++];
      if (b >= 128) {
        check(b >= 194 && b < 240);
        if (b < 224) b = ((b & 31) << 6) | next();
        else {
          b = ((b & 15) << 12) | (next() << 6) | next();
          check(b >= 2048);
        }
      }
      path += String.fromCharCode(b);
    }
    return path;
  }
  function validator() {
    const names = new Set(),
      dirs = new Set();
    let total = 0;
    return (path, size) => {
      const parts = path.split('/');
      check(
        path.length <= 2048 &&
          !/[\\\0]/.test(path) &&
          parts.length >= 2 &&
          parts.length <= 32 &&
          parts.every((p) => p && p !== '.' && p !== '..'),
      );
      check(
        ['saves', 'legacy'].includes(parts[0]) ||
          path === 'settings/prefs.json' ||
          /^prefs\/(?:\.ackmi_the_hinterlands|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\.xml$/.test(
            path,
          ),
      );
      check(
        names.size < 50000 &&
          !names.has(path) &&
          !dirs.has(path) &&
          size >= 0 &&
          (total += size) <= limit,
      );
      names.add(path);
      while (parts.length > 1) {
        parts.pop();
        const dir = parts.join('/');
        check(!names.has(dir));
        dirs.add(dir);
      }
    };
  }
  async function write(password, files, extras) {
    const salt = crypto.getRandomValues(new Uint8Array(32));
    const crypt = await cipher(password, salt),
      validate = validator();
    const parts = [number(magic), salt];
    async function put(data) {
      const block = await crypt('encrypt', data);
      parts.push(number(block.length), block);
    }
    const account = await hlCloud.issue();
    await hlCloud.recovery(account);
    await put(account);
    for (const [path, data] of [
      ...Object.entries(extras),
      ...Object.entries(files).map(([p, v]) => ['saves/' + p, v]),
    ]) {
      const bytes =
        typeof data === 'string'
          ? Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
          : data;
      validate(path, bytes.length);
      const name = encode(path),
        header = new Uint8Array(name.length + 10);
      view(header).setUint16(0, name.length);
      header.set(name, 2);
      view(header).setBigUint64(2 + name.length, BigInt(bytes.length));
      await put(header);
      for (let i = 0; i < bytes.length; i += chunk)
        await put(bytes.subarray(i, i + chunk));
    }
    await put(new Uint8Array());
    const blob = new Blob(parts, { type: 'application/octet-stream' });
    check(blob.size <= limit);
    return blob;
  }
  async function read(password, file) {
    check(file.size <= limit);
    const bytes = new Uint8Array(await file.arrayBuffer());
    check(bytes.length >= 36 && view(bytes).getUint32(0) === magic);
    const crypt = await cipher(password, bytes.slice(4, 36)),
      validate = validator();
    let at = 36;
    function get(max) {
      const n = view(bytes).getUint32(at);
      at += 4;
      check(n >= 16 && n <= max + 16 && at + n <= bytes.length);
      return crypt('decrypt', bytes.subarray(at, (at += n)));
    }
    const account = await get(1024);
    await hlCloud.recovery(account);
    const files = Object.create(null),
      extras = Object.create(null);
    for (;;) {
      const header = await get(8192);
      if (!header.length) break;
      const len = view(header).getUint16(0);
      check(header.length === len + 10);
      const path = decode(header.subarray(2, len + 2));
      const size = Number(view(header).getBigUint64(2 + len));
      validate(path, size);
      const data = new Uint8Array(size);
      for (let i = 0; i < size; i += chunk) {
        const n = Math.min(chunk, size - i),
          block = await get(n);
        check(block.length === n);
        data.set(block, i);
      }
      if (path.startsWith('saves/') && !path.startsWith('saves/mm_world/')) {
        let text = '';
        for (let i = 0; i < size; i += 8192)
          text += String.fromCharCode(...data.subarray(i, i + 8192));
        files[path.slice(6)] = btoa(text);
      } else extras[path] = data;
    }
    check(at === bytes.length);
    return { files, extras, account };
  }
  return { write, read };
})();
