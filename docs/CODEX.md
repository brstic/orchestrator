# Codex workers

Codex is a runtime for individual employees and team leads. Codex and Claude employees on the same team use the same conversations, task board, and review workflow.

## TL;DR

1. On the machine that will run the employee, install the Codex CLI and sign in as the host agent’s OS user. For a file-backed login, run `codex -c 'cli_auth_credentials_store="file"' login`.
2. Restart the Orchestrator host agent. In **Machines**, confirm the selected host shows **Codex-managed workers**. If the agent can’t find Codex, set `codexBin` to its absolute path in the host agent’s `config.json` and restart again.
3. Open **Team → Hire**, choose the machine and working folder, then select **More options → Runtime → Codex-managed**.
4. Message the employee from the office. It can list, read, and edit text files in the selected workspace, subject to deny rules, and commit the files it wrote (its `commit` tool). Shell and other Git commands are unavailable.

**If the first turn fails with `model_not_found`**, check [CLI and model compatibility](#cli-and-model-compatibility).

## Set up a host

1. Install Codex on the machine running the Orchestrator host agent. Check that `codex --version` and `codex app-server --help` work as the account that runs the agent. If Codex lives outside that account's PATH, set `codexBin` to its absolute path in the host agent's configuration.
2. Sign in to Codex on that machine. The managed runtime can reuse a file-backed Codex login from the host account's `CODEX_HOME/auth.json` or `~/.codex/auth.json`. For a keyring-only login, sign in using a file-backed store with `codex -c 'cli_auth_credentials_store="file"' login`.
3. Restart the host agent and look for **Codex-managed workers** under **Machines**. In **Team → Hire**, choose that machine and select **Codex-managed** under **More options**. A joined colleague can do this for their own enrolled computer. Their employee uses the login on the machine selected for the hire. Any use of a shared machine uses that machine's login.
4. Talk to the employee in the office. Its workstation shows a transcript. Pause interrupts the active turn. Stop and Start resume the existing Codex thread when its history is available.

Team leads can request `executionMode: "codex_managed"` in `team_hire` on their eligible machines. An unavailable Codex runtime produces a start error. Installations with existing Claude employees keep their Claude runtime selections.

## CLI and model compatibility

The host agent uses the executable configured as `codexBin`, or resolves `codex` from its own PATH. A machine can have several Codex installations. Run `--version` and `app-server --help` against the exact executable the host agent uses. The host capability shown in **Machines** confirms detection. To confirm model compatibility, send a short message through the office and check that the worker replies.

If a signed-in worker gets `model_not_found` or “model is not supported when using Codex with a ChatGPT account,” update the CLI on the worker host or set `codexBin` to a newer installed executable. On macOS, the CLI bundled with the ChatGPT app can be used by pointing `codexBin` at the executable inside the app bundle. If you override the model, set `codexModel` to a model supported by that host’s account and optionally set `codexEffort`.

After changing the host agent’s `config.json`, restart the host agent, then stop and start the employee so its next turn uses the new executable and settings.

## First release scope

Codex can list, read and write text files in the selected folder or assigned task worktree through its workspace tools, and **commit** them: `commit` (message, paths) makes a local commit of files it wrote itself through `write_file` — never the owner's or a colleague's — with git's hooks and file-system monitor off; nothing is pushed. That is how it finishes a task from the board: the office takes only committed work (`complete_task`). Without it a Codex worker did the work and could only ask the boss to commit (found in the first real run, 2026-12-14). Files are limited to 256 KiB and their parent directories must already exist. The tools reject paths outside the folder, hidden paths, likely credential names, linked paths and the office's own files on the machine. A project or employee deny rule for reading or editing disables the whole corresponding Codex tool, also where the rule names only some paths. A lead’s edit restrictions apply.

The native Codex sandbox can write only to private scratch space. Shell, web search, browser and permission elevation are disabled. The office's own tools are set to approve (`mcp_servers.orchestrator.default_tools_approval_mode="approve"`): with approvals off Codex otherwise reviews each call by itself, and its review turned them away ("Automatic approval review rejected get_team…") — found in the first real run. If Codex starts a command, a web search, an image from the disk or a file change outside its scratch space anyway (a Codex version that ignored one of these switches), the runner stops the worker at once and the office shows why ("session ended (it tried to run a command…)"). Git commits and commands need a separate workflow. The office’s existing task verification rules still apply. Set `codexModel` and optionally `codexEffort` in the host agent’s `config.json` to choose a model and effort available to that host’s account.

## Tried for real (2026-12-14)

On the owner's Mac, with its ChatGPT login, `tests/real/codex.ts` (an office of its own, nothing of the live one) passes 9 of 9 with both Codex CLIs there: Homebrew's 0.155.1 and the one inside the ChatGPT app (0.174.0-alpha). It checks that a worker:

- starts a thread and answers;
- reads and writes files in its folder;
- reaches the office's tools;
- has no shell (it says so);
- resumes the same thread after a stop and remembers;
- finishes a task from the board: done in the folder, committed with its `commit` tool, verified by the office, DONE.

Through the UI, in `scripts/dev-office.ts --codex <bin>`, Team → Hire → More options → Runtime → Codex-managed hired one. A message in the talk window was answered. Its session view showed the transcript (model, tool calls). A task given with Assign task ended DONE, with the commit under Changes.

The packaged agent's workspace tools (`dist/orchestrator-agent.mjs codex-files`) were run under the app's Electron as Node too. Each run spends a few turns of the account's ChatGPT usage.

```
CODEX_BIN=/opt/homebrew/bin/codex node tests/real/codex.ts
node scripts/dev-office.ts --codex /opt/homebrew/bin/codex   # the UI with a real Codex employee
```

Not tried for real:

- a Codex worker on a member's own computer, or on the server (Linux);
- a Codex team lead (`team_hire`);
- the runner's stop at a command — a real Codex never tried one; it said it had no shell.

Automated checks use a fake App Server (`tests/fixtures/fake-codex.mjs`) and validate turn acceptance, thread resumption, host isolation, office tool authentication, the workspace tools end to end, and the stop at a command (`tests/e2e/64-codex-runtime.test.ts`); the file tools and the stop have unit tests (`apps/host-agent/test/codex-files.test.ts`, `codex-runner.test.ts`). See the [implementation plan](plans/CODEX-runtime.md).
