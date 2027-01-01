# Efficiency — what the employees' work costs, and what keeps it down

Read this before changing how long a conversation gets, what an employee is given after a summary, or how a task's cost
is counted. _Written 2026-12-21, on the owner's goal: spend less, get more done, remember more._

## Where the usage goes (measured)

(For the cost of a finished task on every computer, before and after a date: `scripts/measure-tasks.mjs`.) `nice -n 19 node scripts/measure-usage.mjs [--hours 24] [--until <ISO>]` reads the transcripts Claude Code keeps on
this machine and prints numbers only. The office's server, the 24 hours to 2026-12-21 21:36 UTC, **before** any of
this was live:

| | |
|---|---|
| Steps (one request to the model) | 7,879 |
| Cost, as input tokens | 238.3M (30k a step) |
| – the conversation read again from the cache | 73% |
| – written to the cache | 18% |
| – written by the model | 9% |
| Conversation at a step | 224k on average, 220k median, 367k largest |
| Summaries (compactions) | 47, at 365k |
| Steps with a single tool call | 90% of those that call a tool |

Cost is counted "as input tokens": a cache read a tenth, a cache write double (the one-hour cache), output five times.
The prompt cache itself works — what is not cached is under 1%. What costs is the *length* of the conversation times
the *number* of steps.

Count a message once: a conversation moved to another account is copied there whole. The first try at this counted
each step about seven times; the shares came out right, the totals did not.

## What the office does about it

**1. A conversation is summarised earlier.** `OwnerSettings.compactWindow` (Settings → Employees → *Summarise a
conversation at*; 250,000 unless changed, 0 = Claude Code's own) goes to a Claude Code session at its start as
`CLAUDE_CODE_AUTO_COMPACT_WINDOW` (`SessionRegistry.buildSpec`). Claude Code takes nothing under 100,000 and caps it at
the model's own window. Claude Code's own choice on these models was about 400,000, summarising at 367,000.

Why 250,000: replayed over that day's steps with what a conversation really holds after a summary (105k median; 75k
and 105k tried) and with 0 or 20k tokens read again after each, it saves **12–18%**. Smaller is not safer: at 180,000
the same replay ran from 18% saved to 16% *more* spent, because summaries come one after another. **That was an estimate, and it was too high: measured, it is 0–8%** ("Live").

**2. The work in hand survives the summary.** A summary keeps the thread and loses the exact words. After one (and after
`/clear`) the machine's agent hands over, with the central context, the task as the office has it now: key, branch,
description, acceptance criteria, review feedback, the last five comments, and the goal (`ContextPack.inHand`,
`CentralContext.inHand`; cut to about 7,000 characters, the rest is `get_current_task`). It is not a fact: it does not
change the pack's version and is never announced as a change. Not given at an ordinary start, where the prompt or the
conversation has it. ChatGPT employees do not get it (Codex has no such hook).

**3. Fewer, fuller steps.** Every employee's instructions say that each step reads the whole conversation again: make
independent calls together, join commands, read the part of a file that is needed, keep long output out — and that
checking the work is not what to save on (`prompts.ts`).

**4. The office learns from the cost.** Each report of a session's usage is added to the task it was spent on
(`Task.spent`, `SessionRegistry.spentOnTask`), the turn that hands it in included. A finished task's outcome carries it
(`TaskOutcome.tokens`), so a lesson that changes neither how often work passes nor its friction can still be found to
help: a fifth cheaper, clearly, over at least eight comparable tasks on each side. Dearer never condemns a lesson
by itself. Settings → Growth shows *Tokens per task* once both sides of the comparison have it
(`docs/learning/outcomes.md`).

## Looked at and left alone

