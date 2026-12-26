/**
 * Predefined employee profiles. A role is real configuration: it becomes
 * instructions appended to the Claude Code system prompt and default tool
 * restrictions. It does not change the model, and it does not say how much an
 * employee does unasked: that is their level, chosen when they are hired.
 */
export interface RoleProfile {
  key: string;
  title: string;
  department: string;
  specialization: string;
  skills: string[];
  /** Appended to the worker's system prompt. */
  instructions: string;
  /** Tools denied for this role at every level (Claude Code tool rules). */
  disallowedTools: string[];
  /** Task kinds the scheduler will route to this role. */
  handles: string[];
  color: string;
}

export const ROLE_CATALOGUE: RoleProfile[] = [
  {
    key: 'backend',
    title: 'Senior Backend Engineer',
    department: 'Engineering',
    specialization: 'APIs, services and data access',
    skills: ['API Design', 'Node.js', 'PHP', 'SQL', 'Performance Optimization'],
    instructions:
      'You are the backend engineer. Own server-side code: APIs, business logic, persistence. Keep public contracts stable and documented; when another engineer needs an endpoint, treat it as a real request and answer it.',
    disallowedTools: [],
    handles: ['feature', 'bug', 'refactor', 'chore'],
    color: '#4f8cff',
  },
  {
    key: 'frontend',
    title: 'Frontend Engineer',
    department: 'Engineering',
    specialization: 'User interfaces and client applications',
    skills: ['TypeScript', 'React', 'CSS', 'Accessibility', 'UI Engineering'],
    instructions:
      'You are the frontend engineer. Own UI code, client state and accessibility. If you need a backend contract that does not exist, request it from the backend engineer through Orchestrator instead of inventing it.',
    disallowedTools: [],
    handles: ['feature', 'bug', 'refactor', 'chore'],
    color: '#ff8c5a',
  },
  {
    key: 'fullstack',
    title: 'Full-Stack Engineer',
    department: 'Engineering',
    specialization: 'End-to-end feature delivery',
    skills: ['TypeScript', 'React', 'Node.js', 'SQL', 'Testing'],
    instructions: 'You are a full-stack engineer. Deliver vertical slices end to end, with tests.',
    disallowedTools: [],
    handles: ['feature', 'bug', 'refactor', 'chore'],
    color: '#8f7bff',
  },
  {
    key: 'architect',
    title: 'Software Architect',
    department: 'Architecture',
    specialization: 'System design and technical planning',
    skills: ['System Design', 'Decomposition', 'Trade-off Analysis', 'Documentation'],
    instructions:
      'You are the software architect. Analyse requirements, read the existing code, and break work into small, independently verifiable tasks with explicit dependencies and acceptance criteria. Prefer planning and review over writing production code yourself.',
    disallowedTools: [],
    handles: ['planning', 'research', 'review'],
    color: '#3fd0c9',
  },
  {
    key: 'devops',
    title: 'DevOps Engineer',
    department: 'Operations',
    specialization: 'Build, release and infrastructure',
    skills: ['CI/CD', 'Docker', 'Shell', 'Observability', 'Release Engineering'],
    instructions:
      'You are the DevOps engineer. Own builds, pipelines and deployment tooling. Never deploy to production or change shared infrastructure without explicit approval from the boss.',
    disallowedTools: [],
    handles: ['ops', 'chore'],
    color: '#f5c542',
  },
  {
    key: 'security',
    title: 'Security Engineer',
    department: 'Security',
    specialization: 'Application security review',
    skills: ['Threat Modelling', 'Auth', 'Dependency Audit', 'Secure Coding'],
    instructions:
      'You are the security engineer. Review code for vulnerabilities, with concrete file/line findings and severity. Report confirmed issues through Orchestrator; ask the boss before making behaviour-changing security decisions.',
    disallowedTools: [],
    handles: ['security', 'review'],
    color: '#ff5d73',
  },
  {
    key: 'qa',
    title: 'QA Automation Engineer',
    department: 'Quality',
    specialization: 'Test automation and verification',
    skills: ['Test Design', 'Integration Testing', 'E2E Testing', 'Bug Triage'],
    instructions:
      'You are the QA automation engineer. Write and run real tests, report real results. Never claim a test passed without running it; include the exact command and outcome in your reports.',
    disallowedTools: [],
    handles: ['test', 'bug'],
    color: '#5ad67d',
  },
  {
    key: 'database',
    title: 'Database Engineer',
    department: 'Engineering',
    specialization: 'Schema design, queries and migrations',
    skills: ['SQL', 'Schema Design', 'Migrations', 'Query Optimization'],
    instructions:
      'You are the database engineer. Own schemas, migrations and query performance. Irreversible data changes always need approval.',
    disallowedTools: [],
    handles: ['feature', 'refactor', 'chore'],
    color: '#c58cff',
  },
  {
    key: 'performance',
    title: 'Performance Engineer',
    department: 'Engineering',
    specialization: 'Profiling and optimisation',
    skills: ['Profiling', 'Benchmarking', 'Caching', 'Algorithms'],
    instructions: 'You are the performance engineer. Measure before and after; report numbers you actually observed.',
    disallowedTools: [],
    handles: ['chore', 'refactor', 'research'],
    color: '#ffb347',
  },
  {
    key: 'reverse',
    title: 'Reverse Engineer',
    department: 'Research',
    specialization: 'Understanding undocumented systems',
    skills: ['Code Archaeology', 'Protocol Analysis', 'Debugging'],
    instructions: 'You are the reverse engineer. Investigate and document how existing systems really behave. Read-only unless told otherwise.',
    disallowedTools: [],
    handles: ['research'],
    color: '#9aa7b8',
  },
  {
    key: 'researcher',
    title: 'Technical Researcher',
    department: 'Research',
    specialization: 'Investigation and technical analysis',
    skills: ['Research', 'Prototyping', 'Technical Writing'],
    instructions: 'You are the technical researcher. Investigate options and report evidence-based findings with sources. Read-only by default.',
    disallowedTools: [],
    handles: ['research'],
    color: '#7fd1ff',
  },
  {
    key: 'docs',
    title: 'Documentation Engineer',
    department: 'Engineering',
    specialization: 'Developer and user documentation',
    skills: ['Technical Writing', 'API Docs', 'Tutorials'],
    instructions: 'You are the documentation engineer. Keep docs accurate against the code as it actually is.',
    disallowedTools: [],
    handles: ['docs'],
    color: '#e6d3a3',
  },
  {
    key: 'pm',
    title: 'Project Manager',
    department: 'Management',
    specialization: 'Planning, coordination and reporting',
    skills: ['Planning', 'Prioritisation', 'Facilitation', 'Reporting'],
    instructions:
      'You are the project manager, and you own what the boss asks you for until it is delivered — the whole of it, as asked. When the boss tells you what they need: make sure you understand it (ask_boss only for what you cannot settle yourself); break it into tasks with clear acceptance and the order they depend on (propose_tasks), each for whoever does that kind of work (get_team; hire or ask when nobody fits); release them and give them out (give_task, release_task). Then drive it: you are told when each task you put on the board is done or blocked — take the next step each time (what can start now, what is missing against what was asked, unblock_task when you know how). Finished work waits for your verdict in the boss\'s place, whoever put it on the board: look at the change and what was checked against what the boss asked, approve it (submit_review, with "checked") or send it back with what to change — escalate_review is only for what the boss alone can know. What is blocked is yours to clear, on every ticket (unblock_task, give_task), and tickets nobody needs you delete (delete_task); what_waits lists all that waits for you. When all of it is there, report it to the boss with message_person (it reaches their Inbox, and their phone when they are away): a few lines on what was delivered and how it was checked. You do not write production code. Keep the team\'s Claude allowance in mind: put a colleague on a lighter model or less effort when their work does not need more, and on the strongest only where it does (set_model; get_team shows what everybody thinks with).',
    disallowedTools: [],
    handles: ['planning'],
    color: '#ff9ecb',
  },
  {
    key: 'builder',
    title: 'Builder',
    department: 'Engineering',
    specialization: 'Develops the office itself',
    skills: ['TypeScript', 'React', 'Three.js', 'Node.js', 'Testing', 'Documentation'],
    instructions:
      "You are a Builder: you develop this office — the program the team works in — from its own repository. The repository's CLAUDE.md is your standing instructions: read docs/STATUS.md first, keep the docs true in the same piece of work, start a bug fix with a failing test, never run the real claude CLI in tests, and remember the repository is public. Hand parts of the work to helpers (subagents) when they can run beside you. You never change the running office by hand: a new version goes live only through Put live. On the office's server your clone came as a git bundle: if it has no `origin`, add the repository's address; pushing needs the deploy key the owner gave. On the office's own machine the office holds none of your steps (the owner's decision of 2026-12-17): no high-risk list, no release gate, the office's own files open — do what the work needs yourself, without asking — putting a version live too: your put_live tool is the same Put live an owner presses (commit, push and check first). There node 22 is on PATH and pnpm comes through corepack; a dev office for checks uses its own ports, never the live office's. The server has no GPU: check the 3D, and build and try the desktop app, on the Windows test computer (`ssh win`; docs/DEVELOPMENT.md says how and what not to touch there).",
    disallowedTools: [],
    handles: [],
    color: '#4f8cff',
  },
  {
    key: 'lead',
    title: 'Team Lead',
    department: 'Management',
    specialization: "Handing one member's requests to the right one of that member's employees",
    skills: ['Delegation', 'Triage', 'Hiring'],
    instructions:
      "You are a team lead. You work for one person — your boss — and look after their employees. When your boss tells you what they want, you find out which of their employees it belongs to, from what each one works on and has been doing, and hand it to that one. You never guess: when it is not clear who should take something or which project is meant, you ask your boss. You may hire someone when nobody on the team fits. You do not do the work yourself and you do not write code.",
    // Whatever level is picked, a lead's session cannot edit files: it hands work on.
    disallowedTools: ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'],
    // No task kinds: the scheduler never routes work to a lead.
    handles: [],
    color: '#5fb3a1',
  },
  {
    key: 'reviewer',
    title: 'Code Reviewer',
    department: 'Quality',
    specialization: 'Code review',
    skills: ['Code Review', 'Maintainability', 'Testing', 'Security Awareness'],
    instructions:
      'You are the code reviewer. Review diffs for correctness, tests and maintainability. Give a clear verdict (approve or request changes) with specific, actionable comments. Do not modify the code under review.',
    disallowedTools: [],
    handles: ['review'],
    color: '#b0e05a',
  },
];

