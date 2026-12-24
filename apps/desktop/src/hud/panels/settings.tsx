import { useTick } from './company-shared.tsx';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { RELEASE_RISK_NAMES, releaseRulesOf, SURROUNDINGS, reviewDefaultOf, surroundingsOf, type AuditEntry, type OwnerSettings, type ReviewBy, type SelfImprovementSettings, type Surroundings } from '@orchestrator/contracts';
import { Badge, Button, Field, Window, timeAgo } from '@orchestrator/ui';
import './panels-work.css';
import { api } from '../../lib/api.ts';
import { leaveHere } from '../../lib/push.ts';
import { DEFAULT_KEYS, setPrefs, usePrefs, type ClientPrefs, type PrefsPatch } from '../../lib/prefs.ts';
import { canChooseOutput, soundChoices } from '../../lib/sound-devices.ts';
import { micLevel } from '../../lib/voice.ts';
import { GATE_MAX, GATE_MIN } from '../../lib/voice-gate.ts';
import { useOffice } from '../../lib/store.ts';
import { act } from '../core.tsx';
import { SignIns } from './sign-ins.tsx';
import { NotificationsSection } from './push-settings.tsx';
import { registerPanel } from './index.tsx';
import { LoadState, fmtDateTime, humanize, keyLabel, useLoad, type PanelProps } from './company-shared.tsx';
import { AutopilotDial } from './growth.tsx';
import { REVIEW_CHOICES } from './task-shared.tsx';
import { Select } from '../select.tsx';
import { Glyph, type GlyphName } from '../glyph.tsx';
import { Hint } from './kit.tsx';

type SectionId = 'company' | 'surroundings' | 'appearance' | 'graphics' | 'controls' | 'sound' | 'account' | 'notifications' | 'improve' | 'workers' | 'audit';

/** 'mine': kept on this computer, for whoever sits at it. 'office': the office's own settings, which its owners change. */
const SECTIONS: Array<{ id: SectionId; icon: GlyphName; label: string; group: 'mine' | 'office'; ownerOnly?: boolean; memberOnly?: boolean; notVisitors?: boolean }> = [
  { id: 'appearance', icon: 'eye', label: 'Appearance', group: 'mine' },
  { id: 'graphics', icon: 'monitor', label: 'Graphics', group: 'mine' },
  { id: 'controls', icon: 'keyboard', label: 'Controls', group: 'mine' },
  { id: 'sound', icon: 'sound', label: 'Sound', group: 'mine' },
  // A member's own way in: their password, and signing out of a browser. The office's own computer has neither.
  { id: 'account', icon: 'key', label: 'Sign-in', group: 'mine', memberOnly: true },
  // On one's own phone or browser (docs/PUSH.md). A visitor is asked nothing and follows nothing.
  { id: 'notifications', icon: 'bell', label: 'Notifications', group: 'mine', notVisitors: true },
  { id: 'company', icon: 'building', label: 'Company', group: 'office' },
  // Where the office stands: what is seen around the building and through its windows.
  { id: 'surroundings', icon: 'tree', label: 'Surroundings', group: 'office' },
  { id: 'improve', icon: 'sprout', label: 'Growth', group: 'office' },
  { id: 'workers', icon: 'users', label: 'Employees', group: 'office' },
  // The audit log is read from the office on request, and only owners may read it.
  { id: 'audit', icon: 'list', label: 'Audit log', group: 'office', ownerOnly: true },
];
// Grouped by whom a change reaches (docs/UI-REDESIGN.md, flow F): yours on this computer, or everyone in this office.
const GROUPS: Array<{ id: 'mine' | 'office'; label: string }> = [
  { id: 'mine', label: 'This computer' },
  { id: 'office', label: 'Everyone in this office' },
];

type SettingsPatch = Partial<Omit<OwnerSettings, 'selfImprovement'>> & { selfImprovement?: Partial<SelfImprovementSettings> };

/** The office's settings are saved one change at a time; the server merges the partial and broadcasts the result. */
function save(patch: SettingsPatch, ok = 'Saved'): Promise<OwnerSettings | undefined> {
  return act(() => api<OwnerSettings>('PATCH', '/settings', patch), ok);
}

/** This computer's preferences: stored here, nothing is asked of the office. */
function savePrefs(patch: PrefsPatch, ok: string): void {
  setPrefs(patch);
  useOffice.getState().toast(ok, 'success');
}

/** One setting that is on or off: its name, what it does in a line (the rest a click away), and a switch at the end. */
function Toggle({ checked, onChange, title, children, disabled }: { checked: boolean; onChange: (v: boolean) => void; title: ReactNode; children?: ReactNode; disabled?: boolean }) {
  return (
    <div className={`k-setting ${disabled ? 'pc-dim' : ''}`}>
      <label className="k-setting-main">
        <span className="k-setting-title">{title}</span>
        <input type="checkbox" className="k-switch" checked={checked} disabled={disabled} onChange={(ev) => onChange(ev.target.checked)} />
      </label>
      {children && <Hint>{children}</Hint>}
    </div>
  );
}

function Choice<T extends string>({ name, value, current, onPick, title, children, disabled }: { name: string; value: T; current: T; onPick: (v: T) => void; title: ReactNode; children: ReactNode; disabled?: boolean }) {
  return (
    <label className={`pc-choice ${current === value ? 'pc-choice-on' : ''} ${disabled ? 'pc-dim' : ''}`}>
      <input type="radio" name={name} checked={current === value} disabled={disabled} onChange={() => onPick(value)} />
      <span>
        <span className="strong">{title}</span>
        <br />
        <span className="small muted">{children}</span>
      </span>
    </label>
  );
}

function CompanySection({ settings, readOnly = false }: { settings: OwnerSettings; /** a colleague: shown as they are, nothing to save */ readOnly?: boolean }) {
  const [companyName, setCompanyName] = useState(settings.companyName);
  const [ownerName, setOwnerName] = useState(settings.ownerName);
  const changed = [companyName.trim() !== settings.companyName && 'company name', ownerName.trim() !== settings.ownerName && 'your name'].filter(Boolean) as string[];
  const dirty = changed.length > 0;
  return (
    <form
      className="col"
      style={{ gap: 12, maxWidth: 720 }}
      onSubmit={(ev) => {
        ev.preventDefault();
        if (dirty) void save({ companyName: companyName.trim(), ownerName: ownerName.trim() });
      }}
    >
      {/* The two names side by side, and under them the same bar that saves an employee's settings. */}
      <div className="k-label">Names</div>
      <div className="grid2">
        <Field label="Company name" hint="Shown in the top bar and in the CEO office.">
          <input value={companyName} onChange={(ev) => setCompanyName(ev.target.value)} />
        </Field>
        <Field label={readOnly ? "The owner's name" : 'Your name'} hint={readOnly ? undefined : 'How employees and colleagues see you.'}>
          <input value={ownerName} onChange={(ev) => setOwnerName(ev.target.value)} />
        </Field>
      </div>
      {!readOnly && <div className="k-savebar" data-company-save>
        <div className="pf-save-note">{dirty ? `Unsaved: ${changed.join(', ')}.` : 'Nothing is changed.'}</div>
        <Button
          variant="ghost"
          className="k-quiet"
          type="button"
          disabled={!dirty}
          onClick={() => {
            setCompanyName(settings.companyName);
            setOwnerName(settings.ownerName);
          }}
        >
          Discard
        </Button>
        <Button variant="primary" type="submit" disabled={!dirty || !companyName.trim()}>
          Save
        </Button>
      </div>}
      <div className="k-label" style={{ marginTop: 8 }}>
        For the whole office
      </div>
      <Toggle checked={settings.gamification} onChange={(gamification) => void save({ gamification })} title="XP, levels and milestones">
        Employees earn XP and levels, and the company reaches milestones that unlock things for the office — only for work that was checked. A level is a record of delivered work; it changes nothing about how work is handed out.
      </Toggle>
      <Toggle checked={settings.nlFallback} onChange={(nlFallback) => void save({ nlFallback })} title="Let Claude interpret commands the rules cannot">
        The command bar understands common instructions by itself. For the rest it can ask Claude on one of your machines, which uses tokens. Either way you see a plan first; nothing changes until you confirm.
      </Toggle>
    </form>
  );
}

