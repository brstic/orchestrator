/**
 * REAL check of a ChatGPT employee's model, effort and pictures — the actual Codex CLI and this account's ChatGPT
 * login (`~/.codex/auth.json`); two short turns and ONE picture of the plan's allowance.
 *
 *   CODEX_BIN=/path/to/codex node tests/real/codex-pictures.ts
 *
 * In an office of its own (a temporary server and host agent; nothing of the live office): the machine lists Codex's
 * models; a ChatGPT employee on a chosen model and effort starts and answers; asked for a picture, it is given to the
 * boss in the conversation (docs/CODEX.md, "A ChatGPT employee's model and effort", "Pictures").
 */
import { createHarness, waitFor } from '../e2e/harness.ts';

const codexBin = process.env.CODEX_BIN ?? 'codex';
const t0 = Date.now();
const checks: Array<[string, boolean]> = [];
const check = (name: string, ok: boolean, detail = '') => {
  checks.push([name, ok]);
  console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s] ${ok ? '✔' : '✖'} ${name}${detail ? ` — ${detail}` : ''}`);
};
const LONG = { timeout: 240_000, interval: 1000 };
const h = await createHarness({ codexBin, reviewDefault: 'none' });
try {
  const models = await waitFor(async () => { const m = (await h.state()).hosts.find((x) => x.id === h.hostId)?.info?.codex?.models; return m?.length ? m : null; }, { label: 'models listed', timeout: 60_000 });
  check('the machine lists the models its Codex offers', models.length > 0, models.map((m) => `${m.id}${m.isDefault ? '*' : ''} [${m.efforts.map((x) => x.value).join(',')}]`).join('; '));
  // A model that is not Codex's default, on its lightest effort: what was chosen must be what runs.
  const pick = models.find((m) => !m.isDefault && m.efforts.length) ?? models[0]!;
  const effort = pick.efforts[0]!.value;
  const employee = await h.employee('Pixel', 'designer', { executionMode: 'codex_managed', workingDir: h.makeRepo('pixel') });
  await h.api('PATCH', `/employees/${employee.id}`, { model: pick.id, effort });
  await h.api('POST', `/employees/${employee.id}/start`, {});
  const session = await waitFor(async () => { const s = await h.session(employee.id); if (s?.status === 'exited') return { failed: s.exitReason } as any; return s?.status === 'running' && s.codexThreadId && s.inTurn === false ? s : null; }, { label: 'Codex thread ready', ...LONG });
  if ((session as any).failed) throw new Error(`the session ended at start: ${(session as any).failed}`);
  check('starts on the chosen model and effort', session.model === pick.id && session.effort === effort, `${session.model} / ${session.effort}`);

  const turnAfter = async (since: number, label: string) => waitFor(async () => (await h.api('GET', `/events?employeeId=${employee.id}&limit=200`)).find((e: any) => e.type === 'agent.turn_finished' && Date.parse(e.ts) > since) ?? null, { label, ...LONG });
  let since = Date.now();
  await h.api('POST', `/employees/${employee.id}/message`, { body: 'Reply with exactly the word READY and nothing else.' });
  const ready: any = await turnAfter(since, 'READY');
  check('answers on that model', /READY/.test(ready.data?.lastMessage ?? ''), ready.data?.lastMessage);

  since = Date.now();
  await h.api('POST', `/employees/${employee.id}/message`, { body: 'Make one small, simple picture: a blue square on a plain white background.' });
  const given: any = await waitFor(async () => (await h.api('GET', `/events?employeeId=${employee.id}&limit=200`)).find((e: any) => e.type === 'agent.file_given' && Date.parse(e.ts) > since) ?? null, { label: 'the picture is given', ...LONG }).catch(() => null);
  check('the picture is given to the boss in the conversation', !!given && /^image\//.test(given.data?.file?.mime ?? ''), given ? `${given.data.file.name}, ${given.data.file.size} bytes, ${given.data.file.mime} — "${given.data.caption ?? ''}"` : 'none');
  if (given) {
    const s = await h.session(employee.id);
    const pictures = (await h.api<any>('GET', `/sessions/${s!.id}/history`)).text.split('\n').filter((l: string) => /picture/i.test(l));
    console.log('   transcript:', pictures.join(' | '));
  }
  const reply: any = await turnAfter(since, 'the picture turn ends');
  check('and says what it made', !!reply.data?.lastMessage, reply.data?.lastMessage);
} catch (e) {
  check('ran to the end', false, (e as Error).message);
} finally {
  await h.cleanup();
}
const failed = checks.filter(([, ok]) => !ok);
console.log(`\n${checks.length - failed.length}/${checks.length} real checks passed`);
process.exit(failed.length ? 1 : 0);
