# The office on a phone

An owner, 2026-12-22: "I want the office on my phone so that I can control everything from it; I do not need the 3D, only the 2D." On a phone the office's address opens the **chat view** ([CHAT-VIEW.md](CHAT-VIEW.md)) in a layout of its own. The 3D room is not there and is not downloaded.

**State:** live since 2026-12-23. The security review was done the day before and an owner said yes, because phones were turned away by an owner's decision ([DECISIONS.md](DECISIONS.md), 2026-11-11). **Nothing here has been tried on a real iPhone** (see "Checked, and not").

## What a person sees

- **One thing at a time.** A row at the bottom: *Team*, *Inbox*, *New task*, *Tasks*, *More* (every other window). A window or a conversation takes the whole screen and has a back arrow; the phone's own Back does the same.
- **Everything the chat view does**, by touch: talk with an employee (pictures too), answer a question, allow or deny a command, read and approve a task, create and assign one, settings, Access, the vault.
- **Terminals** keep their width and slide under the finger, sideways and down; at the top, pulling on brings older lines. *Take the keyboard* gives a box to write in and the keys a phone does not have.
- **Many tasks at once**: Tasks has the same boxes and bar as the desktop ([TASKS.md](TASKS.md), "Many at once"), 44 px to touch; the bar wraps above the row at the bottom.
- **A visitor** has Team, Tasks and More, and only the windows a visitor may open; a tap on a colleague opens their page.
- **On the Home Screen:** in Safari, Share → *Add to Home Screen*. It opens full screen under the office's name, stays signed in as long as the sign-in lasts ([SIGN-IN.md](SIGN-IN.md)), and connects again when it comes back to the front.

Seating people in teams by dragging does not work with a finger; the "+" of a team does.

## Which device gets it

`onAPhone()` (`apps/desktop/src/phone/on-a-phone.ts`): the browser says it is a phone, or the screen is small and has only touch. Tablets and computers get the office as before, however narrow the window. It only chooses a layout: nothing is allowed or refused by it.

## Safety

- The server no longer looks at the kind of device. A phone's request passes the same sign-in, limits on guessing, roles and gates as a computer's (`access.ts`, `logins.ts`).
- **A lost phone:** Access → *Members* → "signed in on a phone" lists where a member is signed in; *Sign out* ends that one sign-in, and the page open there closes at once. The password and the other sign-ins stay. An owner can do it for anybody, a member for themselves. Change the password too if somebody may know it.
- **If the phone was unlocked in somebody else's hands,** *Sign out* is not enough: it ends the sign-in, not what was done with it before. The owner's password cannot be changed with it without knowing the current one, but an owner's sign-in can make invitations and new owners, and set anybody else's password (on a computer too). So use *Sign out everywhere…* on that member, set a new password, and go through the members, the invitations and the recent changes in Access.
- **A phone needs a screen lock of its own:** the office stays signed in on it for 30 days and has no lock.
- **Everybody who is in is on the list**, with the password, by an invitation or let in after knocking. One let in without a password and not opened since 23 December 2026 is an *Unknown device*; its date tells which it is.
- The device's name ("iPhone · Safari") is made from fixed words of the office (`deviceOf`, `apps/server/src/phone.ts`); what the browser sent is not kept.

## How it is built

- `apps/desktop/src/phone/PhoneOffice.tsx`: the row at the bottom, Back, coming back to life. `ChatOffice.tsx` is the same component as on a computer.
- `phone/page.ts`: Home Screen, safe areas, and the height that can be seen above the keyboard; shared with the Rent portal. A field the keyboard would cover is scrolled into view.
- `phone/phone.css`: all under `.co-phone`, a class only a phone's page has. What a computer must *not* show belongs in `redesign.css`, because this file is not loaded there.
- `packages/office-3d/src/room.ts`: what the office needs to know of the room without three.js. `room-without-3d.test.ts` fails if three.js comes back into it.
- `GET /office.webmanifest` and `/office/icon-*.png` are open without signing in, so the door shows the office's name (as the door page already does).

Rules for a new window: fields at least 16 px (iOS zooms into smaller ones), 44 px to touch, nothing wider than 390 px.

## Checked, and not

- `tests/e2e/32-phone.test.ts` (a phone is answered as a computer is, the live link, the manifest), `36-password-sign-in.test.ts` (signing one browser out), `apps/server/test/logins.test.ts`, `phone.test.ts`.
- Walked through on a development office in Playwright's WebKit and Chromium, 390 and 430 px: signing in, a message with a picture, a question, allow and deny, a task from new to approved, every window of the menu, a visitor. Signing a phone out from a computer: its page closed at once.
- **The keyboard was only simulated** (336 px taken from the visible height). **The terminal's sliding was tried in Chromium only.**
- **Not tried on a real iPhone:** the keyboard, the terminal, adding to the Home Screen, staying signed in there, coming back after the phone was locked.
- Notifications on the phone: [PUSH.md](PUSH.md).
