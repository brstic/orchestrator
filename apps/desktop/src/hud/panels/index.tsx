import { Suspense, lazy, useEffect, useRef, type ComponentType, type ReactNode } from 'react';
import { Button, PanelFrame, Window, WindowIcon } from '@orchestrator/ui';
import { Icon } from '../menu.tsx';
import { HUE } from '../../lib/menu.ts';
import { officeWasUpdated } from '../../lib/page-version.ts';
import { entryKey } from '../../lib/panel-nav.ts';
import { useOffice, type PanelId } from '../../lib/store.ts';
import { Boundary, errorLine } from '../boundary.tsx';
import { QuestionBody } from '../core.tsx';

/** Panels are registered here; each lives in its own file. */
type PanelComponent = (props: { arg: string | null; onClose: () => void }) => ReactNode;

const registry: Partial<Record<PanelId, PanelComponent>> = {};

export function registerPanel(id: PanelId, component: PanelComponent): void {
  registry[id] = component;
}

type PanelProps = { arg: string | null; onClose: () => void };
type PanelType = ComponentType<PanelProps>;

/** Modules that hold panels and are loaded on first use. A module registers its panels (above) when it is evaluated. */
const loaders: Partial<Record<PanelId, () => Promise<unknown>>> = {};
const lazies: Partial<Record<PanelId, PanelType>> = {};

/** Say which module holds these panels, without loading it: `load` runs the first time one of them is opened. */
export function registerLazyPanels(ids: PanelId[], load: () => Promise<unknown>): void {
  for (const id of ids) loaders[id] = load;
}

function Unavailable({ id, why, onClose }: { id: string; why: string; onClose: () => void }) {
  return (
    <Window kit title={id} onClose={onClose} width={520}>
      <p className="muted">{why}</p>
    </Window>
  );
}

/**
 * The office was updated while this window was open: the window asks for parts of the page by names the office no
 * longer has. Nothing is wrong with the office or with anyone's work; the window needs to be loaded again. It is
 * offered, not done: a reload in the middle of something being typed would be worse than the missing panel.
 */
function OutOfDate({ onClose }: { onClose: () => void }) {
  return (
    <Window kit title="The office was updated" onClose={onClose} width={520}>
      <p className="muted">This window was opened before the update and is asking for parts of the old version, which the office no longer has. Reload it to get the new one. Nothing your employees are doing is interrupted.</p>
      <div className="row" style={{ gap: 8, marginTop: 10 }}>
        <Button variant="primary" small onClick={() => window.location.reload()}>
          Reload this window
        </Button>
        <Button variant="ghost" small onClick={onClose}>
          Not now
        </Button>
      </div>
    </Window>
  );
}

/**
 * The component for a panel. One that is already registered is used directly; otherwise a lazy
 * component is made once that loads the panel's module and then renders what it registered.
 * Whichever was handed out first is kept for that panel, so an open panel is never remounted.
 */
function componentFor(id: PanelId): PanelType | null {
  const made = lazies[id];
  if (made) return made;
  const ready = registry[id];
  if (ready) return ready as PanelType;
  const load = loaders[id];
  if (!load) return null;
  return (lazies[id] = lazy(async (): Promise<{ default: PanelType }> => {
    try {
      await load();
    } catch (e) {
      // A chunk that cannot be fetched must not take the office down with it. Almost always it means the office was
      // updated under this window (the chunk's name changed with the build): then say that, and offer the reload.
      delete lazies[id]; // the next time it is opened, try again
      if (await officeWasUpdated()) return { default: ({ onClose }) => <OutOfDate onClose={onClose} /> };
      const why = `This panel could not be loaded: ${(e as Error).message}. If the office was just updated, reload this window (Ctrl+R, or Cmd+R on a Mac).`;
      return { default: ({ onClose }) => <Unavailable id={id} why={why} onClose={onClose} /> };
    }
    const loaded = registry[id] as PanelType | undefined;
    return { default: loaded ?? (({ onClose }) => <Unavailable id={id} why="This panel is not available in this build." onClose={onClose} />) };
  }));
}

/**
 * One request, in the side panel over the Inbox (docs/UI-REDESIGN.md, "Inbox"): everything needed to decide, and the
 * decision. Once decided — here, or by someone else in another window — its buttons are gone and what was decided is
 * said; Back returns to the queue, one fewer in it.
 */
