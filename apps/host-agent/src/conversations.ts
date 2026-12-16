/**
 * The Claude Code conversations of a folder on this machine (docs/plans/BUILDERS.md, phase 4: "adopt a conversation"):
 * which there are, newest first, each with when it was last written to and how it began — so a person can pick one
 * for an employee to go on with (`claude --resume <id>`). Only names and the first words are read; nothing is changed.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { redactSecrets } from '@orchestrator/contracts';
import { claudeProjectDir } from './move.ts';

export interface FolderConversation {
  id: string;
  /** When it was last written to. */
  at: string;
  bytes: number;
  /** The first thing the person wrote in it (cut), or null. */
  title: string | null;
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function firstWords(head: string): string | null {
  for (const line of head.split('\n')) {
    try {
      const r = JSON.parse(line);
      if (r?.type !== 'user' || r.isMeta) continue;
      const c = r.message?.content;
      const t = typeof c === 'string' ? c : Array.isArray(c) ? c.map((x: { type?: string; text?: string }) => (x?.type === 'text' ? x.text ?? '' : '')).join(' ') : '';
      const clean = t.replace(/^\[ORCH:[A-Z]+:[^\]]*\]\s*/, '').trim();
      if (clean && !clean.startsWith('<')) return redactSecrets(clean.replace(/\s+/g, ' ').slice(0, 140));
    } catch {
      /* a line cut off at the end of what was read */
    }
  }
  return null;
}

export async function listConversations(claudeBase: string, cwd: string, max = 30): Promise<FolderConversation[]> {
  const dir = claudeProjectDir(claudeBase, cwd);
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  const out: FolderConversation[] = [];
  for (const name of names) {
    const id = name.replace(/\.jsonl$/, '');
    if (!name.endsWith('.jsonl') || !ID.test(id)) continue;
    const file = path.join(dir, name);
    try {
      const st = await fs.stat(file);
      const fh = await fs.open(file, 'r');
      const buf = Buffer.alloc(Math.min(st.size, 64 * 1024));
      await fh.read(buf, 0, buf.length, 0);
      await fh.close();
      out.push({ id, at: st.mtime.toISOString(), bytes: st.size, title: firstWords(buf.toString('utf8')) });
    } catch {
      /* gone meanwhile */
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, max);
}

/** Is there a conversation with this id in the folder? */
export async function hasConversation(claudeBase: string, cwd: string, id: string): Promise<boolean> {
  if (!ID.test(id)) return false;
  return fs
    .access(path.join(claudeProjectDir(claudeBase, cwd), `${id}.jsonl`))
    .then(() => true)
    .catch(() => false);
}