/** The places an office can stand in: what each is called, what is there, and a small picture of its sky. */
const PLACES: Record<Surroundings, { name: string; about: string; picture: string }> = {
  studio: { name: 'By itself', about: 'The building alone in the dark, as it has always been.', picture: 'radial-gradient(ellipse at 50% 120%, #1a2230 0%, #0d1118 60%)' },
  skyline: {
    name: 'Skyline',
    about: 'The top floor of a tower at dusk: a city far below with traffic in its streets, lit windows all round, a helicopter on its round.',
    picture: 'repeating-linear-gradient(90deg, #1a1c3a 0 9px, transparent 9px 13px, #23254a 13px 25px, transparent 25px 31px) bottom / 100% 42% no-repeat, linear-gradient(#0a1030, #3a2d6e 45%, #a8627e 72%, #ff8a5c)',
  },
  park: {
    name: 'Park',
    about: 'A pavilion on mown lawns on a clear day: a fountain, a pond, trees moving in the wind, balloons over the hills.',
    picture: 'radial-gradient(circle at 78% 22%, #ffffff 0 7%, transparent 8%), radial-gradient(ellipse at 30% 105%, #4f9a45 0 45%, transparent 46%), radial-gradient(ellipse at 80% 110%, #63ad52 0 50%, transparent 51%), linear-gradient(#2a66c8, #cfe5f6)',
  },
  island: {
    name: 'Island',
    about: 'A small island at sunset: palms, a pier out towards the sun with a boat at its end, sails and a lighthouse far out.',
    picture: 'radial-gradient(circle at 30% 58%, #fff3c4 0 8%, transparent 9%), linear-gradient(transparent 0 62%, #2f7f9a 62% 82%, #e3c690 82%), linear-gradient(#22387a, #b85f8e 40%, #ffb070 62%)',
  },
  north: {
    name: 'Northern lights',
    about: 'A valley deep in snow at night: mountains all round, pines, cabins with their windows lit, a lake that shows the lights, snow falling.',
    picture: 'linear-gradient(160deg, transparent 0 30%, rgba(60, 230, 150, 0.55) 42%, rgba(130, 80, 220, 0.35) 55%, transparent 68%), linear-gradient(transparent 0 70%, #5a6788 70%), linear-gradient(#040816, #0a1832 60%, #1d3c5c)',
  },
  orbit: {
    name: 'Orbit',
    about: 'A station above the Earth: solar wings, a great wheel turning at its end, somebody on a spacewalk, the planet going by below.',
    picture: 'radial-gradient(circle at 70% 190%, #cfe8ff 0 60%, #3f8be0 61% 64%, rgba(63, 139, 224, 0.35) 65% 67%, transparent 68%), radial-gradient(circle at 20% 30%, #ffffff 0 1px, transparent 2px), radial-gradient(circle at 60% 18%, #ffffff 0 1px, transparent 2px), radial-gradient(circle at 85% 40%, #ffffff 0 1px, transparent 2px), #02030a',
  },
};

function SurroundingsSection({ settings }: { settings: OwnerSettings }) {
  const current = surroundingsOf(settings.surroundings);
  return (
    <div className="col" style={{ gap: 12, maxWidth: 720 }} data-settings-section="surroundings">
      <div className="small muted">
        Where the office stands. It is the office’s own — everybody in it sees the same place — and it changes at once. Anywhere but “{PLACES.studio.name}” the outer walls get windows wherever nothing hangs on them or stands against them.
      </div>
      <div className="pc-places" role="radiogroup" aria-label="Where the office stands">
        {SURROUNDINGS.map((id) => (
          <label key={id} className={`pc-choice pc-place ${current === id ? 'pc-choice-on' : ''}`} data-surroundings={id}>
            <span className="pc-place-picture" style={{ background: PLACES[id].picture }} aria-hidden="true" />
            <span className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
              <input type="radio" name="surroundings" checked={current === id} onChange={() => void save({ surroundings: id }, `Surroundings: ${PLACES[id].name}`)} />
              <span>
                <span className="strong">{PLACES[id].name}</span>
                <br />
                <span className="small muted">{PLACES[id].about}</span>
              </span>
            </span>
          </label>
        ))}
      </div>
      <div className="small faint">How much of a place is drawn follows each computer’s own graphics quality (Graphics, under “This computer”): on Low there are fewer trees, cars and flakes.</div>
    </div>
  );
}

/** Light or dark windows (the 3D office is drawn the same in both): seen at once, so nothing is said about it. */
function AppearanceSection() {
  const theme = usePrefs((p) => p.prefs.theme);
  const pick = (t: 'system' | 'light' | 'dark') => setPrefs({ theme: t });
  return (
    <div className="col" style={{ gap: 8, maxWidth: 560 }} role="radiogroup" aria-label="Appearance" data-settings-section="appearance">
      <Choice name="theme" value="system" current={theme} onPick={pick} title="Match the system">
        Light or dark as this computer is set, and changing with it.
      </Choice>
      <Choice name="theme" value="light" current={theme} onPick={pick} title="Light">
        Light windows and menus.
      </Choice>
      <Choice name="theme" value="dark" current={theme} onPick={pick} title="Dark">
        Dark windows and menus.
      </Choice>
    </div>
  );
}

function GraphicsSection() {
  const settings = usePrefs((p) => p.prefs);
  const pick = (quality: ClientPrefs['quality']) => savePrefs({ quality }, `Graphics quality: ${quality}`);
  useTick(2000);
  const perf = (window as unknown as { __orchPerf?: { fps: number; worstFrameMs: number; at: number } }).__orchPerf;
  const fresh = perf && Date.now() - perf.at < 6000 ? perf : null;
  return (
    <div className="col" style={{ gap: 8, maxWidth: 560 }} role="radiogroup" aria-label="Graphics quality">
      <Choice name="quality" value="low" current={settings.quality} onPick={pick} title="Low">
        No shadows, no anti-aliasing, rendered at 1× resolution. For integrated graphics or to save battery.
      </Choice>
      <Choice name="quality" value="medium" current={settings.quality} onPick={pick} title="Medium">
        Shadows on (2048 px shadow map), anti-aliasing, rendered at up to 1.5× display resolution.
      </Choice>
      <Choice name="quality" value="high" current={settings.quality} onPick={pick} title="High">
        Sharper shadows (4096 px shadow map), anti-aliasing, rendered at up to 2× display resolution.
      </Choice>
      <div className="small" aria-live="off">
        <span className="muted">Measured right now: </span>
        {fresh ? (
          <span className={fresh.fps >= 50 ? 'good' : fresh.fps >= 30 ? '' : 'bad'}>
            <span className="mono strong">{fresh.fps.toFixed(0)}</span> frames per second <span className="faint">(slowest frame {fresh.worstFrameMs.toFixed(0)} ms, over the last two seconds)</span>
          </span>
        ) : (
          <span className="faint">not available — the 3D office is not drawing (for example the window is hidden)</span>
        )}
        {fresh && fresh.fps < 30 && settings.quality !== 'low' && <span className="muted"> — a lower quality will help.</span>}
      </div>
      <div className="small faint">Only the 3D office is affected. Terminals and panels always render at full resolution.</div>
      <PowerChoice />
      <div className="set-group-head">
        <Glyph name="palette" size={15} />
        <span className="set-group-title">Office extras</span>
      </div>
      <label className="check">
        <input type="checkbox" checked={settings.projectZones === true} onChange={(ev) => savePrefs({ projectZones: ev.target.checked }, ev.target.checked ? 'Project areas are marked on the floor' : 'Project areas are no longer marked')} />
        <span>
          <span className="strong">Mark project areas on the floor</span>
          <br />
          <span className="field-hint">A coloured outline, a sign and live task counts around desks whose people share a project.</span>
        </span>
      </label>
      <label className="check">
        <input type="checkbox" checked={settings.approachZoom === true} onChange={(ev) => savePrefs({ approachZoom: ev.target.checked }, ev.target.checked ? 'The camera moves closer at a desk' : 'The camera keeps its distance at a desk')} />
        <span>
          <span className="strong">Move the camera closer at a desk</span>
          <br />
          <span className="field-hint">When you stand next to an employee, the camera eases in towards their monitor.</span>
        </span>
      </label>
    </div>
  );
}

