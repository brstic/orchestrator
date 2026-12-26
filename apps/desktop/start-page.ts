import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The picture of the start as a piece of HTML, for index.html (vite.config.ts) and for the desktop app's own page before
 * it (scripts/starting-page.ts). Runs when the app is built, never in the page. How it all goes: docs/START.md.
 */
const here = (name: string): string => fs.readFileSync(path.join(import.meta.dirname, 'src/start', name), 'utf8');

const tight = (css: string): string =>
  css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s*\n\s*/g, '')
    .trim();

/** `say`: the first words. `more`: what else stands under them. */
export function startBox(say: string, more: string): string {
  return `<div id="start"><style>${tight(here('start.css'))}</style><div class="word"><p role="status"><span id="start-say">${say}</span><i aria-hidden="true"></i></p>${more}</div></div>`;
}

const drop = (js: string): string => js.replace(/^ *\/\/.*\n/gm, '').replace(/^ +/gm, '');

/** The inline script of index.html, to the letter the policy of the page allows. */
export const bootScript = (): string => `\n${drop(here('show.js'))}${drop(here('boot.js'))}`;
const allowed = (script: string): string => `'sha256-${createHash('sha256').update(script).digest('base64')}'`;

/** index.html with the picture in it. The page's policy lets exactly this one inline script run, by its hash. */
export function withStart(html: string): string {
  const script = bootScript();
  // The app's stylesheet is asked for behind the picture: in the head it would hold back the first paint.
  const sheets: string[] = [];
  const rest = html.replace(/\s*<link rel="stylesheet"[^>]*>/g, (tag) => (sheets.push(tag.trim()), ''));
  const box = startBox('Loading the app', '<button id="start-again" type="button" hidden>Try again</button>');
  const out = rest.replace("script-src 'self'", `script-src 'self' ${allowed(script)}`).replace('<!--start-->', () => `${box}\n    <script>${script}</script>${sheets.map((tag) => `\n    ${tag}`).join('')}`);
  if (!out.includes('id="start"') || !out.includes(allowed(script))) throw new Error('index.html has no place for the picture of the start');
  return out;
}

/** electron/starting.html: the desktop app's window while it reaches the office, with the same picture (main.cjs, `openStarting`). */
export function startingPage(): string {
  const script = `\n${drop(here('show.js'))}document.documentElement.dataset.start = 'on';\norchShow(document.getElementById('start'), Date.now(), 0);\n`;
  return `<!doctype html>
<!-- Written by scripts/starting-page.ts: change apps/desktop/src/start and run it again. -->
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'self' ${allowed(script)}; worker-src blob:" />
    <title>ORCHESTRATOR</title>
  </head>
  <body>
    ${startBox('Connecting to the office', '<button id="start-other" type="button">Choose another office</button>')}
    <script>${script}</script>
    <script src="starting.js"></script>
  </body>
</html>
`;
}