- **Alive** (free time and Alive v2's questions): 2.4% of the usage, and 1 turn in 142 came after the cache had run out.
- **Messages between employees**: turns that a colleague's message starts are about half of the usage, but they are mostly
  work. Turns in which no tool was used at all — read, answered, nothing done — are under 5% of the usage, whoever or
  whatever started them. Gathering messages (`ProjectPolicy.gatherSec`, `TASKS.md`): a project's choice, 30 seconds where none was made.
- **A fresh session for every ticket**: saves more on paper, but loses what the employee knows of the code.

## Limits, plainly

- Where exactly Claude Code summarises with a window set by hand is not documented; 33,000 before it is what its own
  choice does.
- The instructions of point 3 are words to a model: whether they change anything shows only in the last line of the script.
- Cost is measured for Claude employees only, and a task that began before 2026-12-21 carries only what came after.
- When an employee talks to somebody while a task is in hand, that is counted as the task's.

## Live

On the server since 2026-12-21, 23:28 UTC (2026.1221.2323). A session takes the 250,000 window when it starts, so those
already running then work without it until their next start.

**Measured, 2026-12-23** (`scripts/measure-usage.mjs`, the 24 hours to 00:17 UTC; beside it the 24 hours before the release):

| | before | after |
|---|---|---|
| Steps | 7,879 | 14,545 |
| Cost, as input tokens | 238.3M | 478.0M |
| Cost of a step | 30k | **33k, 9% more** |
| – read again / written to the cache / written by the model | 73 / 18 / 9% | 46 / 39 / 15% |
| Conversation at a step | 224k | 157k |
| Summaries | 47, at 365k | 463, at 214k |
| Tool calls in a step that calls any | nearly always one | 1.65 |
| Cost of a tool call | 34k | **25k, 28% less** |

What it says, and what it does not:

- **A step did not get cheaper.** Conversations are a third shorter, as meant, but the first step after a summary writes
  the conversation to the cache anew, and those steps alone were 15% of the usage (3% before).
- **The window itself saves 0–8%**, not 12–18%: that day's steps replayed with a summary at 214k, against one at 367k.
  (The replay comes out 12–29% above what the day really cost, so only its comparisons are worth anything.)
- **A window of 250,000 summarises at about 214,000, not at 250,000**: the estimate had counted with the latter. In the
  replay a summary at 250k is 0–4% cheaper than one at 214k, with a quarter fewer summaries. A setting of
  about 285,000 would give that; not tried.
- **Work grew the conversation three to four times faster** per step (4k against 1k), so summaries came every 31 steps
  instead of every 168.
- **A tool call costs 28% less because more of them share a step.** Whether that is the instruction of point 3 or the
  newer model nearly every employee moved to the same evening cannot be told from these figures. The two days' work was
  not the same either.

## Colleagues' words in one turn (2026-12-25)

**Measured**, seven days on the office's server: 14,071 comments on tickets made 20,136 messages to colleagues; 10,515 times
something was typed to an employee who sat idle, each time a turn that reads the whole conversation. Replayed with the
times the words were written: gathered for 30 seconds, 1,331 of those turns would not have been needed; for 60, 1,992. And
433 times what was handed over at a turn's end had been waiting before that turn began.

**What the office does**: it gathers colleagues' words for 30 seconds in every project that chose nothing (before: only in the
four that asked for it), and types what waits as one prompt (`takeRiders`). Thirty and not sixty: two thirds of the gain, for
half the wait. A request somebody stands still for, a person's words and a task go at once. How much it saves in tokens is not
measured.

**Seen with real sessions** (2026-12-25 21:14 to 2026-12-26 13:15 UTC): of what employees wrote to each other, 190 messages were typed
to an idle colleague, as 119 prompts; 42 prompts carried two to six messages. On 2026-12-22, before it, 2,795 were typed as
2,678. "One prompt" is counted as the same recipient confirming within 1.5 seconds. Fewer turns, then; what that saves in tokens is not measured.

**Two things that are not worth it** (the same week, about 1,800M in all): joining tool calls that only read (44M at the very
most), and keeping the office's most used tools loaded. Employees look tools up 2,500 times a week, 1,095 times in a step of
its own (43M); but a description that always stands there is read in every step: the ten most asked would cost 13M and save 8M,
and the best choice of tools gains 2.4M.

## Where the cache writes come from (measured 2027-01-01)

The office's server, seven days, 9,761 steps, 42.3M tokens written:

| | times | share of what was written | each |
|---|---|---|---|
| the first step after a summary | 187 | 27% | 60k |
| a step that grew by less than 5k | 8,418 | 23% | 1.2k |
| the cache gone after more than an hour | 81 | 22% | 115k |
| a step that grew by 5k to 20k | 976 | 21% | 9k |
| a step that grew by more than 20k | 90 | 6% | 27k |

(The rest, under 1%: new conversations and one shorter pause.) After Claude Code's own summaries about 32k of the conversation is left and about 64k is written (medians): the other half is what every conversation is given again, such as
instructions, the office's context, lists of tools and skills. Of 69 summaries begun by hand or by the office (at rest), 10 were never used.

