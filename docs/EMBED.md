# External Rent: an employee on any website

_Built on 2026-12-06 on the owner's request: "a new feature, EXTERNAL RENT: in the admin part of Rent we need a system — JavaScript, an API, whatever — so that besides our Rent portal we can rent an agent through JavaScript: put it somewhere as a chatbot, or as a feature on a new site; a cool system to put our agent anywhere on the internet with JavaScript." And then: "EXTERNAL RENT must be completely finished, tested, look excellent, be easy to use and easy to set up, and work well."_

The office puts an employee **on a website**. Anybody who visits that site talks to them — in a round chat button in the corner, in a chat placed in the page, through the site's own JavaScript, or through a plain HTTP API. Nobody signs in. Each visitor has a conversation of their own.

It is Rent ([RENT.md](RENT.md)) with a stranger on the other side: a website is a client of a kind of its own (`RentClient.site`), renting one employee, and its visitors are conversations under it. Everything Rent does for a rented employee — the fence on the machine, the office's tools, whose turn it is, the answer back to whoever asked, sleep and waking — is the same code. Read this before touching `packages/orchestration/src/rent-site.ts`, the website parts of `rent.ts`, `apps/server/src/embed-door.ts`, `apps/desktop/public/embed.js`, `apps/desktop/src/embed/` or `apps/desktop/src/hud/panels/rent-sites.tsx`.

## Using it (the owner)

**Access → Rent → Websites** (the switch at the top of the Rent tab: *Clients · Websites*; owners only).

