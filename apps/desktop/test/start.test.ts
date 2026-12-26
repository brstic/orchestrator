import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { bootScript, startingPage, withStart } from '../start-page.ts';
import { drawing } from '../src/start/draw.ts';
import { nextStage, START_GIVE_UP_MS, START_OUT_MS, startFailed, starting, startOver, startStage, startStill } from '../src/start/start.ts';

const desktop = path.join(import.meta.dirname, '..');
const file = (name: string): string => fs.readFileSync(path.join(desktop, name), 'utf8');

/** As much of a page as the picture of the start touches. */
class Box {
  dataset: Record<string, string> = {};
  textContent = '';
  hidden = true;
  gone = false;
  vars: Record<string, string> = {};
  clicks: Array<() => void> = [];
  style = { setProperty: (k: string, v: string) => void (this.vars[k] = v) };
  remove(): void {
    this.gone = true;
  }
  addEventListener(_: string, fn: () => void): void {
    this.clicks.push(fn);
  }
}
function page(at: { path?: string; search?: string; kept?: Record<string, string>; app?: Record<string, unknown>; light?: boolean } = {}) {
  const root = new Box();
  const ids: Record<string, Box> = { start: new Box(), 'start-say': new Box(), 'start-again': new Box() };
  const events = new EventTarget();
  const g = {
    document: { documentElement: root, getElementById: (id: string) => ids[id] ?? null },
    window: { orchestrator: at.app },
    location: { pathname: at.path ?? '/', search: at.search ?? '', reload: () => undefined },
    localStorage: { getItem: (k: string) => at.kept?.[k] ?? null },
    matchMedia: () => ({ matches: !!at.light }),
    addEventListener: events.addEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
  };
  new Function(...Object.keys(g), bootScript())(...Object.values(g));
  Object.assign(globalThis, { document: g.document, dispatchEvent: g.dispatchEvent });
  return { root, start: ids.start!, say: ids['start-say']!, again: ids['start-again']!, events };
}
const token = { 'orch.token': 'x' };

test('the picture is shown for the office, its chat and nothing else', () => {
  for (const p of ['/', '/index.html', '/chat', '/chat/']) assert.equal(page({ path: p, kept: token }).root.dataset.start, 'dark', p);
  for (const p of ['/rent', '/rent/', '/r/some-client', '/embed/abcdefgh1234', '/reveal']) {
    const it = page({ path: p, kept: token });
    assert.equal(it.root.dataset.start, undefined, p);
    assert.equal(it.start.gone, true, p);
  }
});

test('nobody signed in: the sign-in page comes without it', () => {
  assert.equal(page().root.dataset.start, undefined);
  assert.equal(page({ app: { token: '' } }).root.dataset.start, undefined);
  assert.equal(page({ search: '?token=abc' }).root.dataset.start, 'dark');
  assert.equal(page({ app: { token: 'x' } }).root.dataset.start, 'dark');
});

test('it is in the theme the office will have', () => {
  assert.equal(page({ kept: token, light: true }).root.dataset.start, 'light');
  assert.equal(page({ kept: { ...token, 'orch.prefs': '{"theme":"dark"}' }, light: true }).root.dataset.start, 'dark');
  assert.equal(page({ kept: { 'orch.prefs.radio': '{"theme":"light"}' }, app: { token: 'x' } }).root.dataset.start, 'light');
  assert.equal(page({ kept: { ...token, 'orch.prefs': 'not json' } }).root.dataset.start, 'dark');
});

test('after the desktop app’s own window it goes on from the same moment, with the lights on', () => {
  const it = page({ app: { token: 'x', startedAt: Date.now() - 3000 } });
  assert.match(it.start.vars['--t'] ?? '', /^-30\d\dms$/);
  assert.equal(it.start.dataset.lit, '');
  assert.equal(page({ app: { token: 'x', startedAt: 0 } }).start.vars['--t'], undefined);
});

