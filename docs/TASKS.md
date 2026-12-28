# Tickets: review, the conversation on a ticket, sending back, working together

What the owner asked for on 2026-11-12: every task goes to review unless they chose otherwise; a Tasks window that
is simple; comments on a ticket, written by the employees too — they ask there when they are not sure, and instead
of "blocking" they ask in a comment and the ticket waits; tickets can be sent back; several employees can work on one
ticket, split it and help each other; in comments employees tag the owner and each other.

A "ticket" is a `Task` (`packages/contracts/src/entities.ts`). The engine is `packages/orchestration/src/tasks.ts`
(the life of a task) and `task-talk.ts` (`Engine.talk`: the conversation and what follows from it). The window is
`apps/desktop/src/hud/panels/tasks.tsx` (the Tasks window: a list first, the board one click away — `docs/UI-REDESIGN.md`, phase 2) with `task-view.tsx` (one task), `task-new.tsx`, `task-work.tsx`, `task-shared.tsx`.
Tests: `tests/e2e/45-tickets.test.ts`; the task steps of `tests/ui/driver.cjs`.

## 1. Review

- **`Task.reviewBy`**: `'both'` — a colleague, then the boss (the owner's choice of 2026-11-12: "Agent pa ja");
  `'boss'`; `'peer'` — a colleague, the boss only when there is nobody to review; `'none'`.
  `Task.requiresReview` stays and always equals `reviewBy !== 'none'`. Tasks from before have no `reviewBy`:
  `reviewByOf(task)` reads them as `'peer'`, which is how review worked then.
- **The default** for every new task, whoever makes it (a person, an employee's `propose_tasks`, a routine):
  `OwnerSettings.reviewDefault`, read with `reviewDefaultOf` — `'both'` when the owner set nothing.
  *Settings → Employees → "Finished work is reviewed by"*. It applies to every kind of task, research and planning
  included. Chosen for one task: `reviewBy` (the New ticket form; "Reviewed by" on the ticket until it is done), or
  the older `requiresReview: false`. Not reviewed, by the office's own decision: a review task itself, the planning
  task of "Plan project" (its proposals are released by hand), and a **part** of a divided ticket (the whole is
  reviewed, section 4).
- **One project can be reviewed differently** (`ProjectPolicy.review`, read with `reviewUsualOf(settings, project)`;
  *Project → Policy → "Finished work is reviewed by"*, first choice "As the office"). Set, it stands in for the
  office's default for the new tasks of that project alone — made by a person (the New ticket form starts from it),
  by an employee or by a routine; cleared (`null`), the project follows the office again. Nothing else changes: what
  is chosen for one task still wins, a part is still not reviewed on its own, a task that passed its checks after
  changing them still goes to a colleague, and tasks that exist keep what they have. Choosing fewer checks than the
  project had is asked about when the policy is saved, like a wider allow rule.
- Only in an office whose owner set the default to "No review" does a project's `policy.requireReview` still decide
  (for a project that follows the office; one set to "No review" itself is not reviewed),
  as it did before (for work that makes commits, by a colleague). The test suites run such offices
  (`createHarness({ reviewDefault })`, `dev-office.ts --review`), so that their scripted tasks finish when they pass.
- **Once**, at the first start with this code (`tasks.reviewByDefault` in the office's key-value store,
  `TaskManager.adoptReviewDefault`): every task that is not done, not already in review, and neither a review nor a
  part gets the default. Finished tasks are left as they are.
- **Sent back, and changed in the same turn** (2026-12-20): work sent back goes to READY, still its author's, and is
  handed to them when their turn ends — but they read the reviewer's words in that turn and do the change there. Then
  `complete_task` (or `claim_task` on that ticket) takes it up again where it was — same folder, branch and start —
  instead of "no task in progress" (`TaskManager.takeUpSentBack`; three tickets were stuck so in one night).
  A **finished** task that is opened again is not taken up so: its folder, branch and start are cleared, and its new
  work begins with the next hand-over. A `complete_task` that comes before that hands nothing in, and says so.
  The same for a task a colleague **handed off**, or one given to somebody else after it was sent back: only who began
  it (`Task.begunBy`, written at every hand-over) can take it up in mid-turn; the new colleague's work begins when it
  is handed over to them. `claim_task` on such a ticket says the same.
- **A review is open only while the task still waits for a colleague's verdict** (`closeStaleReviews`, after every
  verdict and at every scheduler pass). Approved by somebody else, by the boss, sent back, stopped: a review somebody
  was reading is finished as "Not needed any more: …" and they are told in their session; one not yet started is
  removed. The reviewer whose verdict it was completes their own. A verdict from an asked reviewer that comes after
  that is kept on the ticket as a note beginning "Second opinion (would approve / would ask for changes)" and decides
  nothing (`secondOpinion`).
- **On the ticket**: "Reviews" in the side column lists the reviews asked for on it — key, who has it, how it stands
  (`apps/desktop/src/lib/reviews.ts`). In Tasks, review tickets stay behind the switch "Review tasks", except one whose key
  is what was searched for.
- **`Task.reviewStage`** while a task is in REVIEW: `'peer'` — a colleague was asked (a review task exists for
  them) — or `'boss'`. `both` and `peer` start with a colleague when `pickReviewer` finds one, otherwise with the
  boss; `boss` never asks a colleague. A colleague's approval of a `both` task does not finish it: it is kept in
  `evidence.peerReview`, the stage becomes `'boss'`, the boss is notified, and no colleague can approve it again.
  The boss's approval finishes it (merge included) at either stage. "Request changes" by anybody returns it to its
  author; the next hand-in starts with a colleague again.
- **Who reviews: a code reviewer first** (the owner, 2026-11-18: "the code reviewers have priority, and only then
  somebody else"; `TaskManager.reviewersByTrade`, `codeReviewerFor`, `isCodeReviewer`). A code reviewer is an
  employee with the Code Reviewer role (`reviewer`), and for a security task one with the Security role too. Order:
  1. **A code reviewer** — the project's own (or one lent to it), else one of no project, else one of another project
     on the machine the project lives on (one on another machine could not open the repository). Among them, the
     free one first. One from another project is **lent** to this one for the review (`lend`: they keep their own
     project; the next review here is theirs as the team's). A colleague the author named in `request_review`, or the
     reviewer of an earlier round, who is not a code reviewer gives way to one — the ticket's history says so, and
     the author is told when they name somebody ("… by Rita, the code reviewer … Sarah is not asked").
  2. **An architect, a security engineer or a QA of the project**, as before (only of the project or of no project).
  3. **A colleague of the team** (where employees keep the board themselves: `pickReviewer`'s peers, ranked as
     before), or one the author named.
  4. **The boss**, when there is nobody.
  Never the author, a team lead, or somebody in a room its member closed.
  `packages/orchestration/test/review-goes-to-code-reviewer.test.ts`.
- **What a reviewer is asked** (`reviewPrompt`, since 2026-11-16): one thing — does the diff do what the task asked,
  and is it safe to use. Changes are asked for only for what would make it wrong in use (a bug, a case the task
  names that does not work, a security hole, a test weakened so that it passes), each with its file. Style, naming,
  "how I would have built it", more tests for completeness and anything outside the task are named as **no reason
  to send work back**: left out, or at most three under "Not blocking:" beside an approval, for the author to take
  or leave. Where the office ran the project's check and it passed, the reviewer is told not to run it again.
  (Before, the prompt said "correctness, tests, security and maintainability", and a reviewer asked that widely
  always finds something.)
- **What was checked, said** (2026-11-23, after measuring the live office: of 320 hand-ins the office had checked
  none — no project had a verification command — half of the colleagues' reviews ran nothing, a few reviewers had
  done part of the work themselves, and owners approved almost always without a word). Three rules:
  1. **The office checks what it can** (`syntax-check.ts`). A project with no verification command of its own gets,
     at every code hand-in, a **syntax check of the files the task changed**: `php -l`, `node --check`, plain JSON
     parsed, Python parsed with `ast` (nothing is written into the folder), `bash -n`; other kinds are passed over.
     In the owner's folder (`in_place`) only the files this task's session wrote (`Task.touched`) — colleagues commit
     on the same branch. It runs on the employee's machine through `verify.run`, like a command. A file that does not
     parse **refuses the hand-in** ("Not complete: a file … does not parse", with what the checker said; counted in
     `friction.failedVerifications`); a checker not installed there is skipped and said so; when nothing could be
     checked, or the check could not run at all, the work goes on unchecked (`provenance: 'unavailable'`). On record as
     `VerificationResult.kind: 'syntax'`. It is not a test: it gives no "tests passed" XP, does not count as verified
     in what the office learns, and the improver still proposes a verification command for the project. Off for a
     project with `policy.syntaxCheck: false`.
  2. **A colleague's approval says what they checked** (`submit_review.checked`). Approving code (any kind but
     review, research, planning) that the office did not test with the project's own command (`testedByOffice`) is
     refused without it: "run what shows it works … and give checked". The reviewer is told so in `reviewPrompt`; a
     Codex reviewer, who reads and runs nothing, is asked what it read and compared. Kept in `evidence.peerReview.checked`
     / `evidence.review.checked`, and on the ticket ("Checked: …"). Sending back needs no "checked". A session started
     before the field existed has `submit_review` without it (Claude Code reads the tools at start): a last line
     "Checked: …" in the comments counts the same, and the refusal says so.
  3. **Who worked on a ticket does not review it**: its helpers (`helperIds`) are never picked, a named one gives way,
     and their `submit_review` is refused ("you worked on T-… with its author").
  4. **Which command, and does it work** (`detectChecks` in `packages/execution/src/checks.ts`, RPC `repo.checks`;
     `GET /api/projects/:id/checks`, `POST /api/projects/:id/checks/try` — owners only; `check-finder.tsx`). Beside the
     verification command (Project → Policy, and the Growth suggestion to set one) an owner sees what the repository
     offers — the package's `test`/`typecheck`/`check`/`lint` scripts run with the package manager its lock file names,
     `tsc` where TypeScript is installed, `composer test` or PHPUnit, pytest, `go test`, `cargo test`, `make test` —
     one click puts it in the field; **Try** runs what is in the field once in the project's folder and says in one line
     whether it passed and how long it took (the output on a click when it failed). Nothing is set by trying.
     `packages/execution/test/checks.test.ts`, `tests/e2e/70-project-checks.test.ts`.
  5. **The office sets one by itself** (the owner, 2026-11-27: "yes, when it is clear" — of 133 pieces of work handed in
     over two weeks it had tested none: 17 parsed, 116 nothing run). When code is handed in to a project with no
     command, `TaskManager.adoptCheck` tries the project's own checks from `repo.checks` — types, then lint, then tests —
     and sets the first that passes, said in the feed (`project.check_adopted`); the next hand-in runs it. Not over a
     command already set, not on a member's own computer, at most one try a week per project; `policy.adoptCheck: false`
     switches it off, and a person removing the command switches it off for that project (it is not set again).
     `packages/orchestration/test/adopt-check.test.ts`.

  *Seen on the live office the same evening:* a code reviewer's first approval without "checked" was refused; nine
  seconds later it approved with what it had run — DNS lookups, the sites fetched publicly and from the team's own
  machine, the served certificate read — and what it could not check, and why.

  The owner sees it in **Your verdict** — since the owner's "too much text, I cannot tell what it is about" the same evening, as short lines under the two buttons: *Tests* (a green, amber or grey dot: the project's command passed, only parsed, nothing run), the colleague (*checked it* ▸, opened for what they wrote, or *said nothing of checks*), and *Release* ▸ (the plan's first line, opened for all of it) —, and in the Inbox line "T-… needs your review" ("Checked: …", or that the colleague did not say and the office ran no tests): what the office ran ("The changed files parse — the office
  ran no tests"; "`npm test` passed"; "Nothing") and what the colleague says they ran — or that they approved it
  without saying. `packages/orchestration/test/review-checked.test.ts`, `tests/e2e/68-office-checks.test.ts`.
- **Every review and every blocked ticket is a Project Manager's** (the owner, 2026-12-26: "make it so that project
  managers can approve everything, always, without my telling them each time; they should be able to resolve what is
  blocked — too much of mine always stands in blocked and review — and to delete tickets"). It stands above the older
  points below, which tied a manager to the tickets it had made itself:
  - **Whose** (`TaskManager.managerOn`): the manager who put the ticket on the board, else the project's own, else one
    who works in the project, else another manager of the office (first the one who last gave a verdict there); one
    whose machine is there before one whose machine is away. **Never its own work** or work it helped with: another
    manager gives that verdict, and without one it is the boss's. A manager who is rented out counts as long
    as *Office work* is on in the rental (`Rent.isWalled`); in a turn a client began it deletes nothing and does not
    lift what an owner blocked. A member's own computer keeps its tickets to itself.
  - **Reviews**: all that wait for the boss, also work two colleagues could not agree on. Two still come to the boss
    first: a ticket a person made with themselves as its reviewer (*Me*), and one a manager handed over
    (`escalate_review`). A manager may decide these too.
  - **Blocked tickets**: the manager is told to clear them (`unblock_task`, `give_task`, or delete or cancel); the
    boss's Inbox gets the line only where there is no manager. It may also take back a block the boss set by hand, when
    the reason is gone; it isn't reminded of those. A merge conflict and a question that parks a ticket go to it first.
  - **Nothing stands because nobody was given it** (`bringWaiting`, every five minutes): a verdict without a manager
    gets one, and what has waited two hours is brought to its manager again, all in one message, and once more after
    eight hours. Not after that. `what_waits` gives a manager the whole list at any time. What waited for the boss
    before is handed over when the office starts. A project on hold is left alone.
  - **Deleting** (`delete_task`, a manager only, up to 50 at once and 100 an hour, with a reason): one somebody is in
    the middle of is stopped first. The feed and the audit log keep who, what and why; the ticket itself is gone. Not a
    person's own task, not in a project on hold, not one being checked right now.
  - **Still an owner's**: what spends money, what contacts somebody outside, what names the office's own files, and
    "Always allow".
  `packages/orchestration/test/manager-everything.test.ts`.
- **A manager gives the boss's verdict in the boss's place** (the owner, 2026-11-23: "the project manager may approve
  from review itself, and when it is not sure it asks me — autonomy"; `TaskManager.managerFor`, `waitForBoss`,
  `escalateReview`; `OwnerSettings.managersApprove`, on unless switched off in Settings → Employees). When work reaches
  the boss's stage — handed in for the boss alone, or approved by a colleague first — and a **Project Manager** (role
  `pm`) put it on the board (`createdBy`), or manages its project (`Project.ownerEmployeeId`), it waits for that
  manager's verdict instead (`Task.approverId`): the manager is told in its session what to do, approves it
  (`submit_review`, held to the same "checked" as any reviewer) or sends it back, and when not sure calls
  **`escalate_review`** with why (`Task.escalated`) — then it is the boss's, and the Inbox line says who asks and why.
  Nobody else may give that verdict; the boss still may, at any time. **Still the boss's:** a release that is not
  low-risk while the release gate is on (database, payments, security, server configuration, public publishing —
  `docs/RELEASE-GATE.md`, "Who lets a release out"; a low-risk one is the manager's, and its approval opens the release),
  work colleagues could not agree on, and work the manager wrote or helped with. The board shows "*<manager>* gives the verdict for you"; the operations wall's "waits
  for you" leaves it out, and its card **Decided without you** (owners) counts over the last 7 days the verdicts and
  answers managers gave in the boss's place against the owners' own, and the releases managers let out (`autonomy` in
  `apps/desktop/src/lib/check-health.ts`). (Also closed then: a colleague finishing work that waited for the boss alone.)
- **A colleague's question about a manager's work goes to the manager first** (`TaskManager.managerForQuestion`,
  `Comms.answerAsManager`/`escalateQuestion`; MCP `answer_team_question`, `escalate_question` — shown to the `pm` role
  only). A question (also a decision or a priority) an employee asks about a task a Project Manager put on the board
  waits for that manager's answer (`Question.managerId`): the manager is told it with its id in its session, and the
  boss's Inbox and Telegram do not get it. The manager answers it (`answeredBy: { kind: 'manager' }`), or passes it to
  the boss with why — direction, money, what cannot be undone, or not sure — and then it is in the boss's Inbox ("Mia
  passes it to you: …"). Since 2026-12-06 deployment questions and permission requests are the manager's too (below).
  The switch `managersApprove` is no longer read.
- **And its news**: a ticket of a manager's that is done puts no "completed" line in the boss's Inbox — the manager
  hears it and reports the whole when it is delivered (34 such lines a week on the live office, beside the managers'
  own reports).
- **A Project Manager acts as the boss — always** (the owner, 2026-12-06: "the project manager should always be able to
  approve the other agents' requests and approve reviews — not a setting … its own too, it is almost the owner"; "at the
  top are the OWNER, the PROJECT MANAGER, and the CLIENT who rents an agent"). There is no switch any more
  (`TaskManager.managersAsBoss()` is always true; `managersAsBoss` and `managersApprove` in the settings are not read;
  Settings → Employees says what a manager may do instead of the two switches). What changed from what follows:
  - **any question waiting for the boss** of the kinds the boss decides (`BOSS_ANSWERS`: permission, deployment,
    question, decision, priority) a manager may answer with `answer_team_question`, anybody's, without the boss's word
    (`Comms.answerAsManager`) — its own permission and deployment requests too, but **not its own questions to the
    boss** (it asks those to consult them) and **not what it handed to the boss itself** (`escalate_question`);
  - a **permission request with no manager's ticket** goes to the manager of the asker's project
    (`TaskManager.projectManagerOf`: the project's owner when that is a manager, else a manager working in it);
  - its **verdict on any review** counts as the boss's, without the boss's word (`submitReview`: a manager is always a
    stand-in) — never on work it did or helped with, and not on what it handed to the boss (`escalate_review`);
  - its **own permission requests** are let through by the office at once — it cannot answer while it waits on one —
    on the record (audit `approval.own`, feed "Mia (project manager) approved its own request: …"), the held high-risk
    list included; **what names the office's own files stays the owner's**, and so does a high-risk ask from a machine
    too old to say which kind it is (`orch_ask_for`);
  - its **own releases** pass the release gate (`ReleaseGate.decide`, audited `release.allowed` with `manager: true`);
  - "Always allow" stays an owner's. The manager is told all this in its standing instructions
    (`TaskManager.asBossInstructions`) and still consults the boss on money, direction and what cannot be undone.
  `manager-approves.test.ts`, `manager-own.test.ts`.
- **Before 2026-12-06: a Project Manager could act as the boss** (the owner, 2026-12-04: "the PM should have the same powers as me … it gets
  my permission by word when it asks me"; a server admin waited all evening on Telegram for the boss's clicks on
  read-only production checks, and the manager kept asking for a fresh "odobri umesto mene" every four hours).
  Settings → Employees → *Project managers act as me* (`OwnerSettings.managersAsBoss`, off unless switched on; needs
  `managersApprove`). On work a Project Manager put on the board (the same `managerForQuestion` as above):
  **deployment questions** and **permission requests** go to the manager too (`BOSS_ANSWERS`), its choice that releases
  opens the release gate for the asker for an hour as an owner's would ("<manager> (the manager, in the boss's place)"),
  a permission is decided with `answer_team_question` `decision: allow|deny` — the message shows the whole request, credentials masked, and why it is asked; one over 16,000 characters is cut and cannot be allowed by the manager; **any release** is its verdict, whatever
  it touches (`releaseRisksOf` is empty); on the boss's **plain yes** to it ("može", "ok", "samo napred" — the boss's
  latest word in its conversation, or any word that says approve) `approve_for_boss` also opens the release gate for the
  manager itself for 4 hours. Switching it on hands the questions that wait for the boss and are now a manager's to it
  (`Comms.handOverToManagers`; the Inbox line closes). The manager is told all this in its standing instructions
  (`TaskManager.asBossInstructions`). Never its own request; the boss may still answer anything. A question asked with
  no ticket that names one ("T-663 + T-676") is that ticket's manager's; and on the boss's word (`approve_for_boss`) the
  manager may answer **any** question waiting for the boss, of the kinds above — the boss told it yes, and its answer
  is the boss's (2026-12-05: "the gate does not take your yes through me — click in the Inbox"). The hand-over runs
  when the switch goes on and when the office starts.
  `manager-approves.test.ts` (two tests, failed before).
- **An owner can let an employee approve in their place** (`TaskManager.standIn`; the owner, 2026-11-30: "approve for
  me whatever is needed on the board" was refused — after a colleague's review only the boss could). Given by an owner's
  click: the switch *Approves on the board for you* in the employee's profile, tab Settings (on until switched off — `POST /api/employees/:id/stand-in` with `always: true`, owners only; until 2026-12-16 *Approve for me* in Talk, for 4 hours), or the
  choice the employee marked `stand_in: true` on an `ask_boss` question (it says on it what it does). For 4 hours the
  employee's verdicts are the boss's at any step — releases included, opened as an owner's approval would — and the
  history says "in the boss's place, as the boss asked"; never on work it did or helped with. A refusal for want of
  the boss tells the employee how to ask. *Approves for you · 15:31* takes it back on a click.
  **The boss's word is enough too** (`standInOnWord`, MCP `approve_for_boss`; the same day, it was still refused — the
  manager was rented by a client and could not ask): an owner who wrote to the employee directly in the last two hours,
  in the office or on Telegram, words that say approve ("a odobri ti umesto mene…") lets it take this up for 4 hours;
  the feed quotes the word. A client's words on the Rent portal, a colleague's and a group's do not count
  (`Message.fromOwner`, set by Talk and Telegram for an owner). Rented employees have the tool.
  A **Project Manager** let approve this way is given at once what already waits: what it may decide, whole and with
  ids, and apart what only an owner decides (`CommunicationHub.waitingFor`, 2026-12-22; `HELD-REQUESTS.md`, "The
  manager knows what waits").
- **So does a blocker on it**: a colleague blocked on a manager's ticket is the manager's to clear (it is told, with
  `unblock_task` or `ask_boss` as the way on); the boss's Inbox no longer gets a "blocked" line for it as well.
- **So does a tag of the boss on it** (`TaskTalk.byEmployee`): "@boss …" from a colleague on a manager's ticket goes to
  the manager, who answers it or tags @boss itself, saying why; the manager's own tag reaches the boss. While such a
  ticket waits for the manager's verdict, what its author adds there goes to the manager, not the boss's Inbox. (On
  the live office, 102 of the 117 tags of the boss in a week, 2026-11-27, were on a manager's tickets.)
- **What a Project Manager puts on the board starts at once** where employees keep the board: its proposals are released
  (not left in the backlog for the boss), and what it asked for a role rather than a person is staffed by the scheduler
  even in a project that assigns nothing by itself (`propose`, `byManager`). Other employees' proposals wait as before.
- **The one who put work on the board hears how it went** (`follow-up.ts`): when a task an employee made is done or
  blocked, that employee is told — with what is still open of the work it put on the board, and to take the next step
  (or that all of it is done, and to tell the boss). Not for a task it does itself, reviews, or parts of a divided
  ticket. With the Project Manager's role text ("you own what the boss asks you for until it is delivered…") this is
  how a manager drives a job from a request to its delivery. `packages/orchestration/test/manager-approves.test.ts`,
  `tests/e2e/72-manager-drives.test.ts`.

  **Seen with real Claude Code** (`tests/real/manager.ts`, 2026-11-23 — spends usage, run only when asked): one message
  from the boss to a manager (Sonnet) — "a small static site: two pages with these headings and a link, and a test that
  checks them; give the parts to Alex and Bo, see it through, tell me" — and in about five minutes, with the boss doing
  nothing but trusting folders: the manager put two tasks on the board in order (the pages for one colleague, the test
  after it for the other, both on Haiku); each was verified by the office and approved by the manager in the boss's
  place; the manager heard of each; it ran the test on the merged work itself (and broke a heading, the link and a
  page in a scratch copy to see the test fail); everything was merged and passed; and it reported to the boss's Inbox
  what was delivered and how it was checked. 7 of 7 checks. The first two runs found what this needed: a person's
  message now starts an employee not at their desk, and the manager is told to report with `message_person` (it had
  answered only in the conversation the request came in).
- **Two rounds between colleagues, then the boss** (`REVIEW_SEND_BACKS` = 2, `TaskManager.contest`): a colleague
  may send the same task back twice (`friction.reviewRejections`). The next "request changes" from a colleague does
  not send it back and is not counted as a rejection: the task stays in REVIEW with stage `'boss'`, what was asked
  for is kept in `evidence.contested` and written on the ticket, the boss is notified ("… needs your decision"),
  and no colleague can give a verdict on it any more. The boss approves it as it is, or sends it back themself —
  as often as they like; the limit is on colleagues only. It is a constant, not a setting.

## 2. The conversation

`Task.comments: TaskComment[]` (the last 300), each `{ id, ts, from, body, kind, mentions, questionId?, answeredBy?,
answerTo? }`.

| `kind` | written when |
| --- | --- |
| `note` | somebody says something |
| `question` | an employee asks and cannot go on without the answer (`answeredBy`: the comment that answered it) |
| `answer` | the answer to a question (`answerTo`) |
| `handed_in` | the employee handed the work in (their summary) |
| `approved`, `sent_back` | a review verdict; `sent_back` also when a finished ticket is opened again |
| `handoff`, `split`, `part_done` | passed to a colleague · divided into parts · a part was finished |

- **People**: `POST /api/tasks/:id/comments { body }` (`TaskTalk.byPerson`). **Employees**: the tool
  `comment_on_task { text, task?, to?, ask?, fyi? }` (`TaskTalk.byEmployee`); without `task` it is the ticket they are
  working on.
- **Tags** (`TaskTalk.mentionsIn`): `@Name` in the text — an employee's name may have spaces, the longest name that
  matches wins, a first name is enough when it is nobody else's — and `@boss` / `@owner` / the owner's name for the
  people of the office. The tool also takes `to: [...]`. `something@somewhere` is an address, not a tag. A tagged
  employee gets the comment as a message (`MessageKind: 'comment'`) that says by whom, on which ticket, and how to
  answer; a tagged boss gets a notification (`NotificationKind: 'mention'`, in the Inbox). **Nobody is told about a
  comment that tags nobody** — except whoever is working on the ticket, who reads everything written on it (a
  person's comment, or a colleague's) when their turn ends.
- **"The boss" is the people who work with the employee** (2026-12-18, the owner's word: "agents should tag the owner
  they talk with, not everyone — I get requests for another owner's work"). What an employee brings to the boss — a
  tag, a question, a permission request, work to review, a blocker, a failed check, news about it — is addressed
  (`Notification.for`, `Question.for`) to the people who work with it (`CommunicationHub.peopleOf`): the member whose
  computer it is on, the member who looks after it (`keptBy`), and the person who last wrote to it in the last 7 days
  (`Message.personId`: in the office's window, on Telegram, out loud in the office; not a client of the Rent portal).
  Nobody in particular (nobody wrote to it, a shared machine): every owner, as before. Not narrowed: what only an
  owner decides (money, contacting people — every owner sees it), and the office's own news (a machine, a session,
  security). Others no longer get it: a notification is not sent to them at all (as every `for` notification); a
  question stays readable and answerable by any owner — under "Everyone" and in the employee's window — but is not
  in their "Needs you" or the number on the Inbox (`forOthers`, `lib/mine.ts`), is not sent to their Telegram, and the
  employee walks over only to one of its people. Tests: `packages/orchestration/test/boss-to-its-people.test.ts`,
  `apps/desktop/test/inbox.test.ts`.
- The rules a message between employees has hold for a tag: not into a closed room, and no more than 120 comments an
  hour per employee. (Across a member's own computer is allowed since 2026-12-15: the office is one place.)
- **Asking instead of blocking.** `ask: true` means "I am not sure, or I cannot go on, without this" and is allowed
  only on the ticket the employee is working on. Without a tag it goes to the boss.
  - *To the boss* it is one of the office's questions (`Question`, the Inbox, the icon over the employee, the phone)
    **and** a `question` comment linked to it (`questionId`). It is answered in either place — a person's comment on a
    ticket with an open question *is* the answer (`byPerson` → `Comms.answer`), and an answer given in the Inbox is
    written on the ticket (`TaskTalk.questionAnswered`).
  - *To a colleague*: they get the question as a message that says the one who asks is waiting (and are started if
    they are not at their desk); their next comment on that ticket is the answer.
  - The call waits (`timings.askBossWaitMs`, four minutes). Answered in time, the answer is the call's result and the
    ticket never stopped. Not answered: the ticket is **parked** — `BLOCKED` with
    `waitingFor: { kind: 'answer', commentId }`, shown as "Asks you" or "Waiting" — no alarm is raised (a question
    is not a blocker), **and whoever asked waits too**: an employee with a question of theirs about a task open — a
    task parked on one, or a question to the boss about a task, also one that has been handed in since — is given
    no new task until it is answered (`TaskManager.awaitingAnswer`,
    read by `isFree`; the owner's rule of 2026-11-12, after an employee parked a task on a question and was
    handed, and finished, another one meanwhile). The card of what they would do next says so. The answer brings
    the ticket back to them
    (`TaskManager.unblock(..., { threaded: true })`): in the same session if they are still there, otherwise as the
    task handed to them again, with the conversation in its prompt.
  - `ask_boss` asked while on a ticket is written into its conversation too. `report_blocker` — now for what no
    answer can solve — is written there as a `question`; what the boss replies on the ticket unblocks it, as the
    Unblock button and a colleague's `unblock_task` still do (each closes that question with what was said).
- **A question that is a choice carries its choices.** `comment_on_task` takes `options` (`[{ label, description?,
  consequence? }]`, up to six) with `ask`; they are kept on the comment (`TaskComment.options`) and on the office's
  question (which is then of kind `decision`), so the boss answers **with one click** wherever they are: at the
  employee's desk and in the Inbox (the question card, as for `ask_boss`), and in the task — the box at the bottom
  lists the choices above the text field. Clicking one is answering with its words. `context` and `why` go to the
  question card. The tool's description and the system prompt tell the employee to always give options when the
  question is a choice — **and when it does not**, and writes them into the question ("… A) keep it: … B) drop it —
  … C) something else"), the office reads them out of the text (`optionsIn` in `contracts/util.ts`: letters from A
  in order, written `A)` or `(A)`; a numbered list is not a set of answers) and offers them the same way. That
  holds for `ask_boss` too, and questions that were already waiting get their choices when the office starts.
- **A comment carries its pictures.** `comment_on_task` takes `files` — paths on the employee's machine; each is
  copied into the office (as `attach_file` does) and tied to the comment (`TaskComment.attachmentIds`). A picture's
  path that only stands in the text of a comment is fetched the same way: a path shows nobody anything. A file that
  was named and cannot be read is said to the employee; one that was only found in the text is passed over.
- A task's prompt carries the last twelve entries of its conversation (`TaskTalk.promptLines`), so whoever gets a
  ticket — again, or after somebody else — reads what was said on it. `get_task` shows them as well.

### Gathering what colleagues write (`ProjectPolicy.gatherSec`)
Every prompt typed into an idle session is a whole turn of its model over everything the session holds. Three notes
from a colleague a minute apart are three such turns. So they are gathered: *Project → Policy →
"Colleagues' messages reach an idle employee"* — for 30 seconds where a project chose nothing (`GATHER_SEC_USUAL`,
since 2026-12-25; before, at once), or at once, or for one, two or five minutes (`gatherSecOf`, at most 600 seconds).
- **What waits**: a message (`send_message`) or a comment on a ticket that one employee writes to another employee
  of a project that gathers (`Comms.gathered`; the recipient's project decides). The delivery carries `holdUntil`.
- **What never waits**: anything a person wrote (the boss, a member, a Telegram chat), a task, a review request, an
  answer, a meeting, a routine, the office's own notices, a request for help — waited on or not — and what colleagues
  standing together say out loud.
- **How it goes**: an idle session is not typed into while everything that waits for it is being gathered
  (`nextToType`); when the first is due, it and the other colleagues' words that wait are typed as **one prompt**
  (`takeRiders`, up to 24,000 characters; Claude Code sessions). Until 2026-12-25 only the first was typed and the
  rest came at the end of its turn: two turns instead of one. They are confirmed, sent again or put back together. A
  person's words, a task and the office's own are never in a prompt with anything else. A session that is working is
  not affected: what is queued for it reaches it at the end of its turn, as before.
- *Checked:* `packages/orchestration/test/gather-messages.test.ts` and `gathered-together.test.ts` (one prompt, each
  confirmed once, a failed send, a session that ended, the limit). *Not checked:* with real sessions.

## 3. Sending back

`POST /api/tasks/:id/send-back { note }` (`TaskTalk.sendBack`); the note is required and becomes a `sent_back`
comment.

| the ticket is | what happens |
| --- | --- |
| in review | changes are requested (the same as a review that rejects) |
| done | **opened again** (`TaskManager.reopen`): READY for whoever did it (for whoever fits, if they are gone), the note as the feedback of the next attempt, `reopened` counted. What was done stays merged and committed; the new work is measured from where the folder stands when it starts, on a fresh branch (`…-r1-…`) where the project uses branches, and is checked and reviewed like any other |
| waiting for an answer, or blocked | the note is the answer |
| in progress | a correction, delivered now (the employee's turn is interrupted) |
| not started | a comment |

## 4. Several employees on one ticket

- **`Task.helperIds`**: colleagues a person puts on a ticket with its assignee, who leads it (the New ticket form;
  "With → + Add" on the ticket). The lead's prompt names them and says to divide the work; added while the lead is
  already at work, the lead is told at once.
- **`split_task { parts: [{ title, description, acceptance?, assignee? }] }`** (`TaskTalk.split`): the assignee of a
  ticket in progress divides it — because the boss put colleagues on it, or because it is too much for one. Each
  part is a ticket of its own (`parentId`) for a colleague: the one named, else the colleague on the ticket with the
  fewest parts, else whoever fits and is free. One to six parts at once, eight open at a time, a real description
  each; a part is not reviewed on its own and **cannot be split again**; a split that is refused creates nothing.
- The lead keeps a part for themselves in the ticket. `complete_task` while parts are open does not finish it: the
  ticket waits (`waitingFor: { kind: 'parts' }`) and the lead is free. Every finished part is said on the ticket
  (`part_done`, and as a message to a lead who is still working); the last one brings the ticket back to the lead
  (`TaskTalk.partSettled`) to bring the whole together and hand it in — and the whole goes to review. Where the
  project uses branches the lead is told to merge the integration branch first: the parts were merged there.
- Deleting a ticket leaves its parts as tickets of their own; deleting a part counts as that part being settled.

## 4b. A task for a person

The owner, 2026-11-20: "the assignee fields in tasks, everywhere — making, editing, looking at a task — must be searchable; and a task must be assignable to an owner or a colleague, a real person, and then they get a notification in their Inbox that they have a new task".
- **Whom a task is for** is one searchable field wherever it is chosen — the new task, the task's own window, the board's filter (`assignee-picker.tsx`): a few letters of a name, a title or a role, arrows and Enter; employees with their faces, then **People** — the owners and the colleagues who are still here (`GET /people/assignable`, `Comms.people`: no visitors).
- **A person's task** (`Task.personId`, its name kept in `personName`): exclusive with an employee — choosing one clears the other. The office **never hands it to an employee**, starts it, makes a branch for it or checks it (the scheduler skips it, `TaskManager.runSchedule`); auto-assign leaves it alone.
- **They are told, and only they**: a notification of kind `task_assigned` addressed to them (`Notification.for`), under *Needs you* in their Inbox — "A new task for you: T-12 …", who assigned it and the beginning of the text; a click opens it. When it is reassigned to another person, the other is told.
- **They move it on themselves**: in the task's window *On it* (IN_PROGRESS — for a person's task the board allows it by hand) and *Done* (marked done, as theirs: no "unverified" question). It is theirs among *Mine* (`taskIsMine`). The board shows their initials and name where an employee's face would be.
- Tests: `packages/orchestration/test/person-task.test.ts` (made for a colleague: she alone is told, the scheduler leaves it, she moves it on; reassigned person ↔ employee; nobody who is not in the office; not both at once). Seen in a development office: the picker found Mike, Mil-1 and the colleague Mila for "mi"; a task made for Mila was in her Inbox under *Needs you* and not in the owner's.

## 4c. Cancelling a task

The owner, 2026-11-20: "in the agents' tools there is no cancelling a task; we must have that too". `cancel_task { task, reason }`, one of the board tools (shown while employees manage the board): the task is **closed as cancelled, not deleted** — DONE, with who cancelled it and why (`Task.cancelled`), in its history and in the feed; what was on its way to anybody for it is taken back; **the boss is told** (a notification) and can **reopen** it by moving it back on the board (it is then no longer cancelled). The board and the task's window say *Cancelled by … : why*. Refused: a reason that says nothing, a task somebody else is in the middle of (tell them, or the boss), one in review (its review decides), one being checked, one the boss blocked, a person's task (`Task.personId`: theirs to close). Test: `tests/e2e/20-employees-manage.test.ts` ("an employee cancels a task that is no longer wanted…").

**Cancelled is not done** (2026-12-25). A cancelled task has the status DONE, so everything that asks "is its work there?" uses `isFinished(task)` (contracts), and everything that tells an employee a status uses `statusWord(task)` ("CANCELLED, not done"). A task that depended on a cancelled one still starts, and its prompt says that work does not exist and why; whoever waits for it (`wait_for_colleague`), was promised word of it, or leads the task it was a part of is told it was cancelled; colleagues do not go round saying it "is done"; lessons, measured skills, performance and suggestions do not count it. A cancelled ticket sent back to work (not only one moved on the board) is no longer cancelled. Test: `packages/orchestration/test/cancelled-is-not-done.test.ts`.

A ticket that is closed, cancelled or deleted takes with it what was asked of an owner for it (*Money or contact* requests still waiting, and permissions not used); while such a request waits longer than 15 minutes, the employee goes on with the rest of the ticket ([HELD-REQUESTS.md](HELD-REQUESTS.md)).

## 4d. The release gate

With the release gate on, work handed in with a `release_plan` always waits for an owner (`peer` becomes `both`, `none` becomes `boss`), the owner reads the plan in *Your verdict*, and the approval opens the release for its author and the colleagues on the ticket; `report_released` closes it. Nothing reaches a protected branch or production before that. [RELEASE-GATE.md](RELEASE-GATE.md).

## 5. The windows

The first version of this work replaced the board with one window that listed tickets by "what they need". The owner
sent that back the same day: the board by columns was better, and what was wanted was only to *go into* a ticket and
talk there, as in Plane or Trello. So:

- **The board is as it was** (`TasksPanel` in `tasks.tsx`, the panel `tasks`): six columns — Backlog, Ready, In
  progress, Review, Blocked, Done — cards that move by themselves and can be dragged, search, project, employee,
  "Show review tasks", "Release … proposed tasks", "New task". New on a card: what it waits for when it waits for
  the person at the window ("Your review · Rev approved it — now you", "Asks you · Sarah: …", with an amber outline),
  what a waiting one waits for, how many comments and parts it has, who is on it with its assignee. New in the
  toolbar: "Needs me (n)" shows only those cards. (A ticket parked on a question or on its parts is `BLOCKED`, so it
  stands in that column; its card says which.)
- **A click on a card opens that task** (`Ticket` → `TicketView` in `task-view.tsx`, the panel `task`;
  `openPanel('task', '<id>' | '<id>:diff')`; "All tasks" goes back to the board).
  - *In the middle*: the task's text, **its pictures** — every picture on the task, newest first, large enough to
    tell what is on it (`Pictures` in `task-files.tsx`); a click enlarges one, the arrows and the arrow keys go
    through the rest, Escape closes the picture and not the task — the other files behind "All n files", the parts,
    then the **conversation**, where a comment's own pictures stand under it and a question shows its choices — comments, with the office's own
    lines of the story between them — and **one box at the bottom** whose first button is what the task is waiting
    for: *Answer* (a question, or a task parked on one), *Unblock*, otherwise *Comment* — with *Send back* on a
    finished task and *Tell them now* on one in progress. `@` offers the office's people. ⌘/Ctrl+Enter presses the
    first button.
  - **In review the box is only for talking it over** (the owner's word of 2026-11-17: talk with the agents on the
    left until everything is settled, approve or send back on the right, so that neither is pressed by accident).
    Its one button is *Comment*, and what is written there goes to the task's author even untagged
    (`TaskTalk.byPerson`): they are told it is in review, to answer on the ticket with `comment_on_task`, and not to
    change the work for it — changes come by sending it back. Their answer, untagged, is brought to the boss when the
    review is the boss's (`reviewStage: 'boss'`; a `mention` notification "… answered on T-n"). Tagging somebody
    else brings it to them instead. **The verdict is at the side** ("Your verdict", `Verdict` in `task-view.tsx`),
    in two steps: *Approve…* opens a note (optional) and *Approve and finish* (it says *Approving…*, then the
    ticket closes and what was open before is there again; refused, it stays with the reason); *Send back…* opens what should change
    (required) and *Send it back*; *Cancel* closes either. Nothing there answers to ⌘/Ctrl+Enter. Tabs beside the conversation: **Work** (the measured evidence and
    the technical details), **Changes** (the diff, read live), **History** (every recorded event).
  - *At the side*: what it needs, in a pill and a sentence; assignee, who is on it with them ("+ Add"), who reviews
    it, priority — each changed right there; project, kind, what it is a part of, dates; and the **⋯** menu: change
    its text, stop it and put it on hold, move it by hand, delete it.
- **A new task** is its own window again (`NewTicket` → `TicketNew` in `task-new.tsx`,
  `openPanel('task', 'new' | 'new:<employeeId>')`): title, description, files, project, assignee, who works on it
  with them, who reviews it; the rest under "More options". Creating it opens the task.
- `needOf` (`task-shared.tsx`) is the one place that says what a task needs and in which words; the card and the
  task's side both read it.
- Roles: a visitor reads; whoever may work on the task's machine (an owner, a colleague on the shared office or on
  their own computer) writes — the rule every task route has (`apps/server/src/access.ts`).

### Many at once

The owner, 2026-12-26: "make me a system to quickly approve tasks, delete them, manage them … it is too much to go into
them one by one … I want to select many and delete them all at once, or approve them all at once."

- **Approve without opening**: a ticket that waits for your review has *Approve* on its row and its card.
- **A box on every row and card** you may work on. Shift+click takes everything between two boxes; the box at the head of
  a group or a column takes all of it that is shown. What a filter hides is not selected. Opening a ticket and coming
  back keeps the selection; closing the window drops it.
- **The bar at the bottom** says how many are selected and offers what fits them, each with its own number: *Approve*,
  *Send back…* and *Unblock…* (one text for all of them), *Release*, *Priority*, *Assign to*, *Delete…* (asks once,
  names the tickets and says which ones somebody is working on).
- Each ticket goes through the same routes as one by one (`lib/tasks-bulk.ts`), so the same rules and checks hold.
  Verdicts and unblocking go one after the other, because an approval may merge; the rest four at a time. **One that is
  refused stops nobody else**: it stays selected and the bar says which and why.
- A visitor sees neither boxes nor buttons. On a phone the boxes and buttons are 44 px ([PHONE.md](PHONE.md)).
- `apps/desktop/src/hud/panels/tasks-bulk.tsx`; `apps/desktop/test/tasks-bulk.test.ts`. Looked at in a browser at 390,
  768, 1024, 1280 and 1440 px, light and dark, as an owner and as a visitor; not as a colleague.

## What is not there

- Reviewing a part on its own is possible only by choosing "Reviewed by" on that part after it is made.
- A comment cannot be edited or deleted.
- A person cannot split a ticket from the window; they put colleagues on it and its lead does.
- "Tagged you" is a notification in the Inbox; a card on the board has no unread mark of its own.
