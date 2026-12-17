import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Host, Message } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';
import { BREAK_CHATS_PER_HOUR, BREAK_LINES, chatLineOf, type SaidLine } from '../src/office-chat.ts';
import { messagePrompt } from '../src/prompts.ts';

/**
 * Employees in the office chat (docs/OFFICE-CHAT.md; the owner, 2026-12-13: "when agents are away from their desks,
 * resting, and I am near one and ask it something, let it answer and talk with me" — "and among themselves too").
 */
const link: AgentLink = { rpc: async () => ({ ok: true }) as any, isOnline: () => true, respondHook: () => false, disconnect: () => undefined };
let eng: Engine;
let said: SaidLine[];
const id: Record<string, string> = {};

const session = (employeeId: string, activity = 'idle', status = 'running') =>
  eng.core.put('session', { id: `s-${employeeId}`, employeeId, hostId: eng.core.employees.require(employeeId).hostId, status, activity, runtime: 'interactive_cli', startedAt: new Date().toISOString() } as any);
const office = (to: string) => eng.core.messages.filter((m) => m.toEmployeeId === id[to] && m.channel === 'office');
/** The employee's turn in that conversation ended with these words. */
const ends = (who: string, m: Message, words: string) => eng.core.bus.emit('event', { type: 'agent.turn_finished', employeeId: id[who], data: { turnParty: eng.comms.partyOfMessage(m), lastMessage: words } } as any);

beforeEach(async () => {
  eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  const host: Host = { id: 'box', name: 'box', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true };
  eng.core.put('host', host);
  eng.core.put('host', { ...host, id: 'pc', name: "Ana's computer", local: false, memberId: 'g-ana', memberName: 'Ana' } as Host);
  id.Ava = eng.employees.create({ name: 'Ava', roleKey: 'backend', hostId: 'box', workingDir: '/tmp/ava' }).id;
  id.Bo = eng.employees.create({ name: 'Bo', roleKey: 'frontend', hostId: 'box', workingDir: '/tmp/bo' }).id;
  id.Cy = eng.employees.create({ name: 'Cy', roleKey: 'qa', hostId: 'box', workingDir: '/tmp/cy' }).id;
  id.Mil = eng.employees.create({ name: 'Mil', roleKey: 'backend', hostId: 'pc', workingDir: '/tmp/mil' }).id;
  for (const n of ['Ava', 'Bo', 'Cy', 'Mil']) session(id[n]!);
  said = [];
  eng.officeChat.onSaid = (l) => said.push(l);
});

test('a person speaks near an employee away from their desk: it is told so, and what its turn ends with is said in the chat', () => {
  const told = eng.officeChat.heard({ name: 'Root', owner: true, boss: true }, 'Kako ide sa loginom?', [id.Ava!]);
  assert.deepEqual(told, [id.Ava]);
  const m = office('Ava').at(-1)!;
  assert.equal(m.said ?? m.body, 'Kako ide sa loginom?');
  assert.equal(eng.comms.partyOfMessage(m), `office:${m.chat}`, 'its turn is that conversation\'s');
  const prompt = messagePrompt(m, undefined);
  assert.match(prompt, /Out loud in the office, the boss says to you .*"Kako ide sa loginom\?"/);
  assert.match(prompt, /said out loud .* NO_REPLY/);
  ends('Ava', m, '**Dobro!** Login je gotov, ostali su testovi.');
  assert.deepEqual(said.map((l) => [l.name, l.text]), [['Ava', 'Dobro! Login je gotov, ostali su testovi.']]);
  assert.ok(eng.officeChat.chatting().includes(id.Ava!), 'in a chat: it stays where it is');
  // A turn that was not the chat's says nothing in it.
  eng.core.bus.emit('event', { type: 'agent.turn_finished', employeeId: id.Ava, data: { turnParty: null, lastMessage: 'Task done.' } } as any);
  assert.equal(said.length, 1);
});

test('NO_REPLY, an employee without a session, and too much at once: nothing is said', () => {
  eng.officeChat.heard({ name: 'Vera', owner: false, boss: false }, 'Not for you.', [id.Ava!]);
  ends('Ava', office('Ava').at(-1)!, 'NO_REPLY');
  assert.equal(said.length, 0);
  assert.match(office('Ava').at(-1)!.from.name, /Vera \(a colleague .*not the boss\)/);
  session(id.Bo!, 'idle', 'ended');
  assert.deepEqual(eng.officeChat.heard({ name: 'Root', owner: true, boss: true }, 'Hi', [id.Bo!]), []);
  const now = Date.now();
  let n = 0;
  for (let i = 0; i < 20; i++) n += eng.officeChat.heard({ name: 'Root', owner: true, boss: true }, `line ${i}`, [id.Cy!], now + i).length;
  assert.equal(n, 12, 'at most twelve lines in ten minutes to one employee');
});