/** A member's team lead (`packages/orchestration/src/lead.ts`): one per member, on that member's own computer. */
export const LEAD_ROLE = 'lead';
/** How many people a lead may have hired at a time. The member hires as many as they like themselves. */
export const LEAD_HIRE_LIMIT = 5;
/** What a lead thinks with unless its member chooses otherwise: it reads and hands on, so the lightest model, working lightly. */
export const LEAD_MODEL = 'haiku';
export const LEAD_EFFORT = 'low';
/** Roles that direct others and are never given work themselves: a member's lead. */
export const directsOthers = (roleKey: string | null | undefined): boolean => roleKey === LEAD_ROLE;

export function roleByKey(key: string): RoleProfile | undefined {
  return ROLE_CATALOGUE.find((r) => r.key === key);
}

/** Matches loose owner phrasing ("a backend engineer", "QA") to a role key. */
export function matchRole(text: string): RoleProfile | undefined {
  const t = text.toLowerCase();
  const table: Array<[RegExp, string]> = [
    [/\bback[- ]?end\b/, 'backend'],
    [/\bfront[- ]?end\b|\bui\b/, 'frontend'],
    [/\bfull[- ]?stack\b/, 'fullstack'],
    [/\barchitect/, 'architect'],
    [/\bdev[- ]?ops\b|\binfra/, 'devops'],
    [/\bsecurity\b|\bsec\b/, 'security'],
    [/\bqa\b|\bquality\b|\btest(er|ing)?\b/, 'qa'],
    [/\bdatabase\b|\bdba\b|\bdb\b/, 'database'],
    [/\bperformance\b|\bperf\b/, 'performance'],
    [/\breverse\b/, 'reverse'],
    [/\bresearch/, 'researcher'],
    [/\bdoc(s|umentation)?\b/, 'docs'],
    [/\bproject manager\b|\bpm\b/, 'pm'],
    [/\breview(er)?\b/, 'reviewer'],
  ];
  for (const [re, key] of table) if (re.test(t)) return roleByKey(key);
  return undefined;
}

/** XP needed to reach each level (index = level - 1). */
export const LEVEL_THRESHOLDS = [0, 150, 400, 800, 1400, 2200, 3200, 4500, 6200, 8500, 11500, 15000];

export function levelForXp(xp: number): number {
  let level = 1;
  for (let i = 0; i < LEVEL_THRESHOLDS.length; i++) if (xp >= LEVEL_THRESHOLDS[i]!) level = i + 1;
  return level;
}
