import { useState } from 'react';
import { Button, timeAgo } from '@orchestrator/ui';
import { api } from '../../lib/api.ts';
import { hurdle, thisDevice, turnOff, turnOn, type PushDevice, type PushState } from '../../lib/push.ts';
import { useOffice } from '../../lib/store.ts';
import { act } from '../core.tsx';
import { Glyph } from '../glyph.tsx';
import { LoadState, useLoad } from './company-shared.tsx';
import { Toggles } from './kit.tsx';

const KINDS = [
  { id: 'question', label: 'Questions and requests', note: 'An employee asks you something, or for your permission' },
  { id: 'answer', label: 'Answers to you', note: 'An employee answered what you wrote, or wrote to you' },
  { id: 'task', label: 'Finished tasks', note: 'Tasks you made, are named on, or wrote on' },
];
const WHERE: Array<{ id: PushState['where']; label: string }> = [
  { id: 'both', label: 'Both' },
  { id: 'phone', label: 'Notifications only' },
  { id: 'telegram', label: 'Telegram only' },
];
const HURDLE: Record<NonNullable<ReturnType<typeof hurdle>>, string> = {
  app: 'The desktop app does not show these. Open the office in a browser, or on your phone, and turn them on there.',
  'home-screen': 'On an iPhone they work only from the Home Screen: tap Share in Safari, choose Add to Home Screen, open the office from its new icon, and come back here.',
  unsupported: 'This browser cannot show them.',
  denied: 'They are blocked for the office. Allow them in the phone’s Settings → Notifications, or in the browser’s settings for this address, then come back here.',
};

/** Settings → Notifications: on this device, and the person's others (docs/PUSH.md). */
export function NotificationsSection() {
  const load = useLoad<PushState>('/me/push');
  const [busy, setBusy] = useState(false);
  const data = load.data;
  if (!data) return <LoadState load={load} what="your notifications" />;
  const mine = data.devices.find((d) => d.id === thisDevice());
  const why = mine ? null : hurdle();
  const run = async (fn: () => Promise<unknown>, said?: string) => {
    setBusy(true);
    const ok = await act(fn, said);
    setBusy(false);
    load.reload();
    return ok;
  };
  const test = (d: PushDevice) =>
    run(async () => {
      const r = await api<{ sent: boolean; problem: string | null }>('POST', `/me/push/${d.id}/test`);
      if (!r.sent) throw new Error(`It was not sent: ${r.problem ?? 'this device no longer takes them'}`);
    }, 'Sent');
  return (
    <div className="col" style={{ gap: 16 }} data-settings-section="notifications">
      <div className="pc-info">
        For when you are not in the office. The lock screen says who and what kind, for example “Ava · Has a question for you”, never what was written or run. Tap it to open that very thing.
      </div>
      {!mine && (
        <div className="col" style={{ gap: 8 }}>
          <div className="section-title">This device</div>
          {why ? (
            <div className="small muted" data-push-hurdle={why}>
              {HURDLE[why]}
            </div>
          ) : (
            <div className="row">
              <Button variant="primary" disabled={busy} onClick={() => void run(() => turnOn(data.key), 'Notifications are on')} data-push-on>
                Turn on notifications
              </Button>
            </div>
          )}
        </div>
      )}
      {data.devices.length > 0 && (
        <div className="col" style={{ gap: 8 }}>
          <div className="section-title">On your devices</div>
          <div className="k-group" data-push-devices>
            {[...data.devices].sort((a, b) => Number(b === mine) - Number(a === mine)).map((d) => (
              <div key={d.id} className="k-row k-row-sm push-device" data-push-device={d.device}>
                <Glyph name={/iPhone|iPad|Android/.test(d.device) ? 'phone' : 'monitor'} size={18} />
                <div className="k-main">
                  <div className="k-title">
                    {d.device}
                    {d === mine && <span className="k-title-note good">this device</span>}
                  </div>
                  <div className={`k-sub ${d.problem ? 'bad' : ''}`}>{d.problem ? `The last one did not arrive: ${d.problem}` : d.sentAt ? `last one ${timeAgo(d.sentAt)}` : `on since ${timeAgo(d.addedAt)}`}</div>
                  <Toggles
                    name={`push-${d.id}`}
                    options={KINDS}
                    value={KINDS.filter((k) => d.kinds[k.id as keyof PushDevice['kinds']]).map((k) => k.id)}
                    onChange={(on) => void run(() => api('PATCH', `/me/push/${d.id}`, { kinds: Object.fromEntries(KINDS.map((k) => [k.id, on.includes(k.id)])) }))}
                  />
                </div>
                <div className="push-acts">
                  <Button small disabled={busy} onClick={() => void test(d)} data-push-test>
                    Try it
                  </Button>
                  <Button small disabled={busy} onClick={() => void run(() => turnOff(d.id), `Off on ${d.device}`)} data-push-off>
                    Turn off
                  </Button>
                </div>
              </div>
            ))}
          </div>
          <div className="small faint">Signing out on a device turns them off there.</div>
        </div>
      )}
      {data.telegram && data.devices.length > 0 && (
        <div className="col" style={{ gap: 8 }}>
          <div className="section-title">What your employees also send you on Telegram</div>
          <div className="k-many" role="group" aria-label="Where it comes" data-push-where={data.where}>
            {WHERE.map((w) => (
              <button key={w.id} type="button" className={`k-toggle ${data.where === w.id ? 'k-toggle-on' : ''}`} aria-pressed={data.where === w.id} onClick={() => void run(() => api('PATCH', '/me/push', { where: w.id }))}>
                {w.label}
              </button>
            ))}
          </div>
          <div className="small faint">What you write to an employee on Telegram is always answered there.</div>
        </div>
      )}
    </div>
  );
}
