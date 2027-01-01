import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

/** Windows: the app closed, its room online behind an icon by the clock (electron/room-in-tray.cjs, docs/MY-ROOM-BACKGROUND.md). */
const require = createRequire(import.meta.url);
const { roomInTray, roomLine, roomOnly, openAt } = require('../electron/room-in-tray.cjs');

function desk() {
  const trays: any[] = [];
  class Tray {
    tip = ''; menu: any[] = []; gone = false; balloons: any[] = []; on_: Record<string, () => void> = {};
    constructor() { trays.push(this); }
    on(ev: string, f: () => void) { this.on_[ev] = f; }
    setToolTip(t: string) { this.tip = t; }
    setContextMenu(m: any[]) { this.menu = m; }
    displayBalloon(b: any) { this.balloons.push(b); }
    destroy() { this.gone = true; }
  }
  const did: string[] = [];
  const tray = roomInTray({ Tray, Menu: { buildFromTemplate: (t: any[]) => t }, icon: 'icon.ico', open: () => did.push('open'), offline: () => did.push('offline') });
  return { trays, did, tray };
}

test('the icon says the room is online and where, and opens the office or takes the room offline', () => {
  const { trays, did, tray } = desk();
  tray.show({ name: 'Studio', state: { state: 'online' }, told: true });
  assert.equal(trays.length, 1);
  assert.equal(trays[0].tip, 'Your room is online in “Studio”');
  assert.equal(trays[0].balloons.length, 1, 'said once that the app is still there');
  trays[0].on_.click();
  trays[0].menu.find((m: any) => m.label === 'Open Orchffice').click();
  trays[0].menu.find((m: any) => m.label === 'Take my room offline').click();
  assert.deepEqual(did, ['open', 'open', 'offline']);
});

test('the icon follows the room, there is never a second one, and it goes with the room', () => {
  const { trays, tray } = desk();
  tray.say({ state: 'online' });
  assert.equal(trays.length, 0, 'no icon while the office is open');
  tray.show({ name: 'Studio', state: { state: 'starting' }, told: false });
  tray.show({ name: 'Studio', state: { state: 'starting' }, told: false });
  assert.equal(trays.length, 1);
  assert.equal(trays[0].balloons.length, 0);
  tray.say({ state: 'unavailable', reason: 'WSL did not start.' });
  assert.equal(trays[0].tip, 'Your room is offline in “Studio”: WSL did not start.');
  assert.equal(trays[0].menu[0].label, trays[0].tip);
  tray.hide();
  assert.equal(trays[0].gone, true);
});

test('what it says fits in a Windows tip', () => {
  assert.equal(roomLine({ state: 'unavailable', reason: 'x'.repeat(300) }, 'Studio').length, 127);
  assert.match(roomLine({ state: 'none' }, ''), /coming online…$/);
});

test('an app that put an update in knows which room, or which window, it comes back to', () => {
  assert.equal(roomOnly(['app.exe', '--room-only=3f-2a']), '3f-2a');
  assert.equal(roomOnly(['app.exe', '--at-login']), null);
  assert.equal(roomOnly(['app.exe', '--room-only=']), null);
  assert.equal(roomOnly(['app.exe', '--room-only=a b"c']), null);
  assert.equal(openAt(['app.exe', '--office=3f-2a']), '3f-2a');
  assert.equal(openAt(['app.exe', '--room-only=3f-2a']), null);
});
