import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { bootScript, startingPage, withStart } from '../start-page.ts';
import { nextStage, START_FADE_MS, START_GIVE_UP_MS, START_OUT_MS, START_SHOW_MS, startFailed, startGone, starting, startOver, startStage, startStill } from '../src/start/start.ts';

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
  setAttribute(): void {}
  insertBefore(): void {}
  addEventListener(_: string, fn: () => void): void {
    this.clicks.push(fn);
  }
}
function page(at: { path?: string; search?: string; kept?: Record<string, string>; app?: Record<string, unknown>; still?: boolean } = {}) {
  const root = new Box();
  const ids: Record<string, Box> = { start: new Box(), 'start-say': new Box(), 'start-again': new Box() };
  const events = new EventTarget();
  const canvas = Object.assign(new Box(), { transferControlToOffscreen: () => ({}) });
  const said: Array<Record<string, unknown>> = [];
  let ended = false;
  const g = {
    document: { documentElement: root, getElementById: (id: string) => ids[id] ?? null, createElement: () => canvas },
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 2,
    Worker: class {
      postMessage(m: Record<string, unknown>): void {
        said.push(m);
      }
      terminate(): void {
        ended = true;
      }
    },
    OffscreenCanvas: class {
      getContext(): object {
        return {};
      }
    },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined },
    window: { orchestrator: at.app },
    location: { pathname: at.path ?? '/', search: at.search ?? '', reload: () => undefined },
    localStorage: { getItem: (k: string) => at.kept?.[k] ?? null },
    matchMedia: () => ({ matches: !!at.still }),
    addEventListener: events.addEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
  };
  new Function(...Object.keys(g), bootScript())(...Object.values(g));
  Object.assign(globalThis, { document: g.document, dispatchEvent: g.dispatchEvent, addEventListener: g.addEventListener, removeEventListener: events.removeEventListener.bind(events) });
  return { root, start: ids.start!, say: ids['start-say']!, again: ids['start-again']!, events, said, ended: () => ended };
}
const token = { 'orch.token': 'x' };

test('the picture is shown for the office, its chat and nothing else', () => {
  for (const p of ['/', '/index.html', '/chat', '/chat/']) assert.equal(page({ path: p, kept: token }).root.dataset.start, 'on', p);
  for (const p of ['/rent', '/rent/', '/r/some-client', '/embed/abcdefgh1234', '/reveal']) {
    const it = page({ path: p, kept: token });
    assert.equal(it.root.dataset.start, undefined, p);
    assert.equal(it.start.gone, true, p);
  }
});

test('nobody signed in: the sign-in page comes without it', () => {
  assert.equal(page().root.dataset.start, undefined);
  assert.equal(page({ app: { token: '' } }).root.dataset.start, undefined);
  assert.equal(page({ search: '?token=abc' }).root.dataset.start, 'on');
  assert.equal(page({ app: { token: 'x' } }).root.dataset.start, 'on');
});

test('after the desktop app’s own window it goes on from the same moment', () => {
  const before = Date.now() - 3000;
  assert.equal(page({ app: { token: 'x', startedAt: before } }).said[0]!.from, before);
  const fresh = page({ app: { token: 'x', startedAt: 0 } });
  assert.ok(Date.now() - Number(fresh.said[0]!.from) < 1000);
});

test('it is drawn in a worker, no sharper than anybody sees, and still for who asked for no motion', () => {
  const it = page({ kept: token });
  assert.equal(it.said[0]!.width, 1920);
  assert.equal(it.said[0]!.still, false);
  assert.equal(page({ kept: token, still: true }).said[0]!.still, true);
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

test('the words say what is happening, the lights are down while the office is out of reach', () => {
  const it = page({ kept: token });
  startStage('connect');
  assert.equal(it.say.textContent, 'Connecting to the office');
  assert.equal(it.start.dataset.off, undefined);
  startStage('offline');
  assert.match(it.say.textContent, /Cannot reach .* Retrying/);
  assert.equal(it.start.dataset.off, '');
});

test('the office that is there comes up out of it, and it is taken off the page', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
  const it = page({ kept: token });
  startStage('rooms');
  t.mock.timers.tick(START_SHOW_MS + 1000);
  startOver();
  t.mock.timers.tick(0);
  assert.equal(it.root.dataset.start, 'out', 'at once');
  assert.deepEqual(it.said.at(-1), { leave: true });
  let measured = 0;
  it.events.addEventListener('resize', () => measured++);
  t.mock.timers.tick(START_OUT_MS);
  assert.equal(it.start.gone, true);
  assert.equal(it.ended(), true, 'nothing goes on drawing');
  assert.equal(measured, 1, 'what measured itself on the way measures again');
  assert.equal(starting(), false);
  startStage('offline');
  startOver();
});

test('an office there at once waits for the mark, but not for somebody who clicks or types', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
  const it = page({ kept: token });
  t.mock.timers.tick(500);
  startOver();
  startOver();
  t.mock.timers.tick(START_SHOW_MS - 501);
  assert.equal(it.root.dataset.start, 'on');
  t.mock.timers.tick(1);
  assert.equal(it.root.dataset.start, 'out');
  t.mock.timers.tick(START_OUT_MS);

  const other = page({ kept: token });
  startOver();
  other.events.dispatchEvent(new Event('keydown'));
  assert.equal(other.root.dataset.start, 'out');
  t.mock.timers.tick(START_OUT_MS + START_SHOW_MS);
  assert.equal(other.said.filter((m) => m.leave).length, 1);
});