**Found on the way: the Artifact tool was never off.** The owner switched the account's connectors off for employees on 24 December.
Mail and documents went; the tool that publishes pages on claude.ai stayed, with its server's instructions and some 45 tool names, because
`--strict-mcp-config` does not cover it. A session's settings now say `enableArtifact: false` under the same switch. Worth little: about
5,000 characters a conversation. **Not live yet, and not seen in a real session**: Claude Code's documentation names the tool, not the server.
The account's synced skills stay listed: the setting that stops them can move them to the trash of the owner's own account.

## A summary at rest (2026-12-24)

The provider keeps a conversation in its cache for an hour after its last step. Reading it from there costs a tenth of an
input token each, writing it anew two. Whoever is written to after 61 minutes pays for the whole conversation again.

**Measured**, seven days on the office's server: 485 rests of more than 50 minutes; 395 of them ended with new work, 231
with the cache gone. In the last 24 hours 22 such wakings wrote about 135,000 tokens each, 38% of all that was written to
the cache. (This page used to call it "about 5% of the usage" and leave it alone. The choice Claude Code offers when an old
conversation is resumed comes only at a start, and its summary reads everything without the cache.)

**What the office does** (`packages/orchestration/src/rest-summary.ts`): once a minute it looks for an employee who has
rested for 50 minutes (less, if sessions are put to sleep sooner) in a conversation of 120,000 tokens or more that is still
cached for at least three minutes, and types Claude Code's own `/compact`. Afterwards they are given what they get after any
summary. Left alone: a turn that is on, an approval that waits, a command in the background, something on its way to them, a
meeting, a person at the terminal, a person's own session, an input box that is not empty or cannot be read, a cache
of five minutes (extra usage, an API key), SDK and ChatGPT employees. What arrives meanwhile waits until the summary is
there, four minutes at most. One line in the log for each: `summary at rest: <name>, 41 s`; and one when only the input box
kept it from being done.

In its first 45 minutes on the server it did nothing for anybody: Claude Code writes the session's name into the line above the
input box (`────── Kira ─`), and `inputBox` (`comms.ts`) knew only a plain line. Read rightly since the same day.

**Left alone for no reason (found and fixed 2026-12-25).** In the first 16 hours 10 of 29 times the log said "input box is
not empty or cannot be read". Claude Code proposes a next prompt in the empty box, in dim letters, and the office asked
the machine for the screen without its colours, where that reads like words typed and not sent. It asks for the colours
now (`term.history`, `colours`) and takes dim text out (`withoutDim` in `comms.ts`). With an agent from before that, the
last picture of the screen decides, when the same words stand in the box now; without one the conversation is left alone.
Checked with a real tmux and a made-up screen; that a proposal was what stood there in all ten was not seen. The Builder's
`see_terminal` read it wrongly in the same way.
The first summary after the fix (2026-12-25): 213,670 tokens became 28,463. Whether a proposal stood in that box is not known.
A summary that takes one or two seconds is a real one: Claude Code had prepared it beforehand (`precomputed` in its record).
**Seen at work** the same day: from the fix until the evening all four employees who rested 50 minutes over 120,000 tokens were
summarised, and nobody was left alone because of the input box (before: 10 of 29). The others who rested had 89,000 to 118,000.

**A routine that keeps the cache warm: looked into and left as it is (2026-12-25).** A routine every 30 minutes with nothing
to do is one step, about 20,000 (counted as input tokens) in a conversation of 180,000; its employee never rests 50 minutes,
so never gets a summary. One in between would cost about 230,000 (reading it, writing it, and the first step afterwards)
and save about 9,000 a run: 25 empty runs until it pays. Running it every hour or two is dearer still: the cache is gone
each time, and the conversation is written anew.

**Seen** the same evening: two employees, 31 and 37 seconds. The one looked into went from 173,890 tokens to 33,645 by Claude
Code's own count. The summary read 173,877 from the cache, wrote 11 to it, sent 2,158 new and answered with 5,541: about 47,000
counted as input tokens, where writing that conversation anew costs about 348,000. The office's context and the ticket stand in
what the employee was given afterwards. The next step still writes the shortened conversation and Claude Code's own part, so
the saving is smaller than the difference of those two; an employee who is not written to again has cost the 47,000 for nothing.
The first step after it came six minutes later, when an owner walked up: 19,019 read from the cache, 88,001 written, most of
it not the conversation but Claude Code's own part (tools, skills) and the office's context. Within the hour the long
conversation would still have been cached, so this one cost more than it saved. Since then a conversation just summarised counts as one no
longer cached (`Mind.tooDear`): no break and no small talk is asked of it. A person or work wakes it as before.

