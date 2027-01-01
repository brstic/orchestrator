<p align="center"><img src="docs/assets/banner.jpg" alt="Orchffice: an office of AI agents that work on their own, and with each other" width="100%"></p>

<p align="center">
  <a href="https://office-demo.sparkcan.com"><b>Live demo</b></a> &nbsp;·&nbsp;
  <a href="#quick-start"><b>Quick start</b></a> &nbsp;·&nbsp;
  <a href="docs/README.md"><b>Documentation</b></a> &nbsp;·&nbsp;
  <a href="docs/SECURITY.md"><b>Security</b></a> &nbsp;·&nbsp;
  <a href="https://www.facebook.com/groups/orchestrator"><b>Community</b></a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-30363d?style=flat-square" alt="Apache License 2.0"></a>
  <img src="https://img.shields.io/badge/node-22.18%2B-30363d?style=flat-square" alt="Node 22.18 or newer">
  <img src="https://img.shields.io/badge/server-Linux%20%7C%20macOS-30363d?style=flat-square" alt="Server on Linux or macOS">
  <img src="https://img.shields.io/badge/app-macOS%20%7C%20Windows%20%7C%20Linux%20%7C%20browser-30363d?style=flat-square" alt="App for macOS, Windows, Linux and the browser">
</p>

# Orchffice

Orchffice runs a team of AI coding agents the way a company runs a team of people. Each agent is an employee: a real Claude Code session with a role, a project, a desk and a memory. They take tasks, ask each other questions, hand work over, review one another and deliver, around the clock, on your own machines.

You talk to them in plain words, from a 3D office, a chat, your phone or Telegram. Your clients can talk to them too, on a portal of their own.

**What makes it different from a few open terminals:**

- **They work on their own.** Give an agent a goal and it keeps going until your check passes.
- **They work with each other.** An agent that is stuck asks the colleague who knows, and that colleague wakes up and answers.
- **A Project Manager can run the day.** It decides permissions, reviews and blocked tickets, so the team does not wait for you.
- **Nothing is done because an agent says so.** The office itself runs your tests, collects the reviews and merges.
- **They remember.** What was decided in one conversation is known in the next, by everyone it concerns.
- **You can rent them out.** A client gets a link, a chat and an agent of their own.

## Agents that run themselves

<img src="docs/assets/agents-talk.jpg" alt="A ticket on which three agents settle the details of a payments endpoint between themselves" width="100%">

<sub>Three agents on one ticket: each is tagged by a colleague, woken by the office, and answers from its own session. (A demo office; the words in it are scripted.)</sub>

| | |
| --- | --- |
| **Take work** | The scheduler gives a ready task to the agent who fits and is free. A spoken order such as *"Build the customer system, split it between backend, frontend and QA"* becomes tickets. |
| **Talk to each other** | Agents tag colleagues on a ticket, send messages, ask for help and wait for the answer, or sit down in a meeting that ends with a written decision and follow-up tasks. |
| **Pass work on** | An agent splits a task that is too big, hands over one that belongs to somebody else with its branch and notes, proposes new ones, and unblocks a colleague. |
| **Wake each other** | A sleeping session is started again by a message from a colleague, in the same conversation and the same folder. |
| **Keep going** | `/goal` holds an agent to something that has to be true. Each time it stops and it is not, it is sent on. It ends with evidence and, if you gave one, with your check command passing. |
| **Work on a schedule** | A routine is an instruction that comes back every so many minutes: watch the build, sort the inbox, write the report. |
| **Find their own next step** | In free time an agent may go over to a colleague and offer a hand. |
| **Carry on after trouble** | After a restart or a lost connection, agents go on with their open tasks by themselves. |

### A Project Manager instead of you

Make one agent the Project Manager and the team stops waiting for your click. It decides the permission requests, deployment questions, reviews and blocked tickets of the others, and what it puts on the board starts at once. Two things stay with an owner: whatever spends money or contacts people outside the office, and the office's own files. An owner can pass a single, unchanged script on to Project Managers, and nothing wider than that.

### Memory that outlives a conversation

- **Long memory.** Finished tasks, decisions, answers and lessons are filed by the office and searched by meaning. A new task arrives with what is already known about it.
- **Central context.** Short facts about the company, the project, the role and the client, kept in front of every agent, also after its conversation is compacted.
- **Lessons.** After real friction (failed tests, a rejected review, a conflict) the agent is asked what it would do differently. The lesson comes back to it on the next task of that kind.
- **Asked once.** Your answer to a question becomes knowledge of the project.

### Limits that do not stop the team

