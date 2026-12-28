import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';

/**
 * One agent to a data folder. Two of them would share one identity: the office closes the older connection for the
 * newer one, over and over, and the second would take the first one's socket, on which running sessions report.
 *
 * Who holds the folder is asked of the socket, not of the pid file: a socket is answered by a living process or by
 * nobody, while a pid left behind by a crash may belong to something else by now.
 */

/** How the agent's process ends when another one holds its folder (cli.ts; scripts/start-local.mjs knows it). */
export const EXIT_ALREADY_RUNNING = 3;

/** How long a new agent waits for one that is on its way out (an update, a restart). */
export const LEAVING_WAIT_MS = 15_000;

export class AlreadyRunning extends Error {
  constructor(home: string, pid: number | null) {
    super(`Another host agent${pid ? ` (process ${pid})` : ''} is already running for ${home}. This one stops, and leaves it alone.`);
    this.name = 'AlreadyRunning';
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Is a living process behind this socket? In doubt yes: a socket is only taken away when nobody can be behind it. */
export function answers(socket: string, waitMs = 2000): Promise<boolean> {
  return new Promise((resolve) => {
    const c = net.connect(socket);
    const done = (alive: boolean) => {
      clearTimeout(timer);
      c.destroy();
      resolve(alive);
    };
    const timer = setTimeout(() => done(true), waitMs);
    c.once('connect', () => done(true));
    c.once('error', (e: NodeJS.ErrnoException) => done(!['ENOENT', 'ECONNREFUSED', 'ENOTSOCK'].includes(e.code ?? '')));
  });
}

/** The process named in a pid file, when there is one. */
export function pidIn(file: string): number | null {
  try {
    const pid = Number(fs.readFileSync(file, 'utf8').trim());
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

/**
 * Returns when no agent answers in this folder; throws `AlreadyRunning` when one still does after `waitMs`.
 * It changes nothing in the folder.
 */
export async function untilFree(p: { home: string; socket: string; pid: string }, waitMs = LEAVING_WAIT_MS, onWait: () => void = () => undefined): Promise<void> {
  if (!(await answers(p.socket))) return;
  onWait();
  const end = Date.now() + waitMs;
  while (Date.now() < end) {
    await sleep(Math.min(200, Math.max(1, end - Date.now())));
    if (await answers(p.socket)) continue;
    // It has closed its socket and is putting away the rest; an older version then removes the file by name.
    return sleep(300);
  }
  throw new AlreadyRunning(p.home, pidIn(p.pid));
}

/** Listen on the folder's socket, over one a crashed agent left behind, but never over one that is answered. */
export async function listenAlone(server: http.Server, p: { home: string; socket: string; pid: string }): Promise<void> {
  const listen = () =>
    new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(p.socket, () => {
        server.off('error', reject);
        resolve();
      });
    });
  for (let tries = 0; ; tries++) {
    try {
      return await listen();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e;
    }
    if (tries >= 5 || (await answers(p.socket))) throw new AlreadyRunning(p.home, pidIn(p.pid));
    // Left behind. Moved aside first and asked once more: between the question and this, another agent that starts
    // at the same moment may have put its own there.
    const aside = `${p.socket}.${process.pid}`;
    try {
      fs.renameSync(p.socket, aside);
    } catch {
      continue;
    }
    if (await answers(aside)) {
      fs.renameSync(aside, p.socket);
      throw new AlreadyRunning(p.home, pidIn(p.pid));
    }
    fs.rmSync(aside, { force: true });
  }
}