That did not hold at first: the note was written on the stored session and then lost, because the hook that brought the news stored its own copy after it. Seen the same evening, when two employees were summarised a second time four minutes after a restart of the office. The note is now made on that copy, for every summary, Claude Code's own too. Live since the evening of 24 December.

- How long a conversation is and until when it is cached comes from the transcript, with the usage
  (`SessionUsage.context`); a computer whose agent is older does not say it, and nothing is done there.
- The switch: Settings → Employees → *Summarise a long conversation while its employee rests* (`compactAtRest`, on).
- **Expected: about 4% of the usage** (73M of 1,811M in seven days, counted as input tokens), from replaying seven days of
  transcripts on the server with 107,000 tokens after the summary, as in the first case seen; the summaries nobody came
  back to are included. The first estimate said 5–7%, with 50,000–70,000 left. At 75,000 it is 6%. Most of it comes from
  the later steps reading a shorter conversation, less from the first one. An estimate, not a measured saving.
- **Why 120,000**: the same replay with 75,000, 90,000, 107,000 and 120,000 left. From 120,000 to 140,000 it saves the most
  or close to it in all four; from 100,000 it saves less in all four. It was 100,000 for its first evening.
- **The price**: a summary keeps the thread and loses exact words, now also for those who only waited.

## A word that asks nothing (`fyi`, 2026-12-24)
Measured over seven days: turns begun by a colleague's comment were 30% of all usage, about half of that count of turns
used no tool at all or only wrote a comment back (5% of all usage). So `comment_on_task` and `send_message` take
`fyi: true` (`Message.fyi`):
- **At rest or away**: nothing is typed and no session is started. It waits with the message's own state, `queued`, also
  over a restart of the office. It does not count as something on its way (`pending`): sleep, a summary at rest and free
  time go on as if it were not there.
- **In a turn** (it began, or the message came during it): shown after the next tool call, as a person's words are
  (`noteMidTurn`), but it never interrupts and never keeps the turn going. Whatever else is handed over at the turn's
  end takes it along.
- **Awake twelve hours without a turn**: typed by itself after all.
- Where nothing can be shown in the middle of a turn (Codex, the SDK worker, an older agent on the machine), it goes at
  the end of the turn, and at rest it waits in the same way.
- **A text with a question mark is brought as ever**, and the sender is told (`asksSomething`). `ask: true`, an answer to
  somebody's question, a request and anything a person writes are never `fyi`. The boss is notified as always.

Whether it saves what is hoped depends on employees using it; the tools' descriptions and the start instructions ask for
it. **Used from the first evening** (15 hours to 25 December, morning): 118 of 307 messages between employees, by seven
senders. 117 were read: 90 in the middle of a turn that was running anyway, 25 with a Codex worker's next prompt, 2 by
`check_messages`; half within 5 minutes, nine in ten within an hour, the longest after 6 hours. One still waited for
somebody away.

What it saves is not settled. On the server's own sessions, turns begun by a colleague's message were 33% of usage in the
night before and 5% in the night after, but these are two nights with different work (154 and 121 turns), and most
of the 118 went to members' computers, whose usage is not in that count. To be measured again over whole weeks.

**Breaks and visits** (`Mind.tooDear`): an employee with 50,000 tokens or more whose cache has run out is asked neither
about its free time nor about a visit. In the same seven days 36 such questions cost about 9M of the 49M all of them
did. Promises, a hand offered to somebody stuck, and *Calm* (which asks no model) are not held back.

## What is put in front of every conversation (measured 2026-12-24, 24 hours, 115 conversations)

- **MEN's hand-over came twice** at 34 of 42 starts and summaries: the account folder has MEN's hooks and the office adds
  its own, written differently. That was about 163,000 characters a day, a fifth of what the hooks add at a
  start; a small part of the whole usage. Fixed in the launch plan (`MEN.md`, "How a session gets it"); a session takes
  it at its next start. **Not yet seen in a real session.**