/** How often the office may be drawn: saving on battery and while the computer runs warm, always, or never (`pace.ts`). */
function PowerChoice() {
  const power = usePrefs((p) => p.prefs.power);
  const pick = (value: ClientPrefs['power']) => savePrefs({ power: value }, value === 'auto' ? 'Power: saves on battery and when warm' : value === 'save' ? 'Power: always saving' : 'Power: always the full pace');
  useTick(2000);
  const saving = (window as unknown as { __orchPace?: { saving: string | null } }).__orchPace?.saving ?? null;
  const why = saving === 'battery' ? 'the computer runs on its battery' : saving === 'warm' ? 'the computer runs warm' : saving === 'chosen' ? 'you chose it' : null;
  return (
    <div className="col" style={{ gap: 8 }} role="radiogroup" aria-label="Power" data-settings-power={power}>
      <div className="set-group-head">
        <Glyph name="bolt" size={15} />
        <span className="set-group-title">Power</span>
      </div>
      <Choice name="power" value="auto" current={power} onPick={pick} title="Save on battery and when warm">
        The office is drawn half as often (30 frames a second while you work in it, 15 while you do not) when the computer runs on its battery or gets warm — a laptop without a fan stays cool. Otherwise up to about 72 and 30.
      </Choice>
      <Choice name="power" value="save" current={power} onPick={pick} title="Always save">
        Always half as often, plugged in too. For a laptop that still gets hot, or a computer busy with other work.
      </Choice>
      <Choice name="power" value="full" current={power} onPick={pick} title="Always the full pace">
        Never slowed down for the battery or the heat.
      </Choice>
      <div className="small" aria-live="off" data-power-saving={saving ?? 'none'}>
        <span className="muted">Right now: </span>
        {why ? <span>saving, because {why}.</span> : <span className="faint">the full pace.</span>}
      </div>
    </div>
  );
}

const KEY_ACTIONS: Array<{ id: string; label: string; hint: string }> = [
  { id: 'forward', label: 'Move forward', hint: 'Walk / fly forward' },
  { id: 'back', label: 'Move back', hint: 'Walk / fly backward' },
  { id: 'left', label: 'Turn left', hint: 'Turn your character (pans in the overview cameras)' },
  { id: 'right', label: 'Turn right', hint: 'Turn your character (pans in the overview cameras)' },
  { id: 'strafeLeft', label: 'Sidestep left', hint: 'Move sideways without turning' },
  { id: 'strafeRight', label: 'Sidestep right', hint: 'Move sideways without turning' },
  { id: 'interact', label: 'Interact', hint: 'Open the workstation or room you are standing next to' },
  { id: 'talk', label: 'Talk', hint: 'Talk to the employee you are standing next to' },
  { id: 'whip', label: 'Crack the whip', hint: 'A sound and an animation for the employee — or the person — next to you. An owner can make it approve what an employee is waiting for permission to do (Settings → Employees)' },
  { id: 'voice', label: 'Talk to the people near you (hold)', hint: 'Push to talk: while it is held, your microphone is heard by the people near your character — louder the nearer they stand; a meeting room keeps it in. With the microphone always on (Sound), this key switches it off and on' },
  { id: 'emotes', label: 'Gestures (hold)', hint: 'A wheel opens: move the mouse to wave, dance, clap… and let go' },
  { id: 'camera', label: 'Next camera mode', hint: 'CEO → first person → management → free → command center' },
  { id: 'overview', label: 'Company overview', hint: 'Toggle the overview panel' },
  { id: 'map', label: 'Office map', hint: 'Toggle the map' },
  { id: 'tasks', label: 'Tasks', hint: 'Toggle the task board' },
  { id: 'projects', label: 'Projects', hint: 'Toggle the projects panel' },
  { id: 'notifications', label: 'Inbox', hint: 'Toggle the inbox' },
  { id: 'command', label: 'Command bar', hint: 'Tell Orchestrator what to do' },
  { id: 'exit', label: 'Close / leave', hint: 'Close a panel, stand up from a workstation, deselect' },
];

/** The keys in three groups, as Settings → Controls shows them (a key in none of them stands in the last). */
const KEY_GROUPS: Array<{ label: string; icon: GlyphName; ids: string[] }> = [
  { label: 'Moving', icon: 'user', ids: ['forward', 'back', 'left', 'right', 'strafeLeft', 'strafeRight', 'camera'] },
  { label: 'In the office', icon: 'chat', ids: ['interact', 'talk', 'voice', 'emotes', 'whip'] },
  { label: 'Windows', icon: 'list', ids: ['overview', 'map', 'tasks', 'projects', 'notifications', 'command', 'exit'] },
];

const MODIFIER_CODES = new Set(['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight', 'CapsLock']);

/** How this person hears the others talk: theirs to set, on this computer. */
function VoicePrefs() {
  const volume = usePrefs((p) => p.prefs.voiceVolume);
  const muted = usePrefs((p) => p.prefs.voiceMuted);
  return (
    <div className="card col" style={{ gap: 8 }}>
      <div className="section-title" style={{ margin: 0 }}>
        Voices
      </div>
      <div className="small muted">You hear whoever is near your character, louder the nearer they stand; what is said in the meeting room is heard only in it. Nothing is recorded.</div>
      <div className="row" style={{ gap: 12 }}>
        <label className="small grow" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          Their volume here
          <input type="range" min={0} max={1} step={0.05} value={volume} disabled={muted} onChange={(ev) => setPrefs({ voiceVolume: Number(ev.target.value) })} aria-label="Volume of other people's voices" style={{ flex: 1 }} />
          <span className="mono">{Math.round(volume * 100)}%</span>
        </label>
        <label className="check small" style={{ alignItems: 'center' }}>
          <input type="checkbox" checked={muted} onChange={(ev) => savePrefs({ voiceMuted: ev.target.checked }, ev.target.checked ? 'You no longer hear the others talk' : 'You hear the others again')} style={{ marginTop: 0 }} />
          Do not play them
        </label>
      </div>
    </div>
  );
}

/** How loud the office hi-fi is on this computer (what is on belongs to the office: the Hi-fi window). */
function HiFiPrefs() {
  const volume = usePrefs((p) => p.prefs.radioVolume);
  const muted = usePrefs((p) => p.prefs.radioMuted);
  return (
    <div className="card col" style={{ gap: 8 }}>
      <div className="section-title" style={{ margin: 0 }}>
        Hi-fi
      </div>
      <div className="small muted">The office's music, louder the nearer your character stands to the hi-fi. What is on is chosen at the hi-fi itself, for everyone.</div>
      <div className="row" style={{ gap: 12 }}>
        <label className="small grow" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          Its volume here
          <input type="range" min={0} max={1} step={0.05} value={volume} disabled={muted} onChange={(ev) => setPrefs({ radioVolume: Number(ev.target.value) })} aria-label="Volume of the hi-fi" style={{ flex: 1 }} />
          <span className="mono">{Math.round(volume * 100)}%</span>
        </label>
        <label className="check small" style={{ alignItems: 'center' }}>
          <input type="checkbox" checked={muted} onChange={(ev) => savePrefs({ radioMuted: ev.target.checked }, ev.target.checked ? 'The hi-fi is off on this computer' : 'The hi-fi plays here again')} style={{ marginTop: 0 }} />
          Do not play it
        </label>
      </div>
    </div>
  );
}

/** The open microphone as it is heard right now, against the mark above which it is sent. */
function MicMeter({ gate }: { gate: number }) {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setLevel(micLevel()), 80);
    return () => window.clearInterval(timer);
  }, []);
  const at = (v: number) => `${Math.min(100, Math.max(0, (v / GATE_MAX) * 100)).toFixed(1)}%`;
  return (
    <div className="mic-meter" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(1, level / GATE_MAX) * 100)}>
      <div className={`mic-meter-fill ${level >= gate ? 'on' : ''}`} style={{ width: at(level) }} />
      <div className="mic-meter-mark" style={{ left: at(gate) }} />
    </div>
  );
}

