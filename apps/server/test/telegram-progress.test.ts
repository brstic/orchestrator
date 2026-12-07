import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionPulse } from '@orchestrator/contracts';
import { chatLanguage, progressHtml, progressPlain, toCyrillic } from '../src/telegram-progress.ts';

test('the language a person writes in: Serbian in either alphabet, else English; a message that says nothing keeps the last one', () => {
  assert.equal(chatLanguage('aj pogledaj sta se desava sa buildom'), 'sr');
  assert.equal(chatLanguage('Proveri šta ne radi'), 'sr');
  assert.equal(chatLanguage('Погледај шта се дешава'), 'sr-Cyrl');
  assert.equal(chatLanguage('Посмотри, что происходит'), 'en', 'Russian is not Serbian');
  assert.equal(chatLanguage('Can you check the build please?'), 'en');
  assert.equal(chatLanguage('ok', 'sr'), 'sr');
  assert.equal(chatLanguage('👍'), 'en');
  assert.equal(toCyrillic('Razmišlja — njih ljudi džep'), 'Размишља — њих људи џеп');
  // As people write at a keyboard without the marks, with English words of the trade in between.
  assert.equal(chatLanguage('zasto mi agenti stalno odgovaraju na engleskom kad im pisem na srpskom'), 'sr');
  assert.equal(chatLanguage('daj sredi to brate, nemoj da me pita svaki put'), 'sr');
  assert.equal(chatLanguage('napravi PR za ovo i pushuj na main kad testovi prodju'), 'sr');
  assert.equal(chatLanguage('jel radi deploy?'), 'sr');
  assert.equal(chatLanguage('Can you fix the login page? It was broken after the deploy.'), 'en');
  assert.equal(chatLanguage('deploy', 'sr'), 'sr', 'one word of the trade decides nothing');
  assert.equal(chatLanguage('ok', 'en'), 'en');
});

const pulse: SessionPulse = {
  since: '2026-12-07T12:00:00.000Z',
  steps: 4,
  recent: [
    { text: 'Read src/login.ts', at: 'x', tool: 'Read', target: 'src/login.ts' },
    { text: 'Run the tests', at: 'x', tool: 'Bash', target: 'npm test' },
    { text: 'Edit src/validate.ts', at: 'x', tool: 'Edit', target: 'src/validate.ts' },
    { text: 'Build it', at: 'x', tool: 'Bash', target: 'pnpm build' },
  ],
  thought: 'So the second trim drops the <domain>.',
  thoughtAt: 'x',
  line: { verb: 'Cogitating', seconds: 80, tokens: 8200, phase: 'deep in thought', at: 'x' },
  movedAt: null,
  trouble: null,
};
const now = Date.parse('2026-12-07T12:01:23.000Z');

test('how a turn goes, in Serbian: the office\'s words and the known steps in Serbian, the employee\'s own as they wrote them, as Telegram HTML', () => {
  assert.equal(
    progressHtml({ name: 'Kira', lang: 'sr', pulse, now, activity: 'running_command', detail: 'Build it', said: 'Found it, fixing it.' }),
    [
      '⏳ <b>Kira radi</b> · 1 min 23 s',
      '▸ Pokreće <code>pnpm build</code>',
      '',
      '💬 Found it, fixing it.',
      '<blockquote>💭 <i>So the second trim drops the &lt;domain&gt;.</i></blockquote>',
      '',
      '✓ Čita <code>src/login.ts</code>',
      '✓ Pokreće <code>npm test</code>',
      '✓ Menja <code>src/validate.ts</code>',
      '<i>4 koraka · 8,2k tokena · duboko zamišljen</i>',
    ].join('\n'),
  );
  // The hourglass turns from one drawing to the next.
  assert.match(progressHtml({ name: 'Kira', lang: 'sr', pulse, now, tick: 1 }), /^⌛/);
});

test('in English a command keeps the words Claude Code gave it; waiting says for whom; the API failing; a message still queued', () => {
  const en = progressHtml({ name: 'Kira', lang: 'en', pulse, now, activity: 'thinking' });
  assert.match(en, /^⏳ <b>Kira is working<\/b> · 1 min 23 s\n▸ <b>Thinking<\/b>…/);
  assert.match(en, /✓ Run the tests\n✓ Edit <code>src\/validate.ts<\/code>\n✓ Build it\n<i>4 steps · 8.2k tokens · deep in thought<\/i>$/);
  assert.match(progressHtml({ name: 'Kira', lang: 'sr', pulse: null, now, since: now - 4000, activity: 'waiting_input', detail: 'Waiting for Mila to answer' }), /^⏳ <b>Kira radi<\/b> · 4 s\n▸ <b>Čeka<\/b> — Waiting for Mila to answer$/);
  assert.match(progressHtml({ name: 'Kira', lang: 'sr', pulse: { ...pulse, trouble: 'Overloaded · retrying in 12s' }, now }), /⚠️ <b>API ne odgovara — pokušava ponovo<\/b>\n<i>Overloaded · retrying in 12s<\/i>$/);
  assert.equal(progressHtml({ name: 'Kira', lang: 'sr-Cyrl', pulse, now, queued: true }), '⏳ <i>Kira прво завршава нешто друго — твоја порука је следећа.</i>');
  assert.match(progressHtml({ name: 'Kira', lang: 'sr-Cyrl', pulse, now, activity: 'thinking' }), /Kira ради.*\n▸ <b>Размишља<\/b>…/);
  // Plain, for /status.
  assert.match(progressPlain({ name: 'Kira', lang: 'sr', pulse, now }), /💭 So the second trim drops the <domain>\./);
});