- **Lists nobody asked for**, average per time given: the tools that can be loaded 16,400 characters, the skills
  14,800, the instructions of MCP servers 7,700, the kinds of helpers 5,100. They are read again at every step.
  - *Skills*: in 14 days and 690 conversations a skill was called 7 times. A session now lists every skill by name with the
    first 200 characters of its description (`SKILL_WORDS_CHARS`, Claude Code's `skillListingMaxDescChars`, its own is
    1,536). A skill that is called is still loaded whole. A project's own skill should say in its first sentence when it
    is for.
  - *Plugins of the Claude account* (sales, law, finance, design…): one of the account folders on the server holds 29 of them,
    337 skills in the list, about 11,000 tokens at every step of a session there; in the same 14 days none of their skills was
    called. **The saving is small for the office as a whole**: over seven days 9% of the steps carried that list, under half a
    percent of the usage. The first estimate, 3%, counted every session as if it did, and was wrong. Since 2026-12-24, on an owner's word, a session on the office's machines starts without them: its own
    settings file names each as `"<name>@synced": false` (`syncedPlugins` in `packages/execution/src/claude.ts`, read from
    the account folder at the start). Nothing changes in the account or in the owner's own sessions. Claude Code's own
    skills and the account's document skills (`anthropic-skills`) stay. A plugin added to the account while a session runs may show in that
    session until its next start. SDK-managed workers and members' own computers are not changed. **Seen in one real session** (2026-12-25, one that was resumed): all 29 named off,
    no skill of theirs in the list it was given, the document skills there, the account's folder still with its 29 and nothing thrown away.
    What it saves per step has not been measured on it: a resumed conversation still carries its old list until it is summarised.
  - *Tools and MCP instructions* that come from the owner's connectors: off since 2026-12-24, by the owner's choice. The same
    switch rules the plugins: Settings → Employees → *Employees also get your MCP servers, connectors and plugins*. In the same session the connectors' tools (mail, documents) and their
    instructions were gone.
- **Answers of the office's own tools.** `check_messages` gave 27,000 characters on average: a message put into the
  conversation was never marked as read, so the first look brought all the old ones again. Now it brings only what is not
  known to have arrived. `vault_list` without a query, over 40 entries, gives names and says to ask with a query (it was
  up to 42,000 characters).

## What is written to the cache, by cause (measured 2026-12-25, 72 hours)

13,095 steps, 414.5M as input tokens (32k a step): 48% read from the cache, 39% written to it, 12% written by the model.
59% of the steps that call a tool call one (90% on 21 December), 1.59 calls a step. The conversation is 160k at a
step (224k then). The cost of a step has not gone down with it (30k then, a busier mix of summaries now).

| Why it was written | Steps | Share of what is written |
|---|---|---|
| The conversation grew by a step's own results | 12,420 | 50% |
| A summary: what is left is written anew | 599 (about 375 summaries) | 35% |
| More than an hour of rest, the cache had run out | 91 | 14% |
| Anything else (a changed model or version, a cache lost for no reason) | under 10 | under 1% |

- **The cache is not being lost.** What looked like 218 losses within five minutes were the first steps after a summary.
- **A summary is dear**: about 215k read, 9k written by the model, some 75k written anew. By that estimate all of them
  together are near a fifth of the usage. A larger window means fewer of them and a longer conversation at every step;
  the two about cancel out (the replay above), so the window stays the owner's choice.
- **After a summary a conversation starts at 102k** (median of 373), not at the summary's 9k: the fixed part, the
  lists of tools and skills, the instructions, the office's context and the last messages Claude Code keeps come with it.
- **Without the owner's plugins and connectors the lists are half as long** (characters, median, listings of 24 December
  after noon against 25 December after noon): skills 21,540 → 11,109, tools to load 17,392 → 10,937, servers'
  instructions 6,849 → 3,501. Together about 20,000 characters, roughly 5,000 tokens less in every step of every
  conversation, some 3% of its length. Few listings yet after the change (8 to 13), and the tokens are estimated from
  the characters.

## Tests