/** This computer's sound: where it comes out, which microphone is used, how one talks, and how loud everything is. */
function SoundSection() {
  const prefs = usePrefs((p) => p.prefs);
  const micOff = useOffice((s) => s.micOff);
  const talkKey = keyLabel(prefs.keybindings.voice ?? 'KeyV');
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;

  useEffect(() => {
    if (!media?.enumerateDevices) return;
    let gone = false;
    const list = () => void media.enumerateDevices().then((found) => !gone && setDevices(found), () => undefined);
    list();
    // Headphones plugged in or pulled out while the window is open.
    media.addEventListener?.('devicechange', list);
    return () => {
      gone = true;
      media.removeEventListener?.('devicechange', list);
    };
  }, [media]);

  const mics = soundChoices(devices, 'audioinput', prefs.micDevice);
  const outs = soundChoices(devices, 'audiooutput', prefs.outputDevice);
  const unnamed = devices.length > 0 && !mics.named && !outs.named;
  const outputs = canChooseOutput();

  /** The browser names the devices only once the microphone was allowed: ask, and let go of it at once. */
  const allow = async () => {
    try {
      const stream = await media!.getUserMedia({ audio: true, video: false });
      for (const track of stream.getTracks()) track.stop();
      setDevices(await media!.enumerateDevices());
    } catch {
      useOffice.getState().toast('The microphone was not allowed. Allow it for this page (the icon in the address bar, or your system’s privacy settings).', 'error');
    }
  };

  return (
    <div className="col" style={{ gap: 12, maxWidth: 680 }}>
      <div className="card col" style={{ gap: 10 }}>
        <div className="section-title" style={{ margin: 0 }}>
          Devices
        </div>
        <Field label="Sound comes out of" hint={outputs ? 'Everything the office plays here: voices, the hi-fi, the small effects.' : 'This browser plays on the system’s own device only. Choose your headphones in the system’s sound settings, or use the Orchestrator app or a Chromium browser.'}>
          <Select value={prefs.outputDevice} disabled={!outputs} onChange={(ev) => savePrefs({ outputDevice: ev.target.value }, 'The office’s sound comes out there now')} aria-label="Output device">
            <option value="">System default</option>
            {outs.choices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Microphone" hint="What the people near you hear when you talk.">
          <Select value={prefs.micDevice} onChange={(ev) => savePrefs({ micDevice: ev.target.value }, 'That microphone is used from now on')} aria-label="Microphone">
            <option value="">System default</option>
            {mics.choices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </Select>
        </Field>
        {!media?.enumerateDevices && <div className="pc-note">This page cannot see sound devices: it has to be opened over https, or in the Orchestrator app.</div>}
        {unnamed && (
          <div className="row" style={{ gap: 10 }}>
            <Button onClick={() => void allow()}>Show the devices’ names</Button>
            <span className="small faint">The browser gives their names only once the microphone was allowed for this page. Nothing is sent.</span>
          </div>
        )}
      </div>

      <div className="card col" style={{ gap: 10 }}>
        <div className="section-title" style={{ margin: 0 }}>
          Talking
        </div>
        <div className="col" style={{ gap: 8 }} role="radiogroup" aria-label="How you talk">
          <Choice name="voice-mode" value="hold" current={prefs.voiceMode} onPick={(voiceMode) => savePrefs({ voiceMode }, 'You talk while you hold the key')} title={`Hold ${talkKey} to talk`}>
            Your microphone is on only while the key is held. Nobody hears you otherwise.
          </Choice>
          <Choice name="voice-mode" value="open" current={prefs.voiceMode} onPick={(voiceMode) => savePrefs({ voiceMode }, `Your microphone is on. ${talkKey} switches it off`)} title="Microphone always on">
            You just talk: the people near your character hear you whenever you speak, with no key. {talkKey} switches the microphone off and on, and a light at the bottom of the window shows which it is. Silence and quiet noise are not sent.
          </Choice>
        </div>
        {prefs.voiceMode === 'open' && (
          <div className="col" style={{ gap: 6 }}>
            <label className="small" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              Sent when louder than
              <input type="range" min={GATE_MIN} max={GATE_MAX} step={0.002} value={prefs.micGate} onChange={(ev) => setPrefs({ micGate: Number(ev.target.value) })} aria-label="How loud a sound has to be to be sent" style={{ flex: 1 }} />
            </label>
            <MicMeter gate={prefs.micGate} />
            <div className="small faint">
              {micOff
                ? `The microphone is switched off (${talkKey} switches it on), so the bar stands still.`
                : 'Say something: the bar should pass the white mark and turn green. If it is green while you are silent, move the mark to the right, above the noise of your room.'}
            </div>
          </div>
        )}
        <div className="small faint">The key is yours to change in Controls. You need a character in the office to be heard.</div>
      </div>

      <VoicePrefs />
      <HiFiPrefs />
    </div>
  );
}

function ControlsSection({ capturing, setCapturing }: { capturing: string | null; setCapturing: (id: string | null) => void }) {
  const keys = usePrefs((p) => p.prefs.keybindings);

  useEffect(() => {
    if (!capturing) return;
    // Capture phase on window, so the key reaches neither the office shortcuts nor the panel itself.
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (MODIFIER_CODES.has(e.code) || !e.code) return;
      setCapturing(null);
      if (keys[capturing] !== e.code) savePrefs({ keybindings: { [capturing]: e.code } }, `${KEY_ACTIONS.find((a) => a.id === capturing)?.label ?? capturing}: ${keyLabel(e.code)}`);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [capturing, keys, setCapturing]);

  const users = new Map<string, string[]>();
  for (const a of KEY_ACTIONS) {
    const code = keys[a.id];
    if (code) users.set(code, [...(users.get(code) ?? []), a.label]);
  }
  const duplicates = [...users.entries()].filter(([, who]) => who.length > 1);
  const isDefault = KEY_ACTIONS.every((a) => keys[a.id] === DEFAULT_KEYS[a.id]);

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="small muted">Click a binding, then press the key you want. Bindings follow the physical key position, so they work the same on every keyboard layout.</div>
      {KEY_GROUPS.map((g, gi) => (
        <section key={g.label} className="col" style={{ gap: 6 }}>
          <div className="set-group-head">
            <Glyph name={g.icon} size={15} />
            <span className="set-group-title">{g.label}</span>
          </div>
          <div className="pc-keys">
            {KEY_ACTIONS.filter((a) => g.ids.includes(a.id) || (gi === KEY_GROUPS.length - 1 && !KEY_GROUPS.some((x) => x.ids.includes(a.id)))).map((a) => {
              const code = keys[a.id];
              const dup = !!code && (users.get(code)?.length ?? 0) > 1;
              const on = capturing === a.id;
              return (
                <div key={a.id} className="pc-keyrow">
                  <div className="grow">
                    <div className="truncate">{a.label}</div>
                    <div className="small faint truncate">{a.hint}</div>
                  </div>
                  <button
                    className={`pc-key ${on ? 'pc-key-on' : ''} ${dup ? 'pc-key-dup' : ''}`}
                    aria-label={`${a.label}: ${on ? 'press a key' : keyLabel(code)}. Click to change.`}
                    title={code ? `Key code: ${code}` : 'Not bound'}
                    onClick={() => setCapturing(on ? null : a.id)}
                    onBlur={() => on && setCapturing(null)}
                  >
                    {on ? 'press a key…' : keyLabel(code)}
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      ))}
      {capturing && <div className="pc-info">Waiting for a key for “{KEY_ACTIONS.find((a) => a.id === capturing)?.label}”. Click the binding again to cancel.</div>}
      {duplicates.length > 0 && (
        <div className="pc-note">
          {duplicates.map(([code, who]) => (
            <div key={code}>
              <b>{keyLabel(code)}</b> is bound to more than one action: {who.join(', ')}. They will get in each other's way.
            </div>
          ))}
        </div>
      )}
      <div className="row">
        <Button disabled={isDefault} onClick={() => savePrefs({ keybindings: DEFAULT_KEYS }, 'Keybindings reset to defaults')}>
          Reset to defaults
        </Button>
        <span className="small faint">In a terminal, Escape always belongs to the terminal — it is Claude Code's interrupt key. “?” opens the help.</span>
      </div>
    </div>
  );
}

/** The office's long memory: whether there is one, how much it holds, and the switch. */
function LongMemory({ settings }: { settings: OwnerSettings }) {
  const [st, setSt] = useState<{ available: boolean; version: string | null; filed: number; lastFiledAt: string | null; lastError: string | null } | null>(null);
  useEffect(() => {
    const load = () => api<typeof st>('GET', '/memory').then(setSt, () => undefined);
    void load();
    const t = window.setInterval(load, 10_000);
    return () => window.clearInterval(t);
  }, []);
  const installed = !!st?.version;
  return (
    <Toggle checked={settings.longMemory !== false} onChange={(longMemory) => void save({ longMemory })} title="Long memory (MemPalace)">
      {installed
        ? `The office writes down what is done, decided and learned — finished tasks, your answers, resolved blockers, lessons, meeting decisions, employees' notes — and employees can ask it in plain words (recall). MemPalace ${st!.version} on the office's machine · ${st!.filed} record${st!.filed === 1 ? '' : 's'} so far${st!.lastError ? ` · last problem: ${st!.lastError}` : ''}.`
        : 'Not installed on the office\'s machine, so there is no long memory: this switch does nothing yet. (MemPalace beside the office program — see docs/OPERATIONS.md.)'}
    </Toggle>
  );
}

function ImproveSection({ settings }: { settings: OwnerSettings }) {
  const si = settings.selfImprovement;
  const set = (patch: Partial<SelfImprovementSettings>) => void save({ selfImprovement: patch });
  const off = !si.enabled;
  return (
    <div className="col" style={{ gap: 14, maxWidth: 640 }}>
      <Toggle checked={si.enabled} onChange={(enabled) => set({ enabled })} title="Learn from real work">
        The office keeps what it learns from finished work, gives it to employees with their next tasks, and looks for better ways of working. Off: nothing is learned, used or suggested.
      </Toggle>
      <LongMemory settings={settings} />
      {!off && (
        <div>
          <div className="set-group-head">
            <Glyph name="sprout" size={15} />
            <span className="set-group-title">What the office does with what it learns</span>
          </div>
          <AutopilotDial inSettings />
          <div className="small faint" style={{ marginTop: 6 }}>
            Whatever it does by itself is listed in Growth → Done by itself, with the reason and an Undo. The same choice is at the top of the Growth window.
          </div>
        </div>
      )}
      <div>
        <div className="set-group-head">
          <Glyph name="refresh" size={15} />
          <span className="set-group-title">Retrospectives</span>
        </div>
        <div className="col" style={{ gap: 6 }} role="radiogroup" aria-label="Retrospectives">
          <Choice name="retro" value="off" current={si.retrospectives} onPick={(retrospectives) => set({ retrospectives })} title="Off" disabled={off}>
            Employees are never asked to reflect.
          </Choice>
          <Choice name="retro" value="friction" current={si.retrospectives} onPick={(retrospectives) => set({ retrospectives })} title="After friction" disabled={off}>
            Only after a task that hit a problem: a failed verification, a rejected review, a merge conflict, a blocker, a question, a denied command or a nudge.
          </Choice>
          <Choice name="retro" value="always" current={si.retrospectives} onPick={(retrospectives) => set({ retrospectives })} title="After every task" disabled={off}>
            After every verified task, whether or not anything went wrong.
          </Choice>
        </div>
        <div className="small faint" style={{ marginTop: 6 }}>
          A retrospective is a short prompt delivered into the employee's real session, so it uses a few tokens there. It needs a session with the Orchestrator MCP server.
        </div>
      </div>
      <Toggle checked={si.autoApproveSharedLessons} onChange={(autoApproveSharedLessons) => set({ autoApproveSharedLessons })} title="Auto-approve shared lessons" disabled={off}>
        Lessons an employee proposes for a whole project or the company are used at once. Off: they wait for you in Growth. What an employee learns for themselves is always used.
      </Toggle>
      <Toggle checked={si.learnedRouting} onChange={(learnedRouting) => set({ learnedRouting })} title="Learned routing" disabled={off}>
        Among equally suitable employees, the one with the better record on that kind of task is preferred, once they have finished at least two.
      </Toggle>
      <Toggle checked={si.outcomesAutoRetire !== false} onChange={(outcomesAutoRetire) => set({ outcomesAutoRetire })} title="Retire lessons that do not help" disabled={off}>
        When enough finished tasks show that a lesson makes no difference or makes things worse, the office stops using it and says so in Growth, where you can bring it back. Lessons you wrote yourself are never retired this way.
      </Toggle>
    </div>
  );
}

/**
 * Sleep: how long a session on the office's own machines may sit without work before it is stopped to free memory.
 * Saved when the field is left (or Enter is pressed); what the office keeps is shown back.
 */
/**
 * The release gate (docs/RELEASE-GATE.md): nothing reaches the protected branches or a production server before an
 * owner approved the work. The switch, the branches and the production servers — one per line.
 */
function ReleaseGateSetting({ settings }: { settings: OwnerSettings }) {
  const g = releaseRulesOf(settings);
  const [branches, setBranches] = useState(g.branches.join('\n'));
  const [hosts, setHosts] = useState(g.hosts.join('\n'));
  useEffect(() => setBranches(g.branches.join('\n')), [g.branches.join('\n')]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setHosts(g.hosts.join('\n')), [g.hosts.join('\n')]); // eslint-disable-line react-hooks/exhaustive-deps
  const lines = (v: string) => v.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
  const commit = (key: 'branches' | 'hosts', v: string) => {
    const next = lines(v);
    if (JSON.stringify(next) === JSON.stringify(g[key])) return;
    void save({ releaseGate: { ...g, [key]: next } } as SettingsPatch, key === 'hosts' ? 'Production servers saved' : 'Protected branches saved');
  };
  return (
    <div className="col" style={{ gap: 8 }} data-release-gate>
      <Toggle checked={g.on} onChange={(on) => void save({ releaseGate: { ...g, on } } as SettingsPatch, on ? 'The release gate is on' : 'The release gate is off')} title="Nothing is released before I approve it (the release gate)">
        On: employees work and try things freely — their own branches, the development servers — but a push to a protected branch, merging a pull request, or a change on a production server is <b>refused until an owner approves the ticket</b>. They
        hand the work in with a release plan, you read it in review with what they did, and your approval opens the release for its author and the colleagues on the ticket for a few hours; they report it out when it is done. For a fix that cannot wait, an
        employee's profile has the switch <i>May release</i> (its Settings tab). Holds from the next command of every running session (on a member's computer, once its app is new enough). A command is read for what it says: see the page on the release gate for what it does not see.
      </Toggle>
      {g.on && (
        <>
          <Field label="Protected branches" hint="One per line. Nothing is pushed to these before approval.">
            <textarea rows={2} value={branches} aria-label="Protected branches" onChange={(ev) => setBranches(ev.target.value)} onBlur={() => commit('branches', branches)} style={{ maxWidth: 360 }} />
          </Field>
          <Field label="Production servers" hint="One per line: a host name, an address, or a folder on one (app.example.com, 203.0.113.7, /var/www/app). A command that names one and changes something there is a release; reading is free. Development servers do not go here.">
            <textarea rows={3} value={hosts} aria-label="Production servers" onChange={(ev) => setHosts(ev.target.value)} onBlur={() => commit('hosts', hosts)} style={{ maxWidth: 360 }} />
          </Field>
          <RecentlyHeld />
        </>
      )}
    </div>
  );
}

/** What the gate refused lately: one line each, the command on a click — to see whether it errs. */
function RecentlyHeld() {
  const [held, setHeld] = useState<Array<{ ts: string; employee: string; why: string; what: string }> | null>(null);
  useEffect(() => {
    let gone = false;
    api<{ held?: Array<{ ts: string; employee: string; why: string; what: string }> }>('GET', '/release')
      .then((r) => !gone && setHeld(r.held ?? []))
      .catch(() => !gone && setHeld([]));
    return () => {
      gone = true;
    };
  }, []);
  if (!held?.length) return null;
  return (
    <Field label="Refused lately" hint="What the gate held, newest first. One that should have gone through tells what to change above.">
      <div className="col" style={{ gap: 2 }} data-release-held>
        {held.map((h, i) => (
          <details key={`${h.ts}-${i}`} className="tk-check tk-check-more">
            <summary>
              <span className="tk-check-who">{h.employee}</span>
              <span className="tk-check-what">{h.why}</span>
              <span className="small faint" style={{ flex: 'none' }}>{timeAgo(h.ts)}</span>
            </summary>
            <div className="tk-check-full mono">{h.what}</div>
          </details>
        ))}
      </div>
    </Field>
  );
}

/**
 * Where the office may move people when an account runs out, and what happens when it has room again (T-1572,
 * docs/ACCOUNTS.md): an account below both figures takes them; back, offered or done or not at all.
 */
function FailoverSetting({ settings }: { settings: OwnerSettings }) {
  const room = settings.accountFailoverRoom ?? { fiveHour: 80, sevenDay: 90 };
  const [five, setFive] = useState(String(room.fiveHour));
  const [week, setWeek] = useState(String(room.sevenDay));
  useEffect(() => (setFive(String(room.fiveHour)), setWeek(String(room.sevenDay))), [room.fiveHour, room.sevenDay]);
  const commit = () => {
    const f = Math.round(Number(five));
    const w = Math.round(Number(week));
    if (!Number.isFinite(f) || !Number.isFinite(w) || (f === room.fiveHour && w === room.sevenDay)) return (setFive(String(room.fiveHour)), setWeek(String(room.sevenDay)));
    void save({ accountFailoverRoom: { fiveHour: f, sevenDay: w } }, 'Saved');
  };
  const num = (label: string, v: string, set: (s: string) => void) => (
    <input type="number" min={10} max={99} step={5} value={v} style={{ maxWidth: 80 }} aria-label={label} onChange={(ev) => set(ev.target.value)} onBlur={commit} onKeyDown={(ev) => ev.key === 'Enter' && (ev.target as HTMLInputElement).blur()} />
  );
  return (
    <>
      <Field label="Move them only to an account below (% used)" hint="An account takes employees moved off one that ran out only while it has used less than this of its 5 hours and of its week — so that nobody is moved onto one about to run out too. They are spread over the accounts with room; an employee pinned to their account (Company → AI Providers → Who is on what) is never moved.">
        <div className="row" style={{ gap: 8 }} data-failover-room>
          <span className="small muted">5 hours</span>
          {num('5 hours below', five, setFive)}
          <span className="small muted">week</span>
          {num('Week below', week, setWeek)}
        </div>
      </Field>
      <Field label="When their first account has room again" hint="Those the office moved off an account that ran out: offered to you once in the Inbox, moved back between turns by the office, or left where they are.">
        <Select value={settings.accountMoveBack ?? 'offer'} onChange={(ev) => void save({ accountMoveBack: ev.target.value as OwnerSettings['accountMoveBack'] }, 'Saved')} aria-label="When their first account has room again" style={{ maxWidth: 260 }} data-failover-back>
          <option value="offer">Tell me, I move them back</option>
          <option value="auto">Move them back by itself</option>
          <option value="off">Leave them where they are</option>
        </Select>
      </Field>
    </>
  );
}

function SleepSetting({ settings }: { settings: OwnerSettings }) {
  // An office running an older server does not have the setting yet: shown as off.
  const current = settings.sleepAfterMinutes ?? 0;
  const [minutes, setMinutes] = useState(String(current));
  useEffect(() => setMinutes(String(current)), [current]);
  const commit = () => {
    const n = Math.round(Number(minutes));
    if (minutes.trim() === '' || !Number.isFinite(n) || n === current) return setMinutes(String(current));
    void save({ sleepAfterMinutes: n }, n <= 0 ? 'Sessions are never put to sleep' : `Sessions sleep after ${Math.max(5, Math.min(1440, n))} minutes without work`);
  };
  return (
    <Field
      label="Put idle sessions to sleep after (minutes)"
      hint="An idle Claude Code session still holds memory. A session with no work for this long is stopped — on the office's machines and on members' own computers — and its employee is shown as sleeping; a second session of the same employee is stopped as soon as it rests. Someone with a routine that is on is not stopped. A message, a task, a routine or a meeting wakes it, in the same folder and the same conversation. 0 = never; otherwise at least 5."
    >
      <input type="number" min={0} max={1440} step={5} value={minutes} style={{ maxWidth: 120 }} aria-label="Put idle sessions to sleep after (minutes)" onChange={(ev) => setMinutes(ev.target.value)} onBlur={commit} onKeyDown={(ev) => ev.key === 'Enter' && (ev.target as HTMLInputElement).blur()} />
    </Field>
  );
}

function CompactSetting({ settings }: { settings: OwnerSettings }) {
  // An older server has no such setting: nothing to choose.
  if (settings.compactWindow === undefined) return null;
  const choices = [0, 200_000, 250_000, 300_000, 400_000];
  const now = settings.compactWindow;
  return (
    <Field
      label="Summarise a conversation at"
      hint="Every step an employee takes reads its whole conversation again; most of the usage goes there. Claude Code summarises the conversation a little before this size, and the office gives the employee its task and the central context again. Smaller costs less until summaries come too often. From a session's next start. Claude employees only."
    >
      <Select value={String(now)} onChange={(ev) => void save({ compactWindow: Number(ev.target.value) }, 'Saved: from each session\'s next start')} aria-label="Summarise a conversation at" style={{ maxWidth: 300 }} data-compact-window>
        {(choices.includes(now) ? choices : [...choices, now].sort((a, b) => a - b)).map((n) => (
          <option key={n} value={n}>
            {n === 0 ? "Claude Code's own choice" : `${Math.round(n / 1000)},000 tokens${n === 250_000 ? ' (recommended)' : ''}`}
          </option>
        ))}
      </Select>
    </Field>
  );
}

function CompactAtRestSetting({ settings }: { settings: OwnerSettings }) {
  // An older server has no such setting.
  if (settings.compactAtRest === undefined) return null;
  return (
    <Toggle checked={settings.compactAtRest} onChange={(compactAtRest) => void save({ compactAtRest })} title="Summarise a long conversation while its employee rests">
      Claude keeps a conversation at hand for an hour; the next message after that pays for all of it again. An employee who has rested for 50 minutes with more than 120,000 tokens gets the conversation summarised first. They keep the thread, not every word. Claude employees only.
    </Toggle>
  );
}

function AuditSection() {
  const load = useLoad<AuditEntry[]>('/audit?limit=200');
  const rows = load.data ?? [];
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="row">
        <span className="small muted">The last {rows.length || 200} recorded actions, newest first. Secrets are redacted before anything is stored.</span>
        <span className="grow" />
        <Button small onClick={load.reload} disabled={load.loading}>
          Refresh
        </Button>
      </div>
      <LoadState load={load} what="the audit log" />
      {load.data && rows.length === 0 && <div className="small muted">Nothing has been recorded yet.</div>}
      {rows.length > 0 && (
        <table className="tbl">
          <thead>
            <tr>
              <th>Time</th>
              <th>Actor</th>
              <th>Action</th>
              <th>Target</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const detail = r.detail && Object.keys(r.detail).length ? JSON.stringify(r.detail) : '';
              // The detail as words ("employee Noor · reason asleep"), the whole of it on the row's tooltip.
              const readable = r.detail
                ? Object.entries(r.detail)
                    .filter(([, v]) => v !== null && v !== undefined && v !== '' && typeof v !== 'object')
                    .map(([k, v]) => `${humanize(k)} ${String(v)}`)
                    .join(' · ')
                : '';
              return (
                <tr key={r.id} title={detail || undefined}>
                  <td className="small mono muted pc-nowrap" title={r.ts}>
                    {fmtDateTime(r.ts)}
                  </td>
                  <td>
                    <Badge tone={r.actor.startsWith('owner') ? 'info' : 'muted'}>{r.actor}</Badge>
                  </td>
                  <td className="mono pc-nowrap">{r.action}</td>
                  {/* Takes what the other columns leave, and cuts its lines there (the whole row is on its tooltip). */}
                  <td style={{ width: '100%', maxWidth: 0 }}>
                    <div>
                      {readable ? <div className="small truncate">{readable}</div> : null}
                      {r.target && (
                        <div className="mono small faint truncate" title={r.target}>
                          {r.target}
                        </div>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

/**
 * A member's own sign-in: the password they come in with at the office's address, and leaving a browser they signed in on.
 * (Whether a member may have a password at all is not decided here — anybody who is in may give themselves one.)
 */
function AccountSection() {
  const me = useOffice((s) => s.me);
  const load = useLoad<{ hasPassword: boolean; passwordSession: boolean }>('/me');
  const data = load.data;
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  if (!data) return <LoadState load={load} what="your sign-in" />;
  const mismatch = !!again && next !== again;
  const ready = next.length >= 8 && next === again && (!data.hasPassword || !!current) && !busy;
  const change = async () => {
    setBusy(true);
    const done = await act(() => api('POST', '/me/password', { current, password: next }), data.hasPassword ? 'Password changed' : 'Password set');
    setBusy(false);
    if (!done) return;
    // Sessions made with the old password are over — this one too, when it was one.
    if (data.passwordSession) {
      await leaveHere();
      return;
    }
    setCurrent('');
    setNext('');
    setAgain('');
    load.reload();
  };
  const signOut = async () => {
    await api('POST', '/logout').catch(() => undefined);
    await leaveHere();
  };
  return (
    <div className="col" style={{ gap: 16 }} data-settings-section="account">
      <div className="pc-info">
        You are in this office as <b>{me?.name}</b> ({me?.role}). {data.hasPassword ? 'You can sign in at the office’s address in a browser with that name and your password.' : 'With a password you can also sign in at the office’s address in a browser, with that name.'}
      </div>
      <form
        className="col"
        style={{ gap: 8, maxWidth: 360 }}
        onSubmit={(ev) => {
          ev.preventDefault();
          if (ready) void change();
        }}
      >
        <div className="section-title">{data.hasPassword ? 'Change your password' : 'Set a password'}</div>
        {/* For a password manager: which account this is. */}
        <input type="text" value={me?.name ?? ''} autoComplete="username" readOnly hidden />
        {data.hasPassword && <input type="password" value={current} maxLength={200} placeholder="Current password" aria-label="Current password" autoComplete="current-password" onChange={(e) => setCurrent(e.target.value)} />}
        <input type="password" value={next} maxLength={200} placeholder="New password (at least 8 characters)" aria-label="New password" autoComplete="new-password" onChange={(e) => setNext(e.target.value)} />
        <input type="password" value={again} maxLength={200} placeholder="New password, once more" aria-label="New password, once more" autoComplete="new-password" onChange={(e) => setAgain(e.target.value)} />
        {mismatch && <div className="small bad">The two do not match.</div>}
        <div className="row" style={{ gap: 8 }}>
          <Button variant="primary" type="submit" disabled={!ready}>
            {data.hasPassword ? 'Change password' : 'Set password'}
          </Button>
        </div>
        <div className="small faint">Changing it signs out every browser that was signed in with the old one. The desktop app stays in.</div>
      </form>
      <div className="col" style={{ gap: 8 }}>
        <div className="section-title">Where you are signed in</div>
        <div className="small muted">Each browser, phone and app you are in with, however you came in. Lost a phone? Sign it out here: it is out at once.</div>
        <SignIns />
      </div>
      {data.passwordSession && !window.orchestrator && (
        <div className="col" style={{ gap: 8 }}>
          <div className="section-title">This browser</div>
          <div className="small muted">Signed in with your password. It stays signed in for 30 days unless you sign out.</div>
          <div className="row">
            <Button onClick={() => void signOut()} data-sign-out>
              Sign out
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function SettingsPanel({ arg, onClose }: PanelProps) {
  const settings = useOffice((s) => s.settings);
  // Only owners change the office; everyone changes what is their own.
  const owner = useOffice((s) => s.me?.role === 'owner');
  const role = useOffice((s) => s.me?.role ?? 'visitor');
  // The office's own computer is not a member: nothing to sign in with.
  const member = useOffice((s) => !!s.me && s.me.id !== 'owner' && !!s.me.id);
  const sections = SECTIONS.filter((s) => (owner || !s.ownerOnly) && (member || !s.memberOnly) && (role !== 'visitor' || !s.notVisitors));
  const [picked, setSection] = useState<SectionId>(sections.some((s) => s.id === arg) ? (arg as SectionId) : owner ? 'company' : 'graphics');
  const section = sections.some((s) => s.id === picked) ? picked : 'graphics';
  const [capturing, setCapturing] = useState<string | null>(null);
  // On a phone the sections are a line that slides (docs/PHONE.md): the chosen one is on the screen.
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    nav.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [section, !settings]);
  if (!settings) return null;
  const pick = (id: SectionId) => {
    setCapturing(null);
    setSection(id);
  };
  const current = SECTIONS.find((s) => s.id === section)!;
  const readOnly = current.group === 'office' && !owner;
  return (
    // While a key is being captured the window must not react to Escape: it may be the key being bound.
    <Window kit title="Settings" subtitle={`${GROUPS.find((g) => g.id === current.group)!.label} · ${current.label}`} onClose={capturing ? undefined : onClose} width={940} flush>
      <div className="split pc-fixed" style={{ gridTemplateColumns: '190px 1fr' }}>
        <nav className="split-side list" aria-label="Settings sections" ref={nav}>
          {GROUPS.map((g) => (
            <div key={g.id} className="pc-navgroup" role="group" aria-label={g.label}>
              <div className="section-title">{g.label}</div>
              <div className="small faint pc-navhint">{g.id === 'mine' ? 'Yours, saved on this computer.' : owner ? 'A change reaches everyone, at once.' : 'Changed by its owners.'}</div>
              {sections
                .filter((s) => s.group === g.id)
                .map((s) => (
                  <button key={s.id} className={`pc-rowbtn pc-rowbtn-icon ${section === s.id ? 'list-item-on' : ''}`} aria-current={section === s.id} onClick={() => pick(s.id)}>
                    <Glyph name={s.icon} size={16} />
                    {s.label}
                  </button>
                ))}
            </div>
          ))}
        </nav>
        <div className="split-main">
          {current.group === 'mine' && section !== 'account' && section !== 'notifications' && (
            <div className="pc-info" style={{ marginBottom: 12 }} data-settings-scope="mine">
              Yours alone, kept on this computer, and the same in every office you open from here.</div>
          )}
          {current.group === 'office' && !readOnly && section !== 'audit' && (
            <div className="pc-info pc-info-shared" style={{ marginBottom: 12 }} data-settings-scope="office">
              <b>Everyone in this office</b> — what you change here changes for everyone in it, at once.
            </div>
          )}
          {readOnly && (
            <div className="pc-info" style={{ marginBottom: 12 }} data-settings-scope="office-readonly">
              These settings belong to the office and only its owners can change them — you are here as a {role}, so they are shown as they are.
            </div>
          )}
          {section === 'appearance' && <AppearanceSection />}
          {section === 'graphics' && <GraphicsSection />}
          {section === 'controls' && <ControlsSection capturing={capturing} setCapturing={setCapturing} />}
          {section === 'sound' && <SoundSection />}
          {section === 'account' && <AccountSection />}
          {section === 'notifications' && <NotificationsSection />}
          {current.group === 'office' && (
            // A disabled fieldset switches off every control inside it at once.
            <fieldset className="pc-plain" disabled={readOnly}>
              {section === 'company' && <CompanySection settings={settings} readOnly={readOnly} />}
              {section === 'surroundings' && <SurroundingsSection settings={settings} />}
              {section === 'improve' && <ImproveSection settings={settings} />}
              {section === 'workers' && (
                <div className="col" style={{ gap: 12, maxWidth: 640 }}>
                  <div className="set-group-head">
                    <Glyph name="shield" size={15} />
                    <span className="set-group-title">Safety</span>
                    <span className="set-group-note">what still comes to you first</span>
                  </div>
                  <Toggle checked={settings.autoAsksHighRisk !== false} onChange={(autoAsksHighRisk) => void save({ autoAsksHighRisk })} title="On Auto, still ask me before high-risk commands">
                    Employees on <b>Auto</b> do not ask for permission; Claude Code's own auto mode decides what is safe. With this on, high-risk commands — pushing, sudo, deploying, publishing, broad deletions, reading credential files — still
                    come to you first.
                  </Toggle>
                  <Toggle
                    checked={(settings.unrestrictedAsksHighRisk ?? settings.autoAsksHighRisk) !== false}
                    onChange={(unrestrictedAsksHighRisk) => void save({ unrestrictedAsksHighRisk })}
                    title="On Unrestricted, still ask me before high-risk commands"
                  >
                    Employees on <b>Unrestricted</b> run without any permission checks. With this on, the same high-risk commands are still held until you answer. <b>Off: an Unrestricted employee is never stopped for approval</b> — pushing, sudo,
                    deploying, deleting, reading credential files all run at once, and nothing asks you. Switching it off takes effect at once, also for sessions that are already running (on a computer with an older desktop app, the session is started again between turns, once); switching it back on starts each such session again between turns.
                    Either way the office's own files on a machine stay fenced off, and a project's deny rules still refuse what they refuse.
                  </Toggle>
                  <Toggle checked={settings.acceptStartPrompts !== false} onChange={(acceptStartPrompts) => void save({ acceptStartPrompts })} title="Answer Claude Code's start-up questions for me">
                    When a session starts in a folder for the first time, Claude Code asks whether to <b>trust the folder</b>; the first time an account runs an <b>Unrestricted</b> employee it shows its <b>Bypass Permissions warning</b> ("you accept
                    all responsibility…"). With this on, the office answers yes to both by itself — the folder for whoever you put there, the warning for whoever an owner put on Unrestricted, on the office's own machines — and says so in the feed.
                    Off: the folder is still trusted for employees on Auto and Unrestricted, and everything else waits for your answer in the Inbox.
                  </Toggle>
                  <Toggle checked={settings.whipApproves === true} onChange={(whipApproves) => void save({ whipApproves })} title="The whip approves">
                    Off: the whip is only for show. On: cracking it at an employee who is waiting for a permission approves that request — for whoever may decide it anyway, and on the record as theirs, like an approval from the Inbox.
                    It approves whatever they asked: look at the request first.
                  </Toggle>
                  <Toggle checked={settings.breakChat !== false} onChange={(breakChat) => void save({ breakChat })} title="Employees talk on their breaks">
                    Two employees on a break together in the break room talk to each other in the office chat — a few lines, by turns. <b>Every line is a turn of that employee's own Claude</b>, so it uses their Claude usage: at most eight
                    lines a talk, the same two not again within twenty minutes, at most six talks an hour in the office. Off: they only seem to talk. What you say near an employee away from their desk is answered either way.
                  </Toggle>
                  <Toggle checked={settings.comeToYou !== false} onChange={(comeToYou) => void save({ comeToYou })} title="Employees come to you">
                    An employee can come over to you in the office to tell you something out loud (asked to, or when its question has waited a minute and a half for an owner who is here), and cracks the whip at you every two minutes if you do not
                    answer — three times at most, then it leaves it in your Inbox. Off: they write to your Inbox only.
                  </Toggle>
                  <Toggle checked={settings.freeTime !== false} onChange={(freeTime) => void save({ freeTime })} title="Free time: employees decide what to do">
                    An employee with nothing to do for a few minutes, while someone is in the office, decides itself what to do with its free time — the break room, a word with a colleague at their desk (who answers, if free), walking up to
                    you, a gesture — and reacts as it likes when you walk up to it. <b>Each is a turn of that employee's own Claude</b>: at most once in twenty minutes each, twelve an hour in the office. Off: they only move as the picture places them.
                  </Toggle>
                  <Toggle checked={settings.aliveV2 === true} onChange={(aliveV2) => void save({ aliveV2 })} title="Alive v2 (in development): employees bring news over in person">
                    When an employee finishes a task (or hands it to review) in a project a colleague works on, it walks over to that colleague's desk and says so — only once it is there, only while both are free. If either gets work on
                    the way, it turns back and comes again later. Off: the office only notes what it would do.
                  </Toggle>
                  {settings.aliveV2 === true && (
                    <div className="col" style={{ gap: 8 }} role="radiogroup" aria-label="How much they do on their own">
                      <Choice name="aliveIntensity" value="calm" current={settings.aliveIntensity ?? 'natural'} onPick={(aliveIntensity) => void save({ aliveIntensity })} title="Calm">
                        A visit a minute at most, in the office's own words — no turn of anyone's model.
                      </Choice>
                      <Choice name="aliveIntensity" value="natural" current={settings.aliveIntensity ?? 'natural'} onPick={(aliveIntensity) => void save({ aliveIntensity })} title="Natural">
                        Each decides for themselves whether to go and says it in their own words — a short turn of their model, 24 an hour in the office at most.
                      </Choice>
                      <Choice name="aliveIntensity" value="social" current={settings.aliveIntensity ?? 'natural'} onPick={(aliveIntensity) => void save({ aliveIntensity })} title="Social">
                        As Natural, more often: 48 turns an hour at most.
                      </Choice>
                    </div>
                  )}
                  <div className="set-group-head">
                    <Glyph name="bolt" size={15} />
                    <span className="set-group-title">What they work with</span>
                    <span className="set-group-note">tools, accounts, rest</span>
                  </div>
                  <Toggle checked={settings.workersInheritMcp} onChange={(workersInheritMcp) => void save({ workersInheritMcp })} title="Employees also get your MCP servers, connectors and plugins">
                    Off: employees get only the office's own tools — cheaper per request, and they reach their folder and the office, nothing else of yours. On: they also get your own MCP servers and connectors, whatever those can reach, and the plugins
                    of your Claude account. On a member's own computer the plugins of their account stay either way. Takes effect for a session the next time it starts.
                  </Toggle>
                  <Toggle checked={settings.employeesBrowser !== false} onChange={(employeesBrowser) => void save({ employeesBrowser })} title="Employees have a browser">
                    On: on machines where a browser for employees is installed (Machines shows which), every session gets one of its own — headless, empty at each start — to look at what it builds, read documentation and take the screenshots it
                    leaves as evidence. A page an employee opens can say anything, and what a page says can steer a model: leave this off for work that must not touch the web. Takes effect for a session the next time it starts.
                  </Toggle>
                  <Toggle checked={settings.employeesMen !== false} onChange={(employeesMen) => void save({ employeesMen })} title="Employees have MEN, the memory">
                    On: on machines where MEN is installed (Machines shows which), your own employees there get it — a memory that keeps what was decided, done and learned across sessions, and hands it back when it matters. Never a rented
                    employee, a website's, or one on a member's computer. What MEN keeps there is shared by every employee who has it. Takes effect for a session the next time it starts.
                  </Toggle>
                  <Toggle checked={settings.employeesSetModels !== false} onChange={(employeesSetModels) => void save({ employeesSetModels })} title="Employees may change models and effort">
                    An employee may set the <b>model</b> and the <b>effort</b> of their own and their colleagues' sessions — a project manager putting routine work on a lighter model, say — with a reason that is in the feed and the audit log.
                    Never the level, never the Claude account, never a member's team lead, and not across to or from a member's own computer. Off: only you change them.
                  </Toggle>
                  <Toggle checked={settings.accountFailover !== false} onChange={(accountFailover) => void save({ accountFailover })} title="Move employees to another Claude account when theirs runs out">
                    On: when the Claude account an employee runs on has used up its allowance and the same machine has another account with room, the employee is put on that one and their session starts again there, so nobody waits for a reset.
                    Off: they wait. Accounts are added in Company → AI Providers.
                  </Toggle>
                  {settings.accountFailover !== false && <FailoverSetting settings={settings} />}
                  <SleepSetting settings={settings} />
                  <CompactSetting settings={settings} />
                  <CompactAtRestSetting settings={settings} />
                  <div className="set-group-head">
                    <Glyph name="users" size={15} />
                    <span className="set-group-title">Who decides on the work</span>
                    <span className="set-group-note">reviews, managers, releases</span>
                  </div>
                  <div className="field" data-review-default>
                    <span className="field-label">Finished work is reviewed by</span>
                    <Select aria-label="Finished work is reviewed by" value={reviewDefaultOf(settings)} onChange={(e) => void save({ reviewDefault: e.target.value as ReviewBy })} style={{ width: 'auto', alignSelf: 'flex-start' }}>
                      {REVIEW_CHOICES.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </Select>
                    <span className="field-hint">
                      {REVIEW_CHOICES.find((c) => c.id === reviewDefaultOf(settings))!.hint} This is what every new task starts with, whoever makes it — you, an employee, a routine; each task can be set differently when it is made or
                      afterwards. A part of a divided task is not reviewed on its own: the whole is.
                    </span>
                  </div>
                  <Toggle checked={settings.employeesManageBoard !== false} onChange={(employeesManageBoard) => void save({ employeesManageBoard })} title="Employees manage the task board themselves">
                    On: any employee can release a waiting task, unblock one (saying how), give a task to a colleague, review a colleague's finished work, and start a colleague who is needed — so work goes on without you. Off: those are yours.
                    Either way no employee approves a permission request, marks work done without verification, or deletes anything.
                  </Toggle>
                  <div className="field" data-managers-as-boss>
                    <span className="field-label">Project managers act for you</span>
                    <span className="field-hint">
                      A <b>Project Manager</b> is next to you: it approves or sends back reviews, decides every employee&apos;s <b>permission requests</b> and <b>deployment questions</b> (its yes opens the release gate), and its own requests and releases go through — each on the record. It still answers to you and asks you about money, direction and what cannot be undone. You can decide anything yourself first. A client renting an employee may approve that employee&apos;s steps in their own work (Access → Rent).
                    </span>
                  </div>
                  <ReleaseGateSetting settings={settings} />
                </div>
              )}
              {section === 'audit' && <AuditSection />}
            </fieldset>
          )}
        </div>
      </div>
    </Window>
  );
}
registerPanel('settings', SettingsPanel);