test('the stages follow the connection; out of reach stays so until there is an answer', () => {
  assert.equal(nextStage(null, 'connecting', false), 'connect');
  assert.equal(nextStage('connect', 'online', false), 'connect');
  assert.equal(nextStage('connect', 'offline', false), 'offline');
  assert.equal(nextStage('offline', 'connecting', false), 'offline');
  assert.equal(nextStage('offline', 'online', false), 'connect');
  assert.equal(nextStage('connect', 'online', true), 'rooms');
  assert.equal(nextStage('connect', 'unauthorized', false), 'over');
});

test('the words say what is happening, the lights are out while the office is out of reach', () => {
  const it = page({ kept: token });
  assert.equal(it.start.dataset.lit, undefined);
  startStage('connect');
  assert.equal(it.say.textContent, 'Connecting to the office');
  assert.equal(it.start.dataset.lit, '');
  startStage('offline');
  assert.match(it.say.textContent, /Cannot reach .* Retrying/);
  assert.equal(it.start.dataset.lit, undefined);
});

test('the moment the office is there it leaves, and is taken off the page', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const it = page({ kept: token });
  startStage('rooms');
  startStill();
  assert.equal(it.start.dataset.still, '');
  startOver();
  assert.equal(it.start.dataset.out, '', 'at once');
  assert.ok(START_OUT_MS <= 400);
  t.mock.timers.tick(START_OUT_MS);
  assert.equal(it.start.gone, true);
  assert.equal(starting(), false);
  startStage('offline');
  startOver();
});

test('an office that is never drawn does not keep it there', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const it = page({ kept: token });
  startStage('connect');
  startStage('rooms');
  t.mock.timers.tick(START_GIVE_UP_MS - 1);
  assert.equal(it.start.dataset.out, undefined);
  t.mock.timers.tick(1);
  t.mock.timers.tick(START_OUT_MS);
  assert.equal(it.start.gone, true);
});

test('a part of the app that does not arrive is said, with a way to try again', (t) => {
  t.mock.method(console, 'error', () => undefined);
  const it = page({ kept: token });
  startStage('connect');
  startFailed(new Error('no such chunk'));
  assert.equal(it.say.textContent, 'The office could not be loaded.');
  assert.equal(it.again.hidden, false);
  assert.equal(it.again.clicks.length, 1);
  assert.equal(it.start.dataset.lit, undefined);
});

test('index.html: the picture stands before the app, and the page’s policy allows exactly its script', () => {
  const html = withStart(file('index.html').replace('</head>', '  <link rel="stylesheet" crossorigin href="./assets/a.css">\n  </head>'));
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!;
  assert.ok(html.includes(`script-src 'self' 'sha256-${createHash('sha256').update(script).digest('base64')}'`));
  assert.ok(!/script-src[^;]*unsafe-inline/.test(html));
  assert.ok(html.indexOf('id="start"') < html.indexOf('id="root"'));
  assert.ok(html.indexOf('rel="stylesheet"') > html.indexOf('id="start"'), 'the app’s stylesheet does not hold back the first paint');
  assert.ok(html.indexOf('rel="stylesheet"') < html.indexOf('id="root"'));
  assert.ok(html.length < 64 * 1024, `${html.length} bytes`);
});

test('the drawing and the desktop app’s page are the ones the office’s floor plan gives now (node scripts/start-drawing.ts)', () => {
  assert.equal(file('src/start/drawing.svg').trim(), drawing());
  assert.equal(file('electron/starting.html'), startingPage());
});

test('it moves only what the browser can move by itself, and nothing for who asked for no motion', () => {
  const css = file('src/start/start.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const frames = [...`${css}${file('src/start/drawing.svg')}`.matchAll(/@keyframes [\w-]+\{((?:[^{}]*\{[^{}]*\})*)\}/g)].map((m) => m[1]!);
  assert.ok(frames.length > 15);
  for (const f of frames) for (const [, body] of f.matchAll(/\{([^{}]*)\}/g)) for (const rule of body!.split(';').filter(Boolean)) assert.match(rule.trim(), /^(opacity|transform):/);
  const still = css.slice(0, css.indexOf('@media (prefers-reduced-motion:no-preference)'));
  assert.ok(!/animation:(?!none)/.test(still));
});
