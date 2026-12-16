/**
 * The subagents an employee has running — its helpers, drawn as small people beside it (docs/plans/BUILDERS.md,
 * phase 1). Claude Code tells us when one starts and stops (`SubagentStart` / `SubagentStop`: its id and type); what it
 * was sent to do is in the Agent tool's input just before (`description`), so those are queued and given in order.
 * Pure: the hook receiver keeps the state per session.
 */
import type { SessionHelper } from '@orchestrator/contracts';

export const MAX_HELPERS = 8;
/** A helper not heard of for this long is taken off (a stop that never came). */
export const HELPER_STALE_MS = 30 * 60_000;

export interface HelperState {
  helpers: SessionHelper[];
  /** What the Agent tool was asked to do, not yet started. */
  pending: string[];
}

const DELEGATE = new Set(['Agent', 'Task']);

export function nextHelpers(state: HelperState, payload: { hook_event_name?: string; tool_name?: string; tool_input?: Record<string, unknown> | null; agent_id?: string; agent_type?: string }, now: number): HelperState {
  const at = new Date(now).toISOString();
  let helpers = state.helpers.filter((h) => now - Date.parse(h.since) < HELPER_STALE_MS);
  let pending = state.pending;
  switch (payload.hook_event_name) {
    case 'PreToolUse':
      if (DELEGATE.has(String(payload.tool_name ?? ''))) {
        const d = String(payload.tool_input?.description ?? payload.tool_input?.subagent_type ?? '').trim().slice(0, 80);
        pending = [...pending, d].slice(-MAX_HELPERS);
      }
      break;
    case 'SubagentStart': {
      const [description, ...rest] = pending;
      pending = rest;
      if (helpers.length < MAX_HELPERS) {
        helpers = [...helpers, { id: String(payload.agent_id ?? `h${now.toString(36)}${helpers.length}`), type: payload.agent_type ? String(payload.agent_type) : null, description: description || null, since: at }];
      }
      break;
    }
    case 'SubagentStop': {
      const i = payload.agent_id ? helpers.findIndex((h) => h.id === payload.agent_id) : 0;
      if (i >= 0) helpers = helpers.filter((_h, k) => k !== i);
      break;
    }
    case 'Stop':
    case 'StopFailure':
      // (Asked for but never started: not coming any more. Helpers sent off in the background may outlive the turn.)
      pending = [];
      break;
    case 'SessionStart':
    case 'SessionEnd':
      helpers = [];
      pending = [];
      break;
  }
  return { helpers, pending };
}

export function sameHelpers(a: SessionHelper[] | undefined, b: SessionHelper[]): boolean {
  return (a ?? []).length === b.length && (a ?? []).every((h, i) => h.id === b[i]!.id);
}