test('two on a break talk by turns, each line handed to the other, and the talk ends after eight lines', () => {
  assert.equal(eng.officeChat.breakChat(id.Ava!, id.Bo!), true);
  let m = office('Ava').at(-1)!;
  assert.equal(m.kind, 'system');
  assert.match(messagePrompt(m, undefined), /standing next to Bo \(frontend\)\. Talk with them out loud, as colleagues do over coffee: this is where you learn from each other.*\n\(If your colleague told you something you did not know.*record_lesson/);
  const order = ['Ava', 'Bo'];
  for (let i = 0; i < BREAK_LINES; i++) {
    const who = order[i % 2]!;
    m = office(who).at(-1)!;
    ends(who, m, `line ${i + 1} from ${who}`);
    const other = order[(i + 1) % 2]!;
    if (i < BREAK_LINES - 1) {
      const next = office(other).at(-1)!;
      assert.equal(next.said ?? next.body.split('\n')[0], `line ${i + 1} from ${who}`);
      assert.match(messagePrompt(next, undefined), new RegExp(`${who}, standing next to you, says to you out loud`));
      if (i === BREAK_LINES - 2) assert.match(next.body, /last line/);
    }
  }
  assert.equal(said.length, BREAK_LINES);
  assert.equal(office('Ava').length + office('Bo').length, BREAK_LINES, 'nothing more is handed on after the last line');
  // The same two not again soon.
  assert.equal(eng.officeChat.breakChat(id.Bo!, id.Ava!), false);
});

test('a break chat is refused when switched off, busy, mixed with a member\'s own, or too many this hour', () => {
  eng.core.updateSettings({ breakChat: false });
  assert.equal(eng.officeChat.breakChat(id.Ava!, id.Bo!), false);
  eng.core.updateSettings({ breakChat: true });
  session(id.Bo!, 'thinking');
  assert.equal(eng.officeChat.breakChat(id.Ava!, id.Bo!), false, 'only two who are idle');
  session(id.Bo!);
  assert.equal(eng.officeChat.breakChat(id.Ava!, id.Mil!), false, 'what is said in a member\'s room is theirs');
  const t = Date.now();
  const pairs: Array<[string, string]> = [['Ava', 'Bo'], ['Ava', 'Cy'], ['Bo', 'Cy']];
  let begun = 0;
  for (let i = 0; i < 30; i++) {
    const [a, b] = pairs[i % 3]!;
    // (Far enough apart that neither the pair's rest nor a talk still going stops it: only the hour's limit.)
    if (eng.officeChat.breakChat(id[a]!, id[b]!, t + i * 25 * 60_000)) begun++;
  }
  assert.ok(begun > 0);
  let inHour = 0;
  for (let i = 0; i < 30; i++) if (eng.officeChat.breakChat(id.Ava!, id.Cy!, t + 3 * 3600_000 + i * 1000)) inHour++;
  assert.ok(inHour <= BREAK_CHATS_PER_HOUR);
});

test('what is said is one plain line', () => {
  assert.equal(chatLineOf('  # Hi\n\n- **all** good  '), 'Hi - all good');
  assert.equal(chatLineOf('NO_REPLY'), null);
  assert.equal(chatLineOf('x'.repeat(400))!.length, 298);
});

test('three stand near: only the one spoken to answers — named, else looked at, else the one talked with, else the nearest; "all of you" is everyone (the owner, 2026-12-17: "not all of them in one voice")', () => {
  const near = [id.Ava!, id.Bo!, id.Cy!]; // nearest first
  const root = { id: 'owner', name: 'Root', owner: true, boss: true };
  assert.deepEqual(eng.officeChat.heard(root, 'Kako si?', near), [id.Ava], 'nobody named or looked at: the nearest');
  assert.deepEqual(eng.officeChat.heard(root, 'A ti?', near, Date.now(), id.Cy), [id.Cy], 'the one looked at');
  assert.deepEqual(eng.officeChat.heard(root, 'Bo, jel gotov login?', near, Date.now(), id.Cy), [id.Bo], 'named wins over looked at');
  assert.deepEqual(eng.officeChat.heard(root, 'Bone, šta radiš?', near), [id.Bo], 'a Serbian vocative is the name too');
  assert.deepEqual(eng.officeChat.heard(root, 'Ajde, kako ide?', near), [id.Bo], 'nobody named or looked at: the one just talked with goes on');
  assert.deepEqual(eng.officeChat.heard(root, 'Ava i Cy, dođite', near), [id.Ava, id.Cy], 'two named, both');
  assert.deepEqual(eng.officeChat.heard(root, 'Dobro jutro svima!', near), near, '"svima": everyone near');
  assert.deepEqual(eng.officeChat.heard(root, 'Hey everyone', near), near);
});

test("what employees say among themselves is marked so: the chat keeps it in a channel of its own, apart from people's conversations (the owner, 2026-12-17: \"a channel of their own, as in WoW\")", () => {
  // A person speaks: the answer is the people's.
  eng.officeChat.heard({ name: 'Root', owner: true, boss: true }, 'Kako ide?', [id.Ava!]);
  ends('Ava', office('Ava').at(-1)!, 'Dobro.');
  // Two on a break: among themselves.
  eng.officeChat.breakChat(id.Bo!, id.Cy!);
  ends('Bo', office('Bo').at(-1)!, 'Coffee?');
  // Free time, said where it is: among themselves.
  eng.officeChat.tell(eng.core.employees.require(id.Cy!), 'You have no work right now…');
  ends('Cy', office('Cy').at(-1)!, 'Anyone up for darts?');
  // Free time, gone up to a person: the people's.
  const ava = eng.core.employees.require(id.Ava!);
  eng.officeChat.tell(ava, 'You have no work right now…');
  eng.core.put('employee', { ...ava, doing: { kind: 'person', targetId: 'root', targetName: 'Root', since: new Date().toISOString() } });
  ends('Ava', office('Ava').at(-1)!, 'Hi Root, the login is done.');
  // Said on coming over to a person (call-on): the people's; a visit to a colleague: among themselves.
  eng.officeChat.say(eng.core.employees.require(id.Bo!), 'Root, a question about the release.', Date.now(), { among: false });
  eng.officeChat.say(eng.core.employees.require(id.Bo!), 'Cy, the build is green again.', Date.now(), { among: true });
  assert.deepEqual(said.map((l) => [l.text, l.among]), [
    ['Dobro.', false],
    ['Coffee?', true],
    ['Anyone up for darts?', true],
    ['Hi Root, the login is done.', false],
    ['Root, a question about the release.', false],
    ['Cy, the build is green again.', true],
  ]);
});
