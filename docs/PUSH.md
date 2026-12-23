# Notifications on a phone

An owner's wish of 2026-12-22 (T-2059): to be told on the phone when an employee needs them. It is the browser's own web push. The office sends to Apple's, Google's, Mozilla's or Microsoft's service itself; nothing is paid for, and no other company is in between.

## Using it

1. On an iPhone or iPad: Safari → *Share* → *Add to Home Screen*, and open the office from its icon. Apple allows notifications only there. On Android and on computers the browser itself is enough. The desktop app does not have them.
2. **Settings → Notifications → Turn on notifications**, and allow them when the phone asks.
3. *Try it* sends one to that device.

| Kind | When | A tap opens |
|---|---|---|
| Questions and requests | an employee's question or permission request waits for you | the request |
| (the same switch) | what you allowed in the office was not run after all: "What you allowed was not run" | the request |
| Answers to you | an employee answered what you wrote in the office, or wrote to you by itself | the talk with them |
| Finished tasks | a task is done that you made, are named on, or wrote on (not one you have just approved) | the task |

- Each kind can be switched off for each device. *Turn off* takes a device off the list, from any other device too.
- **While you are in the office nothing comes** (a window in front of you and used in the last minutes; the same rule as Telegram's). If you leave while a question still waits, or before you could see an answer, it comes then. What is older than two hours is not sent. A phone that is locked with the office open may not say that you left: then it comes up to two and a half minutes later.
- **The lock screen says who and what kind**: "Ava · Has a question for you on T-12". Never what was asked, answered or run, nor a task's title.
- **With Telegram as well** (an employee's bot tells you things): *Both*, *Notifications only* or *Telegram only*. *Notifications only* keeps Telegram quiet while at least one of your devices really gets them. What you write to an employee on Telegram is always answered there.
- Signing out, by hand or from another device, ends that device's notifications. Sign in there again as the same person and they go on.
- Visitors have none: they are asked nothing.

## Who is told what

The same rules as in the office, asked again just before sending: a question goes to those it waits for in the Inbox (one that is with a project manager first, only when passed on; an owners' one only to owners), and only while the person may work with that employee; a task only to who may read it.

## How it is built

- `apps/server/src/web-push.ts`: the message encrypted for one browser (RFC 8291, `aes128gcm`), the office's signature (VAPID, RFC 8292), the request. Only the four services' addresses are accepted.
- `apps/server/src/push.ts`: devices, what there is to tell, holding back, sending. Kept under `push` in the office's store; a device's address and keys, and the office's private key (`push.keys`), are sealed with the vault's key.
- Routes, a person's own only: `GET/POST/PATCH /api/me/push`, `PATCH/DELETE /api/me/push/:id`, `POST /api/me/push/:id/test`.
- `apps/desktop/public/office-sw.js`: the service worker. It shows and opens; it keeps no page and no request passes through it. The door lets it through without signing in, as it does the page's other files.
- `apps/desktop/src/lib/push.ts`: turning on and off, keeping the address right at each start, opening what was tapped (`/?open=question:<id>`, or a message to the open page). `hud/panels/push-settings.tsx`: the window.
- One that fails for a moment is tried once more after 15 s. A device whose permission was taken back (404 or 410 from the service) goes off the list; any other refusal is shown on its line.
- What was told is kept, so a restart of the office does not tell it twice.

## Checked, and not

- `apps/server/test/web-push.test.ts` (the RFC's example byte for byte, the signature, the addresses), `apps/desktop/test/push-open.test.ts`, `tests/e2e/98-push.test.ts` (12 cases: each kind once and to the right person only, the words, holding back, kinds, Telegram beside it, a restart, signing out, a member taken out), against a stand-in that decrypts as a phone does.
- In Chromium at 390, 768 and 1440 px: the window, the service worker showing one, and a tap opening the task and the talk, with the office open and with it closed. The subscription was stood in for: that browser has no push service.
- **Not tried on a real iPhone**, and not through Apple's, Google's or Mozilla's real service. The first *Try it* on a phone is that test.
