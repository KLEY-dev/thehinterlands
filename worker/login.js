import { createHash, createPublicKey, verify } from 'node:crypto';
import { Buffer } from 'node:buffer';

export function signedBytes(values) {
  if (
    !Array.isArray(values) ||
    !values.every((v) => Number.isInteger(v) && v >= -128 && v <= 127)
  )
    throw Error('Invalid bytes');
  return Buffer.from(values);
}

// Android Signature.sign() returns a DER signature, not a WebCrypto raw pair.
export function authenticate(session, packet) {
  const nonce = session.nonce;
  session.nonce = null;
  const profile = packet.profile;
  const name = profile?.name;
  if (
    !nonce ||
    Date.now() > session.deadline ||
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 48 ||
    /[\x00-\x1f]/.test(name)
  )
    throw Error('Invalid login');
  const der = signedBytes(packet.publicKey),
    proof = signedBytes(packet.proof);
  // A restored login carries the original SPKI, a recovery SPKI and the
  // original device's signature authorizing it. No account lookup by name.
  if (der.length !== 91 && (der.length < 190 || der.length > 254))
    throw Error('Invalid key');
  if (proof.length > 72) throw Error('Invalid signature');
  const root = der.subarray(0, 91);
  let key = publicKey(root);
  if (der.length > 91) {
    const delegate = der.subarray(91, 182);
    const grant = Buffer.concat([
      Buffer.from('Hinterlands:account-recovery:v1:'),
      delegate,
    ]);
    if (!verify('sha256', grant, key, der.subarray(182)))
      throw Error('Invalid recovery grant');
    key = publicKey(delegate);
  }
  const payload = Buffer.concat([
    Buffer.from('Hinterlands:player-login:v2:'),
    nonce,
    Buffer.from(name),
  ]);
  if (!verify('sha256', payload, key, proof)) throw Error('Signature mismatch');
  return createHash('sha256').update(root).digest('base64');
}

function publicKey(der) {
  const key = createPublicKey({ key: der, type: 'spki', format: 'der' });
  if (
    key.asymmetricKeyType !== 'ec' ||
    !key.export({ type: 'spki', format: 'der' }).equals(der)
  )
    throw Error('Invalid EC key');
  return key;
}

// Never forward an untrusted profile object (including its team, id or coordinates).
export function character(input, identity, id, team, pos) {
  const colors = input.colors_customization;
  if (
    !Array.isArray(colors) ||
    colors.length < 7 ||
    colors.length > 64 ||
    !colors.every((n) => (n | 0) === n)
  )
    throw Error('Invalid colors');
  const profile = {
    id,
    device_hashkey: identity,
    name: input.name.trim(),
    team,
    ...pos,
    colors_customization: colors,
    paid_version: false,
  };
  // Cosmetic character counters, never used for authorization or rewards.
  for (const field of ['kills', 'deaths', 'mins_played']) {
    const n = input[field];
    profile[field] = Number.isInteger(n) && n >= 0 && n <= 32767 ? n : 0;
  }
  for (const field of ['hair_sel', 'chest_sel']) {
    const n = input[field] ?? 0;
    if (!Number.isInteger(n) || n < -32768 || n > 32767)
      throw Error('Invalid character');
    profile[field] = n;
  }
  return profile;
}