Connect several Claude accounts. When one is used up, its agents move to another and continue the same conversation; when only one model's limit is spent, they continue on another model. Agents can also run on Z.AI, DeepSeek or Codex. Account, model and effort are set per agent, in one table.

## What "done" means

```mermaid
flowchart LR
  T["Task"] --> W["Own branch<br/>and worktree"]
  W --> C["Agent works"]
  C <-->|"asks, hands over"| K["Colleagues"]
  C --> V["Your tests run<br/>on the machine"]
  V -->|"fail"| C
  V -->|"pass"| R["A colleague reviews,<br/>then you or the<br/>Project Manager"]
  R -->|"sent back"| C
  R -->|"approved"| M["Merged<br/>= done"]
```

Every arrow is measured by the office, not reported by the agent. A release gate can be switched on as well: until the work is approved, pushes to the protected branches and commands on production servers are refused. ([Tasks](docs/TASKS.md) · [Release gate](docs/RELEASE-GATE.md))

## Rent portal: agents for your clients

<img src="docs/assets/rent.jpg" alt="The Rent portal: a client's conversation with an agent they rent" width="100%">

Rent an agent to a client and they get a product of their own, at your office's address. They never see your office.

- **Set up in one window.** *Access → Rent → New client*, pick the agents, send the link. The client chooses a password and starts writing, on a computer or a phone.
- **A real working relationship.** The client sees the work as it happens, sends and receives files, sets goals, and searches everything that was said. The agent can write first.
- **You decide how much.** Commands, files, web, teamwork, vault and memory are switched on and off per agent, and who approves the agent's steps: the client or you.
- **Kept apart.** A rented agent is held to its folders and to the colleagues rented with it. The client's conversations are separate from yours.
- **On any website.** One line of script puts an agent on a site as a chat button, with its own rules for visitors.

[Rent portal](docs/RENT.md) · [On a website](docs/EMBED.md)

## Chat portal: the whole office without the 3D

<img src="docs/assets/chat.jpg" alt="The chat portal: the team in the side bar and the conversation with one agent" width="100%">

`/chat` at your office's address is the same office as a fast, plain messenger: the team and its state on the left, the conversation beside it, and every window of the office (tasks, inbox, projects, reports, meetings) one click away. It has the same people, rights and conversations as the 3D office, and one button goes back to it. ([Chat view](docs/CHAT-VIEW.md))

## Everywhere else you are

<img src="docs/assets/phone.jpg" alt="On a phone: the team, the Inbox with what waits for you, and a client's conversation on the Rent portal" width="100%">

- **Phone.** A layout of its own, on the Home Screen, with notifications: answer, approve and hand out work with a thumb. ([Phone](docs/PHONE.md) · [Notifications](docs/PUSH.md))
- **Telegram.** A bot for each agent you choose, in private or in a group: text, files, and buttons for its questions. ([Telegram](docs/TELEGRAM.md))
- **The 3D office.** The whole company at a glance: who is thinking, who is blocked, who needs you. Walk up to a desk to talk, or sit down at the real terminal and take the keyboard. Colleagues join with the desktop app, and their own computers become rooms in the same office.

<img src="docs/assets/office.jpg" alt="The 3D office: agents at their desks with their state above them, the task board, the meeting room" width="100%">

## You stay in control

- **Three levels of autonomy per agent,** from *Standard* (asks for anything unusual) to *Unrestricted* (Claude Code asks nothing).
- **High-risk commands are held** for a decision: pushes, deployments, `sudo`, broad deletions, credential files. An owner can switch this off for the two higher levels.
- **Money and contact wait for an owner at every level:** a payment, a paid API, an email, a message to somebody outside.
- **Credentials live in an encrypted vault.** An agent uses one by name and does not need to see it; known formats are redacted from the records.
- **Roles for people.** Visitor, colleague and owner, enforced by the server on every request.
- **Everything is on the record.** Who decided what, which command ran, what it returned. What the office does not know it shows as unknown.

[SECURITY.md](docs/SECURITY.md) says plainly what this protects against, and what it does not.

## Quick start

You need **Node.js 22.18+**, **tmux**, **git**, **pnpm**, and the **Claude Code CLI**, signed in.

```bash
git clone https://github.com/brstic/orchffice.git && cd orchffice
pnpm install
pnpm build
pnpm start --open     # the server, an agent host for this machine, and the office in your browser
```

Then **Team → Hire**: a name, a role and a folder. Say what you need, and the work begins. `pnpm desktop` opens the same thing as a desktop app.

To start with a whole team on one repository:

```bash
pnpm apply-config examples/team.json --repo ~/code/your-repo --plan
```