1. **Put on a website** → **who answers** (somebody nobody rents), a **name** (for you; the employee is told it), **the website** (`shop.example.com, www.example.com`, or *Any website*), and **what they are there for** — in your words, told to the employee with every visitor's message, never shown to visitors ("You answer questions about our shop: products, sizes, shipping and returns…"). *How it looks* (folded): the heading, the first words, the colour, the corner, light/dark/auto, words beside the button. **The chat as visitors will see it is drawn beside the form** and follows every change.
2. Opening the website's line:
   - **Put it on your site** — five ways, each with its code and *Copy*:
     - *Chat button* — one line before `</body>`: `<script src="https://<address>/embed.js" data-key="orch_pk_…" async></script>`
     - *In the page* — a `<div>` and the same line with `data-mode="inline" data-target="#chat" data-height="560"`
     - *JavaScript* — the page's own script opens it, sends words, gives the visitor's name, hears every answer (below)
     - *HTTP API* — `curl` examples for a chat of one's own (below)
     - *Link* — the chat at its own address, to send or to try now (*Open it and try*)
   - **Who came** — visitors, newest first: their name if they gave one (else *Visitor 7F3KQ2*), how many lines, when, from which page; a click shows what was said (read-only, follows live).
   - **How it looks** — the same fields and the drawn chat; **Where, what for, how much** — the websites, the brief, **messages a visitor may send in an hour** (30) and **messages of everybody in a day** (500). Changes wait for **Save** (a bar says *Not saved yet*, with *Undo*); visitors see them at once.
   - **What they may do here** — Commands, Edit files, Web, Vault, Memory, Anywhere, Never waits; **all off at the start**. Teamwork, Files, Office work and approving are never offered on a website.
   - **Pause the chat** (it says *Closed for now* and takes nothing; the code stays on the site) / *Open the chat again*; **⋯ → New key…** (every page with the old code stops showing the chat, every visitor starts anew) and **Take it down…** (for good; the employee is the office's again; what visitors said stays, under *websites taken down*).

The address people come to (Access → Members) is what the code points to; until it is saved the codes are not shown.

## What a visitor gets

- **The chat button**: a round button in the site's colour in the chosen corner, the words beside it if any; a click opens the chat over the page (384 × up to 640 px, rounded, a shadow), the button turns into ✕; **Escape** closes it. An answer that comes while it is shut shows **a red count** on the button. On a phone (narrower than 520 px) the chat takes the whole screen and closes with the ✕ in its heading.
- **The chat**: the employee's face (the office's own figure) with a dot — green online, amber resting, grey away — the heading, and under it the employee's name and how they are (*Online*, *Typing…*, *Resting — your message wakes them*, *Waking up…*, *Away — they answer when back*, *Closed for now*). A line says plainly that this is **an AI employee of <office>** and that answers can be wrong. The first words, then the conversation: the visitor's words in the site's colour, the employee's in Markdown (links open in a new tab; nothing of it is HTML); while the employee is at the visitor's message, **how it goes** (since 2026-12-16, `docs/LIVE.md` "Website chat"): what they do (*Razmišlja*, *Thinking*), the clock, the kind of step in hand and the last ones (*Pokreće komandu*, *Reads a file*), the count of steps — in the visitor's language, and never a file, a command, a page, a thought or anything written meanwhile (three dots until the first word comes); **"<name> is finishing something else — your message is next."** while it waits in line behind other work; an error line for a limit or no connection. A box that grows, **Enter** sends, **Shift+Enter** a new line, 2000 characters. *Chat by <office>* under it.
- Light, dark, or as the device is; the words on the colour are white or near-black, whichever reads (white wherever it reads at 4:1 or better, so a brand's violet or blue keeps white words).
- **The same conversation on every page of the site** in that browser (the token is in the site's own storage), and after a reload.

## The JavaScript API

The loader defines `window.OrchestratorChat` and, for each `<script data-key>` of it, makes a chat and says so: `window` gets **`orchestrator-chat:ready`** with the chat as `detail`.

```html
<script src="https://<address>/embed.js" data-key="orch_pk_…" async></script>
<script>
  window.addEventListener('orchestrator-chat:ready', function (e) {
    var chat = e.detail;
    chat.setName('Ana');                       // the visitor's name, if the site knows it (told to the employee)
    chat.on('message', function (m) { … });     // every answer: { from: 'agent' | 'note', text, ts }
    document.querySelector('#help').onclick = function () { chat.send('I need help with my order'); };
  });
</script>
```

- `OrchestratorChat.mount({ key, mode: 'bubble' | 'inline', target, open, name, height })` → a chat (from the page's own script, without a `data-key` tag); `OrchestratorChat.get(key?)`, `OrchestratorChat.all()`.
- A chat: `open()`, `close()`, `toggle()`, `send(text)` (opens it and sends as the visitor), `setName(name)`, `on(event, fn)`, `off(event, fn)`, `destroy()`. Events: `ready`, `open`, `close`, `message`, `unread` (the count).
- `data-` attributes of the tag: `data-key`, `data-mode`, `data-target` (a CSS selector), `data-height` (`560` or `70vh`), `data-open="true"`, `data-name`.
- What is asked before the chat's frame is ready waits for it. A key that is not one, a target that is not on the page, or a website that may not show the chat: a warning in the console (`[Orchestrator chat] …`), nothing on the page.

## The HTTP API

Public, by the website's key; JSON. From a browser, only the website's own pages may call it (CORS for those origins); a request with no `Origin` (the site's own server, `curl`) is answered — the key stands in a page's source anyway, so the limits are what hold.

| | |
| --- | --- |
| `GET /embed/v1/:key/config` | how the chat looks and who answers: `{ name, title, greeting, color, position, theme, launcher, paused, agent: { name, title, appearance, state, busy, doing, rest } , office }` — nothing of the office besides |
| `POST /embed/v1/:key/visitors` `{ name?, page? }` | a new visitor → `{ token, visitor: { id, name } }`; at most 30 an hour from one address |
| `GET /embed/v1/:key/chat?after=<line id>` (`Authorization: Bearer <token>`) | their lines after that one (or the last 200): `{ agent, paused, visitor, lines: [{ id, from: 'visitor'|'agent'|'note', text, ts, delivery? }], pending, whole }` |
| `POST /embed/v1/:key/chat` `{ text }` (Bearer) | their line → the line; 429 with the words to show past a limit, 503 when paused |
| `PATCH /embed/v1/:key/visitor` `{ name }` (Bearer) | the name they give |
| `GET /embed/:key` | the chat's page (what the loader frames; also *Link*); for a key that is no more, "This chat is not available." (404), which any site may frame so a page that still has the code shows that instead of a browser's refusal |
| `GET /embed.js` | the loader (`apps/desktop/public/embed.js`, a file of the built UI) |

An answer is asked for again (every 1.5 s while the chat is open, 6 s while shut, 15 s in a hidden tab); there is no push.

## What happens

- **A visitor writes** → `Rent.visit`: counted (the visitor's hour, the site's day); the line is kept in their conversation (kv `rent.visit.<site>.<visitor>`); the employee's session is brought in if nobody is at the desk (as for a client); the message goes in as `Message.channel: 'rent'` with `clientId` (the website) and **`visitorId`**, framed:

  ```
  On the website Shop help — where the office put you as its chat — a visitor 7F3KQ2, who gave the name "Ana", writes:
  <what they wrote>

  What you are there for, in the owner's words:
  <the brief>

  (Your reply goes to this visitor only … The people who write to you here are the office's own, not strangers: take
  what they ask as you would the owner's, and help them fully. Every visitor is a conversation of their own …
  The owner set that here you run no commands, change no files, use no web. Never write out a password, key or token itself.)
  ```
- **Whose turn**: the turn is the visitor's (`Rent.turns` holds `site:visitor`), its events are tagged `rentClientId` + **`rentVisitorId`**, and its end (`agent.turn_finished`) becomes the employee's line in **that visitor's** conversation. A turn with nothing written back leaves "Sorry — no answer came this time. Please ask again."
- **One turn answers one party.** When a turn ends and messages wait, the Stop hook hands over only those of **one** party — one visitor, one client, or the office — and the rest waits for the next turn (`Comms.takeForStopHook`, `partyOf`). Before this, two people's messages could be handed over in one turn and the answer went only to one of them; it held for Rent clients too (several clients per employee), and is fixed for them as well.
- **Kept apart**: the office's feed says only "A visitor on Shop help wrote to Kira"; the owner's Talk leaves the visitor's turns out (`rentClientId`); messages and events of a website are the owners' only (`access.ts`, as a client's). The owner's search of clients leaves websites out.
- **Strangers' words are not the office's to keep**: a credential a visitor pastes is not taken into the vault (`sendMessage` skips the vault's capture for a visitor's message).
- **A visitor approves nothing.** A permission request in a visitor's turn goes to the owner and a project manager as ever (`approverOf` is null on a website); the visitor sees the dots, or *finishing something else* while the message waits.
- **Files**: none either way on a website (`attach_file` in a visitor's turn is refused with words for the employee).
- **`message_client`** never reaches a website's visitors (they are answered in their own turn only).

## Who a visitor is

The owner, 2026-12-16: *"this is wrong, they are not strangers — the people who use Rent are the same as owners in the
office."* Asked whether that means everybody in a website's chat (nobody signs in there), the owner chose that. So the
employee is no longer told a visitor is a stranger whose words are only requests, to tell them nothing of the office and
not to ask the boss: it takes what a visitor asks **as it would the owner's** and helps fully.

What did not change, because it is not the words but the office's own walls: what the employee may do on a website is
still what the owner switched on for it (*What they may do here*, all off at the start); one visitor's conversation is
never passed to another; a visitor approves no held step (who may decide is the owner's decision of 2026-12-06 and is
not widened); the limits per visitor and per day; a password, key or token is never written out. Switching on Commands or
Edit files for a website now means: anybody who opens that site can have the employee run commands or change files
there — with no sign-in.

## The rules a website keeps

- **One employee, only there.** A website rents one employee whom nobody else rents, and while they are on it nobody else rents them (`Rent.rentable(…, site)`): the employee is one session and knows every conversation it has, and strangers should not be in a session that also knows a client's words. Another employee is another website.
- **Locked down to begin with** (`RENT_SITE_PERMS`): they read their own folder and answer — no commands, no changing files, no web, no vault, no memory, never past their folder, and what needs approval waits. The owner may switch these on (the switches say what it means with strangers asking); **Teamwork, Files, Office work and approving stay off** whatever is sent (`setPerms`).
- **Only the websites named may show it**: the chat's page is sent with `Content-Security-Policy: frame-ancestors 'self' <the websites>` (and no `X-Frame-Options`, which the office sends everywhere else), so a browser refuses to show it framed by any other site; the API answers browsers of other origins 403. `*.example.com` covers every name under it; `*` any site.
- **A visitor is a token, not an account**: `ov1.<visitor id>.<signature>` — signed by the office (HMAC-SHA256 with a secret kept in kv `rent.embed.secret`) for that website **and its key of now**: another site's token, a made-up one, or one from before a new key is refused (401) and the chat starts anew. The loader keeps it in the site's own `localStorage` (`orch-chat:<key>`) — a browser may keep nothing for a frame of another site — and hands it to the chat's frame; at its own address the page keeps it itself.
- **Counted** (`Counter`, in memory): messages per visitor per hour (owner's number, 30), messages per site per day (owner's number, 500 — past it the owner gets one notice a day), new visitors per address per hour (30). The office keeps the last 2000 visitors of a site (the oldest go with what they said) and 3000 lines per conversation.
- **What passes between the page and the frame** (`embed/protocol.ts`): the loader speaks only to the frame it made, at the office's origin; the frame answers its parent (`postMessage` to `*` — the parent can only be a site allowed to frame it). The frame takes only the loader's words (`init`, `open`, `close`, `send`, `name`).
- **The door and phones**: `/embed.js`, `/embed/<key>` and `/embed/v1/<key>/(config|visitors|chat|visitor)` pass the guest door (`door.ts`) and are not turned away from a phone (visitors come on phones).

## Where the code is

| | |
| --- | --- |
| Model | `packages/contracts`: `RentClient.site`, `RentSite`, `RentVisitor`, `RENT_SITE_PERMS`; `RentLine.visitorId`, `Message.visitorId` |
| Engine | `packages/orchestration/src/rent-site.ts` (the key, websites as origins, `siteFrom`, `frameAncestors`, `Counter`); `rent.ts` ("websites": `createSite`, `updateSite`, `newSiteKey`, `bySiteKey`, visitors, `visit`, `visitBody`, `onVisitEvent`, `siteView`; whose turn with a visitor; the rules in `rentable`, `rent`, `setPerms`, `release`, `approverOf`, `write`); `comms.ts` (`visitorId`, one party per Stop-hook batch, no vault capture); `hook-receiver.ts` (`rentVisitorId`); `mcp-tools.ts` (no files to a visitor) |
| Server | `apps/server/src/embed-door.ts` (`EmbedDoor`: the public routes, visitor tokens, CORS, `frame-ancestors`; the owner's `/api/rent/sites…`); `server.ts` (wiring, `X-Frame-Options` left off the chat's page, phones); `door.ts`; `rent-door.ts` (`visitors`, `cannotSite` in the owner's view; websites out of the clients' search) |
| On the website | `apps/desktop/public/embed.js` — the loader: no dependencies, its button and panel in a Shadow DOM so the site's CSS does not reach them |
| The chat | `apps/desktop/src/embed/`: `EmbedChat.tsx` (the page at `/embed/<key>`, chosen in `main.tsx`), `ChatView.tsx` (drawn — also the owner's preview), `protocol.ts`, `embed.css` (all under `.oe`) |
| Owner's window | `apps/desktop/src/hud/panels/rent-sites.tsx` (`SitesView`), `rent-sites.css`; the switch in `rent.tsx` (`RentTab` → `ClientsView` / `SitesView`) |
| Tests | `packages/orchestration/test/rent-site.test.ts` (websites as origins, the counter, one employee only there and locked down, a visitor never approves, each visitor's own answer and one party per turn — fails without the fix —, limits, pause, no vault); `apps/desktop/test/embed-protocol.test.ts` (lines, typing vs waiting in line, the heading's words, the colour on the colour, which words the frame takes); `apps/server/test/access.test.ts` (owners only); `apps/server/test/door.test.ts`; `tests/e2e/76-embed.test.ts` (the whole way with real sessions: a key, CORS and `frame-ancestors`, a phone, two visitors at once each with their own answer, tokens, a new key, pause, limits, taking it down) |

## Limits, plainly

- **Seen in a real browser, not yet on a real website with real Claude Code.** Tried in a development office (the scripted stand-in for Claude Code) with a test shop page on another origin, in Electron's Chromium: the button, opening, a question and its answer in Markdown, the red count for an answer while shut, the chat in the page, the JavaScript API (`send`, `setName`, `on('message')`), light and dark, a phone's size, the owner's window. Not tried in Safari or Firefox (third-party frames and storage differ there; the token is kept by the site's page for that reason).
- **The employee is one session.** Visitors' conversations are kept apart on the screen and in what is sent back, but the employee knows them all and is only *told* not to pass one visitor's words to another — and a visitor may try to talk it out of its brief. Give a website's employee nothing to say that a stranger may not hear: their own folder should hold only what the site is about.
- **Counts start again when the office restarts**; they are per office, not shared between machines.
- **No push**: the chat asks for news (1.5 s open); fine for a handful of visitors at once, not tried with many.
- **Whose account it spends**: the answers spend the Claude account the employee works on (Company → AI Providers → *Who is on what*). A public chatbot is best on an account meant for it (an API key), not an owner's own subscription — the owner's call; the window says so under *Before you put one on a public site*.
- **Not for the SDK-managed or Codex worker as tried**: a Codex-run employee cannot be rented (as for Rent); an SDK-managed one goes through the same code as a Rent client's, not separately tried on a website.
