import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftKey, readDraft, writeDraft } from '../src/lib/draft.ts';

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}

test('a draft belongs to one office, one writer and one recipient: switching never carries it over', () => {
  const at = memory();
  const toAna = draftKey('https://a.example', 'owner', 'emp-ana');
  writeDraft(toAna, 'Please look at the invoices', at);
  assert.equal(readDraft(toAna, at), 'Please look at the invoices');
  assert.equal(readDraft(draftKey('https://a.example', 'owner', 'emp-ben'), at), '', 'another recipient');
  assert.equal(readDraft(draftKey('https://a.example', 'member-2', 'emp-ana'), at), '', 'another person writing');
  assert.equal(readDraft(draftKey('https://b.example', 'owner', 'emp-ana'), at), '', 'another office');
  assert.equal(readDraft(draftKey('https://a.example', 'owner', 'emp-ana', 'task-1'), at), '', 'on a task it is the task\'s own');
  writeDraft(toAna, '', at);
  assert.equal(at.m.size, 0, 'sent or emptied: nothing kept');
});
