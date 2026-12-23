/**
 * Web Push, as the standards write it, with nothing but Node's own crypto: the message is encrypted for one browser
 * (RFC 8291, `aes128gcm` of RFC 8188), and the office shows the push service that it is the one the person allowed
 * (VAPID, RFC 8292). The push services of the browsers are free and need no account.
 */
import crypto from 'node:crypto';

const b64u = (b: Buffer): string => b.toString('base64url');
const un = (s: string): Buffer => Buffer.from(s, 'base64url');

/** What a browser hands over when a person allows notifications. */
export interface PushTarget {
  endpoint: string;
  /** The browser's public key (P-256, uncompressed) and the secret it made with it. */
  p256dh: string;
  auth: string;
}

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

/**
 * The push services of the browsers there are. The address comes from the browser of whoever is signed in, and the
 * office then sends requests to it: any other address (one inside the office's own network, say) is refused.
 */
const SERVICES = [/^([a-z0-9-]+\.)*push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/];

/** The target as it may be kept, or the reason it may not. */
export function pushTarget(given: unknown): PushTarget {
  const s = (given ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  let url: URL | null = null;
  try {
    url = new URL(String(s.endpoint ?? ''));
  } catch {
    /* said below */
  }
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password || url.href.length > 1500 || !SERVICES.some((re) => re.test(url.hostname))) throw new Error('This browser gave an address for notifications that the office does not know.');
  const p256dh = un(String(s.keys?.p256dh ?? ''));
  const auth = un(String(s.keys?.auth ?? ''));
  if (p256dh.length !== 65 || p256dh[0] !== 4 || auth.length !== 16) throw new Error('This browser gave no usable keys for notifications.');
  try {
    // (A point that is not on the curve is found out here, not when the first message is sent.)
    const probe = crypto.createECDH('prime256v1');
    probe.generateKeys();
    probe.computeSecret(p256dh);
  } catch {
    throw new Error('This browser gave no usable keys for notifications.');
  }
  return { endpoint: url.href, p256dh: b64u(p256dh), auth: b64u(auth) };
}

export function vapidKeys(): VapidKeys {
  const e = crypto.createECDH('prime256v1');
  const pub = e.generateKeys();
  return { publicKey: b64u(pub), privateKey: b64u(pad32(e.getPrivateKey())) };
}

/** (Node leaves out leading zeros of a private key.) */
const pad32 = (b: Buffer): Buffer => (b.length >= 32 ? b : Buffer.concat([Buffer.alloc(32 - b.length), b]));

const hkdf = (salt: Buffer, ikm: Buffer, info: Buffer, length: number): Buffer => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, length));

/** The message for one browser. `with`: the one-time key and salt, given only by the test that checks RFC 8291's example. */
export function encrypt(target: Pick<PushTarget, 'p256dh' | 'auth'>, text: string, given?: { privateKey: string; salt: string }): Buffer {
  const theirs = un(target.p256dh);
  const once = crypto.createECDH('prime256v1');
  if (given) once.setPrivateKey(un(given.privateKey));
  else once.generateKeys();
  const ours = once.getPublicKey();
  const salt = given ? un(given.salt) : crypto.randomBytes(16);
  const ikm = hkdf(un(target.auth), once.computeSecret(theirs), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, ours]), 32);
  const key = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const cipher = crypto.createCipheriv('aes-128-gcm', key, nonce);
  // (One record; 2 marks the last one.)
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(text, 'utf8'), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const head = Buffer.alloc(21);
  salt.copy(head, 0);
  head.writeUInt32BE(4096, 16);
  head[20] = ours.length;
  return Buffer.concat([head, ours, body]);
}

/** The header that says who sends it, good for half a day. No address of ours is in it: the services only want one to be there. */
export function vapidHeader(endpoint: string, keys: VapidKeys, now = Date.now()): string {
  const pub = un(keys.publicKey);
  const key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: keys.privateKey, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) } });
  const part = (o: unknown) => b64u(Buffer.from(JSON.stringify(o)));
  const said = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: 'mailto:webpush@example.com' })}`;
  const sig = crypto.sign('sha256', Buffer.from(said), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${said}.${b64u(sig)}, k=${keys.publicKey}`;
}

/** `gone`: the browser took the permission back, or the app was removed from the phone — the target is of no more use. */
export type PushOutcome = 'sent' | 'gone' | 'failed';

/** `via`: another server in place of the push service (tests). */
export async function sendPush(target: PushTarget, keys: VapidKeys, text: string, o: { ttlSeconds: number; topic: string; via?: string }): Promise<{ outcome: PushOutcome; status: number }> {
  const at = new URL(target.endpoint);
  const r = await fetch(o.via ? `${o.via}${at.pathname}` : at.href, {
    method: 'POST',
    // (A push service does not send elsewhere; following would let an answer choose where the office goes.)
    redirect: 'manual',
    headers: { authorization: vapidHeader(target.endpoint, keys), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: String(o.ttlSeconds), urgency: 'high', topic: o.topic },
    body: new Uint8Array(encrypt(target, text)),
    signal: AbortSignal.timeout(15_000),
  });
  await r.body?.cancel().catch(() => undefined);
  return { outcome: r.ok ? 'sent' : r.status === 404 || r.status === 410 ? 'gone' : 'failed', status: r.status };
}
