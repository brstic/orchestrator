/** Colleagues remembered in the office (`memorials.ts`, docs/MEMORIAL.md): kept, one per member, with a real picture only. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MEMORIAL_LIMITS } from '@orchestrator/contracts';
import { Memorials, cleanWords, photoType } from '../src/memorials.ts';

function memStore() {
  const kv = new Map<string, unknown>();
  return { kvGet: <T>(k: string, f: T) => (kv.has(k) ? (kv.get(k) as T) : f), kvSet: (k: string, v: unknown) => void kv.set(k, structuredClone(v)) } as any;
}
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100)]);

test('one memorial per member, kept across a restart, every change told', () => {
  const store = memStore();
  const told: number[] = [];
  const a = new Memorials(store, (l) => told.push(l.length));
  const m = a.add({ id: 'g1', name: 'Dana' }, '', 'owner');
  assert.equal(m.words, 'Forever in our hearts');
  assert.equal(a.add({ id: 'g1', name: 'Dana' }, 'We miss you', 'owner').id, m.id, 'a second one for the same member changes the first');
  assert.equal(a.all().length, 1);
  assert.equal(new Memorials(store, () => undefined).all()[0]!.words, 'We miss you');
  a.setPhoto(m.id, JPEG);
  assert.equal(a.get(m.id).photo, 1);
  assert.equal(a.photo(m.id)!.type, 'image/jpeg');
  a.remove(m.id);
  assert.equal(a.all().length, 0);
  assert.deepEqual(told, [1, 1, 1, 0]);
});

test('only a real picture, not too large; words are one plain line', () => {
  const a = new Memorials(memStore(), () => undefined);
  const m = a.add({ id: 'g1', name: 'Dana' }, 'x', 'owner');
  assert.throws(() => a.setPhoto(m.id, Buffer.from('<svg onload=alert(1)>')), /not a picture/);
  assert.throws(() => a.setPhoto(m.id, Buffer.concat([JPEG, Buffer.alloc(MEMORIAL_LIMITS.photoBytes)])), /too large/);
  assert.equal(photoType(Buffer.from('RIFF0000WEBPVP8 ')), 'image/webp');
  assert.equal(cleanWords('  Bye\n‮friend  '), 'Bye friend');
  assert.equal(cleanWords('x'.repeat(500)).length, MEMORIAL_LIMITS.wordsChars);
  assert.throws(() => a.get('nope'), /no such memorial/);
});

test('somebody who was never a member is remembered by their name alone: one per name, a name that is only a name', () => {
  const a = new Memorials(memStore(), () => undefined);
  const m = a.add({ id: null, name: '  Ana  ' }, '', 'owner');
  assert.equal(m.memberId, null);
  assert.equal(m.name, 'Ana');
  assert.equal(a.add({ id: null, name: 'ana' }, 'Rest well', 'owner').id, m.id, 'the same name again changes the first');
  assert.equal(a.add({ id: null, name: 'Iva' }, '', 'owner').memberId, null);
  assert.equal(a.all().length, 2);
  assert.throws(() => a.add({ id: null, name: '  ‏ ' }, '', 'owner'), /name/);
  assert.equal(a.add({ id: null, name: 'x'.repeat(200) }, '', 'owner').name.length, 40);
});