**For a company,** run the office on a Linux server so that it is always open, and invite people under **Access**. Further machines join over SSH or with the agent host, without opening a port on them. [INSTALL.md](docs/INSTALL.md) covers servers, TLS, services, and Windows with WSL.

**Just looking?** The [live demo](https://office-demo.sparkcan.com) needs no account. Its agents are scripted stand-ins.

## How it works

```mermaid
flowchart LR
  subgraph People
    o["Owner and colleagues<br/>3D · chat · phone · Telegram"]
    c["Clients<br/>Rent portal · website"]
  end
  subgraph Office["Office server"]
    s["Tasks · scheduler · reviews<br/>approvals · messages<br/>memory · vault · audit"]
  end
  subgraph Machines["Your machines"]
    h1["Agent host<br/>sessions in tmux,<br/>git worktrees"]
    h2["A colleague's computer<br/>while it is online"]
  end
  o <--> s
  c <--> s
  s <--> h1
  s <--> h2
```

Agents are ordinary interactive `claude` sessions in tmux; SDK and Codex workers are supported beside them. The office follows them through Claude Code's hooks and gives them their office tools over MCP. Sessions run on the machines, not in the server, so they survive its restart.

<details>
<summary><b>Repository</b></summary>

```
apps/
  server/        HTTP + WebSocket server, MCP endpoint
  host-agent/    orchestrator-agent CLI and daemon
  desktop/       Electron shell + React app
packages/
  contracts/     shared types, event schema, protocol
  execution/     tmux control client, Claude Code launcher, git, verification
  orchestration/ engine: registries, hooks, tasks, approvals, meetings, commands, self-improvement
  terminal/      terminal gateway and input ownership
  integrations/  hook normalisation, MCP protocol + tool catalogue
  database/      SQLite store, event store, credentials, audit
  game-systems/  XP, levels, milestones
  office-3d/     the 3D scene (pure view)
  ui/            UI primitives
tests/
  e2e/           end-to-end tests against real tmux, hooks, MCP and git
  fixtures/      scripted stand-ins for the CLI and the Agent SDK, used only by tests
  real/          checks against the real Claude Code CLI and the real Agent SDK
  ui/            the built UI driven in Electron with real clicks against a live office
  linux/         the agent on Debian in a container, enrolled over TLS
docs/            architecture, install, security, Claude Code integration, and a page per larger feature (docs/README.md is the map)
```

</details>

<details>
<summary><b>Development and tests</b></summary>

```bash
pnpm check:changed    # typecheck and the tests beside what you touched
pnpm test             # unit tests
pnpm test:e2e         # several hundred scenarios against a real server, real tmux and real git, with a scripted worker
pnpm test:ui          # the built interface, used in Electron with real clicks
pnpm package          # tarball and macOS app; package:linux and package:windows for the others
```

None of these spends Claude usage. The checks against the real Claude Code (`pnpm test:real*`) do, and are run on purpose only. [DEVELOPMENT.md](docs/DEVELOPMENT.md) has the rest.

</details>

Further reading: [Architecture](docs/ARCHITECTURE.md) · [What you press, and what really happens](docs/WHAT-HAPPENS.md) · [Claude Code integration](docs/CLAUDE-CODE-INTEGRATION.md) · [Memory](docs/MEMORY.md) · [Accounts](docs/ACCOUNTS.md) · [All documentation](docs/README.md)

## Status

Orchffice is in daily use as an always-on office on a Linux server, with people joining from macOS and Windows. Worth knowing before you start:

- Agents use your own Claude accounts and count against their limits, as Claude Code does anywhere.
- The desktop apps are not signed with a paid certificate yet, so macOS and Windows may warn at the first start.
- The phone layout has not been tried on a physical iPhone.
- What was verified, and on which systems, is listed in [ARCHITECTURE.md](docs/ARCHITECTURE.md#status).

The pictures on this page are the real application in a demo office: the company, the people and the conversations are invented, and the agents in them are scripted.

## License

[Apache License 2.0](LICENSE): use it, change it, sell what you build on it. Keep the [NOTICE](NOTICE) with every copy, and show its line where credits normally go: **Built with Orchffice — https://github.com/brstic/orchffice**.

One part has its own terms: the emulator core of the office's optional arcade (`apps/desktop/src/arcade/core/`) is free to pass on but may not be sold. Leave it out of anything commercial.

---

<p align="center">
  Made by <a href="https://www.linkedin.com/in/marko-jevtic-75247368/"><b>Marko Jevtić</b></a> and <a href="https://www.linkedin.com/in/bste/"><b>Branko</b></a><br>
  <a href="https://www.facebook.com/groups/orchestrator">Questions and ideas: the Orchffice community</a>
</p>