test('standing still, or with no office behind it, it only fades', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
  const still = page({ kept: token });
  startStill();
  assert.deepEqual(still.said.at(-1), { still: true });
  startOver();
  assert.equal(still.root.dataset.start, 'fade', 'at once');
  t.mock.timers.tick(START_FADE_MS);
  assert.equal(still.start.gone, true);
  const failed = page({ kept: token });
  startGone();
  assert.equal(failed.root.dataset.start, 'fade');
  t.mock.timers.tick(START_FADE_MS);
});

test('an office that is never drawn does not keep it there', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
  const it = page({ kept: token });
  startStage('connect');
  startStage('rooms');
  t.mock.timers.tick(START_GIVE_UP_MS - 1);
  assert.equal(it.root.dataset.start, 'on');
  t.mock.timers.tick(1);
  t.mock.timers.tick(START_FADE_MS);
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
  assert.equal(it.start.dataset.off, '');
});

test('index.html: the picture stands before the app, and the page’s policy allows exactly its script', () => {
  const html = withStart(file('index.html').replace('</head>', '  <link rel="stylesheet" crossorigin href="./assets/a.css">\n  </head>'));
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!;
  assert.ok(html.includes(`script-src 'self' 'sha256-${createHash('sha256').update(script).digest('base64')}'`));
  assert.ok(!/script-src[^;]*unsafe-inline/.test(html));
  assert.ok(html.indexOf('id="start"') < html.indexOf('id="root"'));
  assert.ok(html.indexOf('rel="stylesheet"') > html.indexOf('id="start"'), 'the app’s stylesheet does not hold back the first paint');
  assert.ok(html.indexOf('rel="stylesheet"') < html.indexOf('id="root"'));
  assert.ok(html.length < 24 * 1024, `${html.length} bytes`);
});

test('the desktop app’s page is written from the parts as they are now (node scripts/starting-page.ts)', () => {
  assert.equal(file('electron/starting.html'), startingPage());
});

test('what is handed to the worker uses nothing from outside itself, and draws every moment', () => {
  const show = file('src/start/show.js');
  const text = show.slice(show.indexOf('function orchDraw'), show.indexOf('// Begins it in the box'));
  const drawn: string[] = [];
  const context = (): object => new Proxy({ createRadialGradient: () => ({ addColorStop: (_: number, c: string) => assert.doesNotMatch(c, /NaN|undefined/) }) } as Record<string, unknown>, {
    get: (on, k) => on[k as string] ?? ((...all: unknown[]) => (drawn.push(String(k)), assert.ok(all.every((v) => typeof v !== 'number' || Number.isFinite(v)), `${String(k)}(${all})`))),
    set: (on, k, v) => (assert.ok(typeof v !== 'number' || Number.isFinite(v), `${String(k)} = ${v}`), (on[k as string] = v), true),
  });
  class Canvas {
    width = 1;
    height = 1;
    own = context();
    getContext(): object {
      return this.own;
    }
  }
  let now = 0;
  const g = { document: undefined, OffscreenCanvas: Canvas, performance: { now: () => now }, Date: { now: () => now } };
  const begin = new Function(...Object.keys(g), `${text};return orchDraw`)(...Object.values(g));
  let next: (() => void) | undefined;
  const tell = begin(new Canvas(), { from: 0, out: 900, width: 390, height: 844, still: false }, (f: () => void) => (next = f));
  const step = (): void => {
    const f = next!;
    next = undefined;
    now += 16;
    f();
  };
  for (let i = 0; i < 150; i++) step();
  assert.ok(drawn.includes('fillText') && drawn.includes('stroke'));
  tell({ leave: true });
  for (let i = 0; i < 80 && next; i++) step();
  assert.equal(next, undefined, 'the way out ends');
});

test('it is dark before a script has run, and nothing moves for who asked for no motion', () => {
  const css = file('src/start/start.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const frames = [...css.matchAll(/@keyframes [\w-]+\{((?:[^{}]*\{[^{}]*\})*)\}/g)].map((m) => m[1]!);
  assert.equal(frames.length, 2);
  for (const f of frames) for (const [, body] of f.matchAll(/\{([^{}]*)\}/g)) for (const rule of body!.split(';').filter(Boolean)) assert.match(rule.trim(), /^(opacity|transform):/);
});
