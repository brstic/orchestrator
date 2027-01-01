/**
 * Windows: this computer's room stays online after Orchffice is closed (docs/MY-ROOM-BACKGROUND.md).
 *
 * On a Mac and Linux the room goes to a process of its own (room-background.cjs). On Windows it runs inside WSL, at the
 * other end of the app's own pipes, and WSL stays awake only while something on the Windows side holds it. So here the
 * app itself stays, without a window, as an icon by the clock: nothing is handed over, nobody's session notices, and the
 * icon is where a person sees that the room is running, opens the office again, or takes the room offline.
 */
const ROOM_ONLY = '--room-only=';
const OPEN_AT = '--office=';

const idAfter = (flag) => (argv) => {
  const a = argv.find((x) => x.startsWith(flag));
  const id = a ? a.slice(flag.length) : '';
  return /^[\w-]{1,64}$/.test(id) ? id : null;
};
/** An app that put an update in comes back to a saved office: to its room only (it was closed), or to its window. */
const roomOnly = idAfter(ROOM_ONLY);
const openAt = idAfter(OPEN_AT);

/** What the icon says of the room. Windows cuts a tip after 127 characters. */
function roomLine(state, office) {
  const where = office ? ` in “${office}”` : '';
  const said =
    state && state.state === 'online' ? `Your room is online${where}`
    : state && state.state === 'unavailable' ? `Your room is offline${where}: ${state.reason || 'this computer could not be brought in.'}`
    : `Your room is coming online${where}…`;
  return said.length > 127 ? `${said.slice(0, 126)}…` : said;
}

/** @param electron { Tray, Menu }; `open`: the office's window again; `offline`: the room goes, and the app with it. */
function roomInTray({ Tray, Menu, icon, open, offline }) {
  let tray = null;
  let office = '';
  const say = (state) => {
    if (!tray) return;
    const line = roomLine(state, office);
    tray.setToolTip(line);
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: line, enabled: false },
        { type: 'separator' },
        { label: 'Open Orchffice', click: open },
        { label: 'Take my room offline', click: offline },
      ]),
    );
  };
  return {
    say,
    /** `told`: say once, beside the clock, that the app is still there (somebody just closed its window). */
    show({ name, state, told }) {
      office = name || '';
      if (!tray) {
        tray = new Tray(icon);
        tray.on('click', open);
        tray.on('balloon-click', open);
      }
      say(state);
      if (told) tray.displayBalloon({ iconType: 'none', title: 'Your room stays online', content: 'Your employees here go on working. Orchffice is the icon by the clock: click it to open the office, right-click it to take your room offline.' });
    },
    hide() {
      if (tray) tray.destroy();
      tray = null;
    },
  };
}

module.exports = { ROOM_ONLY, OPEN_AT, roomOnly, openAt, roomLine, roomInTray };
