/** Web Push as the standards write it (`web-push.ts`): the example of RFC 8291, who sends it, and where the office will not send. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { encrypt, pushTarget, vapidHeader, vapidKeys } from '../src/web-push.ts';

const P256DH = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const AUTH = 'BTBZMqHH6r4Tts7J_aSIgg';

test('the example of RFC 8291, appendix A, byte for byte', () => {
  const out = encrypt({ p256dh: P256DH, auth: AUTH }, 'When I grow up, I want to be a watermelon', { privateKey: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', salt: 'DGv6ra1nlYgDCS1FRnbzlw' });
  assert.equal(out.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('who sends it: signed with the key the browser was given, for that push service, and no address of ours in it', () => {
  const keys = vapidKeys();
  const now = Date.parse('2026-12-23T08:00:00Z');
  const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(vapidHeader('https://web.push.apple.com/abc', keys, now))!;
  assert.equal(k, keys.publicKey);
  const [h, p, s] = jwt!.split('.');
  const pub = Buffer.from(keys.publicKey, 'base64url');
  const key = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } });
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s!, 'base64url')));
  const claims = JSON.parse(Buffer.from(p!, 'base64url').toString());
  assert.equal(claims.aud, 'https://web.push.apple.com');
  assert.ok(claims.exp * 1000 > now && claims.exp * 1000 <= now + 24 * 3600_000);
  assert.equal(claims.sub, 'mailto:webpush@example.com');
});

test('only the push services of browsers: no address inside the network, no other port, no odd keys', () => {
  const keys = { p256dh: P256DH, auth: AUTH };
  for (const ok of ['https://web.push.apple.com/QABC', 'https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-db5p.notify.windows.com/w/?token=x']) assert.equal(pushTarget({ endpoint: ok, keys }).endpoint, ok);
  for (const no of ['http://web.push.apple.com/x', 'https://127.0.0.1/x', 'https://web.push.apple.com:8443/x', 'https://web.push.apple.com.example.net/x', 'https://evilpush.apple.com.example/x', 'https://a:b@web.push.apple.com/x', 'https://example.com/x', '', null]) assert.throws(() => pushTarget({ endpoint: no, keys }), /does not know/, String(no));
  assert.throws(() => pushTarget({ endpoint: 'https://web.push.apple.com/x', keys: { p256dh: 'AAAA', auth: AUTH } }), /no usable keys/);
  const off = Buffer.from(P256DH, 'base64url');
  off[64] = off[64]! ^ 1;
  assert.throws(() => pushTarget({ endpoint: 'https://web.push.apple.com/x', keys: { p256dh: off.toString('base64url'), auth: AUTH } }), /no usable keys/);
  assert.throws(() => pushTarget({ endpoint: 'https://web.push.apple.com/x' }), /no usable keys/);
});