function QuestionPanel({ arg, onClose }: { arg: string | null; onClose: () => void }) {
  const q = useOffice((s) => (arg ? s.questions[arg] : undefined));
  const back = () => (useOffice.getState().panelBack.length ? useOffice.getState().backPanel() : onClose());
  if (!q)
    return (
      <Window kit title="Request" onClose={onClose} width={400}>
        <p className="muted">This request is no longer in the office.</p>
      </Window>
    );
  return (
    <Window kit title={q.kind === 'permission' ? 'Permission requested' : q.kind === 'trust_prompt' ? 'Claude Code needs a decision' : 'Question'} onClose={onClose} width={400}>
      <QuestionBody q={q} onDone={back} />
    </Window>
  );
}
registerPanel('question', QuestionPanel);

/** Each family of windows has its colour, the same as its picture's tile: work blue, people violet, the office teal, the break room amber. */

/** One panel of the side panel's stack: in front, or kept mounted under it for Back. */
function PanelEntryView({ panel, arg, active, onBack }: { panel: PanelId; arg: string | null; active: boolean; onBack?: () => void }) {
  const close = () => useOffice.getState().openPanel(null);
  const Component = componentFor(panel);
  const frame = { active, onBack };
  if (!Component)
    return (
      <PanelFrame.Provider value={frame}>
        <Unavailable id={panel} why="This panel is not available in this build." onClose={close} />
      </PanelFrame.Provider>
    );
  // Nothing is shown for the few milliseconds a panel's module takes to load the first time.
  // A window that cannot be drawn says so and can be closed; the office behind it stays.
  return (
    <PanelFrame.Provider value={frame}>
      <Boundary fallback={(error) => <Unavailable id="This window could not be shown" why={`Something in it could not be drawn (${errorLine(error)}). The office is running and nobody's work is affected. Close it and open it again; if it keeps happening, reload this window.`} onClose={close} />}>
        <Suspense fallback={null}>
          {/* (Talk carries the face of whoever it is with: no picture of the window beside it.) */}
          <WindowIcon.Provider value={panel === 'talk' ? null : <span style={{ ['--win-hue' as string]: HUE[panel] ?? '#6ea8ff' }} className="win-icon-in"><Icon id={panel} size={20} /></span>}>
            <Component arg={arg} onClose={close} />
          </WindowIcon.Provider>
        </Suspense>
      </Boundary>
    </PanelFrame.Provider>
  );
}

/**
 * The side panel (docs/UI-REDESIGN.md): what is open in front, and under it — mounted, hidden — what Back returns to,
 * so a list comes back with its filter and scroll. Focus goes to the panel's title when something new comes to the
 * front, and back to whatever opened the panel when it closes.
 *
 * `rootBack`: where nothing is beside the window — on a phone — the first one has a Back too.
 */
export function PanelHost({ rootBack }: { rootBack?: () => void } = {}) {
  const panel = useOffice((s) => s.panel);
  const arg = useOffice((s) => s.panelArg);
  const back = useOffice((s) => s.panelBack);
  const formSeq = useOffice((s) => s.formSeq);
  const backPanel = useOffice((s) => s.backPanel);
  const opener = useRef<HTMLElement | null>(null);
  const front = panel ? `${panel}:${arg ?? ''}` : '';
  useEffect(() => {
    if (!front) {
      // Closed: focus goes back where it came from, if that is still on the page.
      const el = opener.current;
      opener.current = null;
      if (el && el.isConnected && typeof el.focus === 'function') el.focus({ preventScroll: true });
      return;
    }
    const was = document.activeElement as HTMLElement | null;
    if (!opener.current && was && was !== document.body && !was.closest('.side')) opener.current = was;
    // The new front's title takes the focus — unless something inside it already took it (a field that autofocuses).
    const t = window.setTimeout(() => {
      const side = document.querySelector<HTMLElement>('.side:not(.side-under)');
      if (side && !side.contains(document.activeElement)) side.querySelector<HTMLElement>('[data-panel-title]')?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(t);
  }, [front]);
  if (!panel) return null;
  const entries = [...back, { panel, arg }];
  return (
    <>
      {entries.map((en, i) => {
        const top = i === entries.length - 1;
        // Keyed by what it shows: the same entry stays mounted as the stack changes above it.
        return <PanelEntryView key={entryKey(en, formSeq)} panel={en.panel} arg={en.arg} active={top} onBack={top ? (back.length ? backPanel : rootBack) : undefined} />;
      })}
    </>
  );
}