`packages/execution/test/men-launch.test.ts` (hooks once, the skill list), `synced-plugins.test.ts` and `packages/orchestration/test/plugins-off.test.ts` (plugins), `packages/orchestration/test/waits.test.ts`
(`check_messages`, `vault_list`), `packages/orchestration/test/compact-window.test.ts`, `rest-summary.test.ts`, `fyi.test.ts`, `packages/execution/test/transcript-usage.test.ts` (a summary at rest), `context.test.ts` (in hand), `task-spent.test.ts`,
`learning-outcomes.test.ts`; `tests/e2e/61-context.test.ts` (a compaction in the middle of a task — fails without the
agent's half).

## What tools give back: measured and left as it is (2026-12-24)

A week of conversations, each result counted as written once and then read from the cache in every later step until a summary:

- **Command output: 9.7% of all usage.** Most commands give little; outputs over 10,000 characters are a tenth of them and cost 3.9%,
  those over 20,000 cost 1.2%. Claude Code cuts at its own limit (the office sets none). A lower one was not set: a cut output that is
  needed after all costs another whole step, by estimate about half of what the cut saves. This was reckoned, not tried.
- **Reading a ticket (`get_task`): 1.9%**, 10,300 characters on average, half of it the conversation on the ticket. It is not shortened:
  conditions of an approval often stand in a later comment. Only a tenth of the readings repeat one in the same conversation, so leaving
  out what was already shown would save about 0.1%.
- Every other tool is at 0.3% or less.

## Looked at and left: moving a session to another folder (2026-12-25)

An employee given a task in another folder is stopped and resumed there. The question was whether that throws the prompt cache away. It does not: of 69 such moves in a week that could be read, 20 came within an hour of the last step with more than 120,000 tokens in the conversation, and on average the next step read 133,000 tokens from the cache and wrote 23,000. What costs is a pause of more than an hour, with or without a move, and that is what the summary at rest is for. Nothing built.

## The first day after the changes of 24-25 December: no comparison (measured 2026-12-26)

The plan was to compare one ordinary working day with the days before. From 2026-12-25 21:15 to 2026-12-26 21:15 UTC 99 tasks were started, but **98 of them by employees on members' own computers**: `measure-usage.mjs` reads only the transcripts of the machine it runs on. On the server it was a quiet day again, and part of its steps are the Builder's own.

| Server only | 24 h to 26 Dec 21:45 UTC | 24 h to 25 Dec 21:16 (quiet) | 72 h to 25 Dec |
|---|---|---|---|
| steps | 1,139 | 772 | 13,095 |
| tokens as input, a step | 26k | 27k | 32k |
| written to the cache | 34% | 36% | 39% |
| tool calls a step | 1.41 | 1.19 | 1.59 |

**These numbers show no saving**: about a quarter of the steps of an average day in the 72 hours, by other employees at other work.

First hand-ins judged by a colleague (all machines): 42 of 47 passed (89.4%); 87.1% of 673 from 8 to 25 December, 87.3% of 150 in the last 72 hours of it. Two points on 47 is one task: no difference shown.

The days to 1 January were no better (0 to 18 tasks a day started on the server), so the comparison was made another way: below.

## Before and after 25 December, on every computer: a typical task costs the same (measured 2027-01-01)

`node --no-warnings scripts/measure-tasks.mjs --cut 2026-12-25T21:15Z` compares finished tasks by the tokens the office recorded on each (`Task.spent`, weighted as `TOKEN_WEIGHTS`), so members' own computers count too. Tasks started from 19 December, when that record began, to 1 January 21:00 UTC:

| | before | after | 95% range of the change |
|---|---|---|---|
| finished tasks with a measured cost | 330 | 370 | |
| median, million weighted tokens | 0.66 | 0.78 | -7% to +40% |
| mean | 2.03 | 1.38 | -49% to -7% |
| share of the dearest tenth | 63% | 37% | |
| sent back by a reviewer | 7.0% | 5.1% | |
| blocked at least once | 12.1% | 3.8% | |

- **No saving on a typical task.** The 11 employees with five or more tasks on both sides: 5 cheaper, 6 dearer, on average the same (+0.5%).
- **The mean fell because there were fewer very dear tasks.** Whether the changes did that is not shown: most work moved from the server to members' computers in the same days, and the tasks were others.
- Of the weighted cost after 25 December, 45% is writing to the cache, 39% reading from it and 15% output. All cache writes are weighted as one-hour ones.
- A task's history shows many `IN_PROGRESS` lines; they are notes (evidence added, lessons carried), not interruptions. Do not read them as restarts.
