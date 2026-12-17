import { Html } from '@react-three/drei';
import { crackAt, sentBack, type Told } from './whip-back.ts';
import { useFrame, useThree } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Character, type PoseName } from './Character.tsx';
import { hiddenLabels, labelRegistry, type LabelBox } from './labels.ts';
import { Lineup } from './character/Lineup.tsx';
import type { PersonView, WalkRequest } from './types.ts';
import { deskSeat, type World } from './world.ts';
import { MoveBox, PACKED, Thing } from './MoveBox.tsx';
import { CHAT_WORDS, breakPlan, markInUse, plantAt, waterAt, type BreakAct } from './break-room.ts';

/** Where they are right now: the places People gave them and where they stand (for `employeesAwayNear`). */
const awayNow: { positions: Map<string, THREE.Vector3> | null; places: Map<string, string>; speeds: Map<string, number>; talking: Set<string>; works: Map<string, { id: string; outcome: WorkOutcome; at: number }> } = { positions: null, places: new Map(), speeds: new Map(), talking: new Set(), works: new Map() };
/** Places away from a desk where somebody passing by may talk to an employee (docs/OFFICE-CHAT.md). */
const AWAY = new Set(['break', 'lobby', 'callon', 'visit']);
/** A gesture somebody made (the wheel), where they stood, and when (ms). */
export interface Gesture {
  name: string;
  at: number;
  x: number;
  z: number;
}
/** What each employee said last, and when (ms): a listener next to them takes it in (`listenerTakes`). */
const lastSaid = new Map<string, { text: string; at: number }>();

/** Within this many metres, an employee talking with the boss turns to them. */
const FACE_REACH = 8;
/** The activity states of a session at work (as `WORKING_STATES` in contracts). */
const WORKING = new Set(['thinking', 'reading', 'coding', 'testing', 'debugging', 'running_command', 'researching', 'planning', 'reviewing', 'delegating', 'meeting']);

/**
 * The employees within `reach` metres of (x, z) who are away from their desks — on a break, or with no desk — nearest
 * first: they hear what is said there (docs/OFFICE-CHAT.md).
 */
export function employeesAwayNear(x: number, z: number, reach = 4): string[] {
  const at = awayNow.positions;
  if (!at) return [];
  return [...awayNow.places]
    .filter(([id, place]) => AWAY.has(place) && at.has(id))
    .map(([id]) => ({ id, d: Math.hypot(at.get(id)!.x - x, at.get(id)!.z - z) }))
    .filter((p) => p.d <= reach)
    .sort((a, b) => a.d - b.d)
    .map((p) => p.id);
}
import { SEATED_GESTURES, coffeeAt, isEmotePose, sipping } from './character/motion.ts';
import { bubbleAt, bubbleParts } from './bubble.ts';
import { personalityOf } from '@orchestrator/contracts';
import { nextGlance, type Glance, type Seen } from './attention.ts';
import { HelperFigure, shownHelpers, type ShownHelper } from './Helpers.tsx';
import { FRESH_MS, WITNESS_REACH, witnessReaction, workReaction, type WorkOutcome } from './character/reactions.ts';
import { ANSWER_REACH, GLANCE_REACH, GREET_REACH, NOTICE_REACH, answerTo, dancesNow, fidgetFor, gestureFor, greetNow, listenerTakes, sidestep, visitWhom, walkPace } from './alive.ts';
import { useActs } from './character/acts.ts';
import type { EmotePose } from './character/motion.ts';

interface Dest {
  key: string;
  x: number;
  z: number;
  rot: number;
  sit: boolean;
  place: 'desk' | 'meeting' | 'break' | 'visit' | 'lobby' | 'board' | 'pack' | 'callon';
  /** In the break room: what they do at this place (`break-room.ts`). */
  act?: BreakAct;
  /** Which of the places for the same thing (the two at the dartboard take turns by it). */
  slot?: number;
  /** Sent back with the whip: at a run. */
  run?: boolean;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * A Builder never sleeps (the owner's word, 2026-12-17; docs/plans/BUILDERS.md): with no session, or nothing of their
 * work to show, they are at the drawing board — the one place the office shows work it does not see, by the owner's word.
 */
const neverSleeps = (v: PersonView) => v.roleKey === 'builder';
const QUIET = new Set<PoseName>(['offline', 'idle', 'still']);

/** Seated pose for a real activity state. Nothing here can show work that is not happening — except a Builder's drawing. */
function seatedPose(v: PersonView, place: Dest['place']): PoseName {
  const pose = statePose(v, place);
  return neverSleeps(v) && place === 'desk' && QUIET.has(pose) ? 'drawing' : pose;
}

function statePose(v: PersonView, place: Dest['place']): PoseName {
  if (!v.live) return 'offline';
  if (place === 'meeting') return 'talking';
  if (place === 'break') return 'idle';
  switch (v.activity) {
    case 'coding':
    case 'debugging':
    case 'running_command':
      return 'typing';
    case 'reading':
    case 'researching':
    case 'reviewing':
      return 'reading';
    case 'testing':
    case 'delegating':
    // Their turn is over and a command of theirs runs on: they watch it.
    case 'waiting_command':
      return 'watching';
    case 'thinking':
      return 'thinking';
    case 'planning':
      return 'planning';
    case 'waiting_answer':
    case 'needs_approval':
      return 'raiseHand';
    case 'blocked':
      return 'blocked';
    case 'task_complete':
      return 'celebrate';
    case 'idle':
      return 'idle';
    case 'meeting':
      return 'talking';
    case 'offline':
      return 'offline';
    // waiting_input, paused, unknown: sitting still. We do not act out a state we cannot see.
    default:
      return 'still';
  }
}

const STATE_CLASS: Record<string, string> = {
  coding: 'work',
  debugging: 'work',
  running_command: 'work',
  testing: 'work',
  reading: 'work',
  researching: 'work',
  reviewing: 'work',
  planning: 'work',
  thinking: 'work',
  delegating: 'work',
  waiting_answer: 'ask',
  needs_approval: 'ask',
  blocked: 'bad',
  task_complete: 'good',
  idle: 'idle',
  waiting_input: 'wait',
  waiting_command: 'cmd',
  paused: 'wait',
  unknown: 'unknown',
  offline: 'off',
  meeting: 'work',
};

const ICON = { question: '?', approval: '?', blocked: '!', done: '✓' } as const;

/** How long someone has to be thinking or reading (on a planning task) before they get up and walk to the board. */
const BOARD_DWELL_MS = 3000;

const OUCH = ['JAO!', 'AU!', 'JOJ!', 'AJOJ!', 'OPA!', 'EJ!'];

/**
 * How employees get about: a brisk walk (units per second), reached and left over a step or so (units per second
 * squared), turning toward where they are going at up to this many radians per second.
 */
const WALK_SPEED = 1.9;
/** Sent back to the desk with the whip. */
const RUN_SPEED = 4.6;
const WALK_ACCEL = 5.5;
const WALK_TURN = 5.5;

/** Turn `r.rot` toward `want`, eased and no faster than a person turns; returns what is left of the turn. */
function turnToward(r: { rot: number }, want: number, dt: number): number {
  let diff = want - r.rot;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  const by = THREE.MathUtils.clamp(diff * (1 - Math.exp(-dt * 9)), -WALK_TURN * dt, WALK_TURN * dt);
  r.rot += by;
  return Math.abs(diff - by);
}

// One person is gone through again only when something about that person changed, not whenever anyone's did.
const Person = memo(function Person({
  v,
  reportArrival,
  whippedAt,
  world,
  dest,
  player,
  selected,
  cutaway,
  hideLabels,
  onSelect,
  onContext,
  positions,
  lastGesture,
  music,
  bench,
}: {
  v: PersonView;
  /** A Builder's bench: the free desks of the Builders' room, where its helpers sit (docs/plans/BUILDERS.md). */
  bench?: Array<{ x: number; z: number; rot: number }>;
  /** Alive v2: this window holds the lease for this person's walk — it says when they are there. */
  reportArrival?: (intentId: string, revision: number, leaseId: string) => void;
  whippedAt: number;
  /** The newest gesture somebody made in the office (the wheel), and where: those standing near answer it. */
  lastGesture: Gesture | null;
  /** The office's hi-fi is playing. */
  music: boolean;
  world: World;
  dest: Dest;
  player: THREE.Vector3;
  selected: boolean;
  cutaway: boolean;
  hideLabels: boolean;
  onSelect: (id: string) => void;
  onContext: (id: string, x: number, y: number) => void;
  positions: Map<string, THREE.Vector3>;
}) {
  const group = useRef<THREE.Group>(null);
  const { camera } = useThree();
  const rt = useRef({ x: dest.x, z: dest.z, rot: dest.rot, v: 0, path: [] as Array<[number, number]>, key: dest.key, tx: dest.x, tz: dest.z, trot: dest.rot, arrived: true, holdUntil: 0 });
  /** Alive v2: how long the walker has stood at the place (ms), and which walk was already reported. */
  const there = useRef({ ms: 0, told: '' });
  const [moving, setMoving] = useState(false);
  // Come up to somebody — a colleague at their desk, the one to talk with on a break, the boss: a wave as they get there.
  const wasMoving = useRef(false);
  useEffect(() => {
    if (wasMoving.current && !moving && v.live && (dest.place === 'visit' || dest.place === 'callon' || (dest.place === 'break' && dest.act === 'chat'))) setGesture({ name: 'wave', at: Date.now() });
    wasMoving.current = moving;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moving]);
  const [far, setFar] = useState(false);
  const look = useRef(0);
  const saysParts = useRef<{ text: string; parts: string[] }>({ text: '', parts: [] });
  // As a living person (alive.ts): their own pace, a wave when the boss comes near, a gesture with what they say.
  const pace = useMemo(() => walkPace(hash(`${v.id}:pace`)), [v.id]);
  const fidgetTurn = useRef(-1);
  const [gesture, setGesture] = useState<{ name: EmotePose; at: number } | null>(null);
  const acts = useActs({ emote: gesture, whipAt: v.swingAt });
  // A gesture it decided to make itself (mind.ts): played once, if it is fresh.
  useEffect(() => {
    const g = v.gestureAt;
    if (g && isEmotePose(g.name) && Date.now() - g.at < 20_000) setGesture({ name: g.name, at: Date.now() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v.gestureAt?.at]);
  const greet = useRef({ near: false, at: 0 });
  /** Who is next to them on a break, to look at. */
  const mate = useRef<string | null>(null);
  /** At the desk with nobody come to them: a glance at someone talking near or walking past (attention.ts). */
  const glance = useRef<Glance>({ id: null, until: 0 });
  // Its helpers as drawn: the running ones and, for a moment, those just done (Helpers.tsx). The employee answers them
  // from its chair: a wave to one it sends off, a thumbs up to one that is done.
  const [shown, setShown] = useState<ShownHelper[]>([]);
  const helperKey = (v.helpers ?? []).map((h) => h.id).join('|');
  useEffect(() => {
    const now = Date.now();
    setShown((prev) => {
      const next = shownHelpers(prev, v.helpers ?? [], performance.now());
      const was = new Set(prev.filter((h) => !h.leftAt).map((h) => h.id));
      const is = new Set((v.helpers ?? []).map((h) => h.id));
      const came = [...is].some((id) => !was.has(id));
      const went = [...was].some((id) => !is.has(id));
      if (v.live && (came || went)) setGesture({ name: went ? 'thumbsUp' : 'wave', at: now + 250 });
      return next;
    });
    if (!(v.helpers ?? []).length) {
      // (The last one's wave and walk off, then gone.)
      const t = setTimeout(() => setShown((prev) => shownHelpers(prev, [], performance.now())), 2600);
      return () => clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [helperKey]);
  useEffect(() => {
    if (!shown.some((h) => h.leftAt)) return;
    const t = setTimeout(() => setShown((prev) => shownHelpers(prev, v.helpers ?? [], performance.now())), 2600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);
  /** What came of colleagues' work that they have already answered (`character/reactions.ts`). */
  const witnessed = useRef(new Set<string>());
  /** Their style (the same as the office's: `personalityOf`). */
  const style = useMemo(() => personalityOf(v.id, v.roleKey ?? ''), [v.id, v.roleKey]);
  // Their work just came out (a check passed or failed, done, stuck): the body answers it, once (character/reactions.ts).
  useEffect(() => {
    const w = v.work;
    if (w) awayNow.works.set(v.id, w);
    else awayNow.works.delete(v.id);
    if (!w || !v.live || Date.now() - w.at > FRESH_MS) return;
    const sitting = dest.sit && rt.current.arrived;
    const g = workReaction(w.outcome, style.expressiveness, sitting, `${v.id}:${w.id}`);
    if (g && (!sitting || SEATED_GESTURES.has(g))) setGesture({ name: g, at: Date.now() + 300 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v.work?.id]);
  const tookIn = useRef(0);
  const danced = useRef(-1);
  // Somebody near made a gesture: answered in kind, a moment later (standing, not at work).
  const answered = useRef(0);
  useEffect(() => {
    const g = lastGesture;
    if (!g || g.at === answered.current || Date.now() - g.at > 2000) return;
    answered.current = g.at;
    const r = rt.current;
    if (!v.live || dest.sit || !r.arrived || Math.hypot(g.x - r.x, g.z - r.z) > ANSWER_REACH) return;
    const reply = answerTo(g.name, hash(`${v.id}:${g.at}`));
    if (!reply) return;
    const t = window.setTimeout(() => setGesture({ name: reply, at: Date.now() }), 350 + (hash(v.id) % 700));
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastGesture]);
  /** How far aside they step to let somebody pass (metres, to their left when negative). */
  const side = useRef(0);
  const sideWant = useRef(0);
  const tag = useRef<HTMLDivElement>(null);
  // Which tag goes first when tags cover each other (labels.ts): in focus, waiting for a decision, then the nearest.
  const tier = useRef(2);
  tier.current = selected ? 0 : v.attention === 'question' || v.attention === 'approval' || v.attention === 'blocked' ? 1 : 2;
  const phase = useMemo(() => (hash(v.id) % 628) / 100, [v.id]);
  const frame = useRef(0);
  /** How much of this person is drawn: 0 everything, 1 without the smallest parts, 2 from far away. */
  const detail = useRef(0);
  /** So that not everyone is looked at in the same frame. */
  const detailTurn = useRef(Math.floor(Math.random() * 12));
  // HTML overlays mounted in the scene's very first commit sometimes never appear (a name tag that is
  // simply missing); they are added once this person has been drawn.
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    if (!drawn) return;
    const at = new THREE.Vector3();
    labelRegistry.set(v.id, {
      el: () => tag.current,
      at: () => (group.current ? group.current.getWorldPosition(at) : null),
      tier: () => tier.current,
    });
    return () => void labelRegistry.delete(v.id);
  }, [drawn, v.id]);
  // Gone from the office (let go, or their member left): nothing is left standing where they were — a mark over their head would hang in the air.
  useEffect(() => {
    // (For the UI tests: how many times this person was put into the scene — once, unless they left it and came back.)
    const probe = ((window as any).__orchScene ??= {});
    (probe.personMounts ??= {})[v.id] = (probe.personMounts[v.id] ?? 0) + 1;
    return () => void positions.delete(v.id);
  }, [v.id, positions]);
  // Whipped: flinch for a moment, then carry on exactly as before.
  const [ouch, setOuch] = useState<string | null>(null);
  useEffect(() => {
    if (!whippedAt || Date.now() - whippedAt > 1500) return;
    // `whippedAt` is when the crack lands (a moment after the swing starts): flinch then, not before.
    const lands = Math.max(0, whippedAt - Date.now());
    const t1 = window.setTimeout(() => setOuch(OUCH[Math.floor(Math.random() * OUCH.length)]!), lands);
    const t2 = window.setTimeout(() => setOuch(null), lands + 950);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [whippedAt]);

  // Moved to another machine (`docs/MOVE.md`): their desk goes into a box while it is under way (the share over their
  // head); when it is done the box shows 100 % and they carry it to their new place, and put it down when they sit.
  const packing = !!v.moving && v.moving.phase !== 'failed';
  const packedAt = useRef<string | null>(null);
  const [carrying, setCarrying] = useState(false);
  const [arrived100, setArrived100] = useState(false);
  /** At 100 %: a moment at the desk while the box is closed, before they pick it up and go. */
  const [closing, setClosing] = useState(false);
  const closingUntil = useRef(0);
  const [closeTick, setCloseTick] = useState(0);
  // Talking in the break room: the two take turns (by the clock, so both see the same), a word now and then.
  const [speaking, setSpeaking] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const mug = useRef<THREE.Group>(null);
  // The share shown counts up to what has been done rather than jumping there (a small folder goes in a blink).
  const [shownPct, setShownPct] = useState(0);
  const targetPct = v.moving && v.moving.phase !== 'failed' ? v.moving.percent : 0;
  useEffect(() => {
    if (!v.moving || v.moving.phase === 'failed') {
      setShownPct(0);
      return;
    }
    const t = window.setInterval(() => setShownPct((p) => (p >= targetPct ? targetPct : Math.min(targetPct, p + 3))), 90);
    return () => window.clearInterval(t);
  }, [targetPct, v.moving]);
  useEffect(() => {
    if (packing) {
      if (packedAt.current === null) packedAt.current = v.deskId ?? '';
      return;
    }
    if (packedAt.current === null) return;
    const from = packedAt.current;
    packedAt.current = null;
    if (v.moving?.phase === 'failed') return;
    // Done: 100 %, the box closed at the desk, and off with it — to a new desk, or (the same desk on another machine of the office) only a moment.
    setArrived100(true);
    setCarrying(true);
    setClosing(true);
    closingUntil.current = Date.now() + 1400;
    window.setTimeout(() => {
      setClosing(false);
      setCloseTick((n) => n + 1);
    }, 1450);
    if ((v.deskId ?? '') === from) {
      const t = window.setTimeout(() => {
        setCarrying(false);
        setArrived100(false);
      }, 2500);
      return () => window.clearTimeout(t);
    }
  }, [packing, v.moving?.phase, v.deskId]);
  useEffect(() => {
    // Sat down at the new place: the box is put away.
    if (carrying && !moving && !packing && rt.current.arrived && rt.current.key === dest.key) {
      const t = window.setTimeout(() => {
        setCarrying(false);
        setArrived100(false);
      }, 600);
      return () => window.clearTimeout(t);
    }
  }, [carrying, moving, packing, dest.key]);

  useEffect(() => {
    const r = rt.current;
    // (The box is being closed: they set off when it is.)
    if (Date.now() < closingUntil.current) return;
    // A new place to be — or the same place moved (the owner rearranged the desks): walk there.
    if (r.key === dest.key && Math.abs(r.tx - dest.x) < 1e-3 && Math.abs(r.tz - dest.z) < 1e-3) return;
    // Alive v2 (docs/ALIVE-V2.md): a look toward where they are going comes before the first step; turned back on the
    // way, they slow, stop a moment and turn on the planted foot before walking off the other way.
    const wasAlive = r.key.startsWith('alive:');
    if (dest.key.startsWith('alive:') || (wasAlive && !r.arrived)) r.holdUntil = performance.now() + (wasAlive && !r.arrived ? 700 : 400);
    r.key = dest.key;
    r.tx = dest.x;
    r.tz = dest.z;
    r.trot = dest.rot;
    r.path = world.nav.path(r.x, r.z, dest.x, dest.z);
    r.arrived = false;
    setMoving(true);
  }, [dest.key, dest.x, dest.z, world, closeTick]);

  useFrame((_s, rawDt) => {
    const r = rt.current;
    const g = group.current;
    if (!g) return;
    if (!r.arrived && performance.now() < r.holdUntil) {
      // Holding a moment before setting off: slowing to a stop, turning toward the way they will go.
      const dt = Math.min(rawDt, 0.05);
      r.v = Math.max(0, r.v - WALK_ACCEL * 2 * dt);
      const next = r.path[0] ?? [r.tx, r.tz];
      if (r.v > 0.05) {
        r.x += Math.sin(r.rot) * r.v * dt;
        r.z += Math.cos(r.rot) * r.v * dt;
      }
      if (Math.hypot(next[0] - r.x, next[1] - r.z) > 0.05) turnToward(r, Math.atan2(next[0] - r.x, next[1] - r.z), dt * 0.6);
    } else if (!r.arrived) {
      const dt = Math.min(rawDt, 0.05);
      if (!r.path.length) {
        // There: turn to face the way this place is used before sitting down (or standing) at it. (The place this walk
        // was to — not a newer one they have not set off for yet: they are not put there.)
        r.x = r.tx;
        r.z = r.tz;
        r.v = 0;
        if (turnToward(r, r.trot, dt) < 0.04) {
          r.arrived = true;
          r.rot = r.trot;
          setMoving(false);
        }
      } else {
        // Up to pace over the first step, and down again over the last one before the place they are going to.
        const p0 = r.path[0]!;
        const p1 = r.path[1];
        const left = r.path.length > 2 ? Infinity : Math.hypot(p0[0] - r.x, p0[1] - r.z) + (p1 ? Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) : 0);
        const top = (dest.run ? RUN_SPEED : WALK_SPEED) * pace;
        r.v = Math.min(top, Math.sqrt(2 * WALK_ACCEL * (dest.run ? 2.5 : 1) * left) + 0.3, r.v + WALK_ACCEL * (dest.run ? 2.5 : 1) * dt);
        let step = r.v * dt;
        while (step > 0 && r.path.length) {
          const next = r.path[0]!;
          const dx = next[0] - r.x;
          const dz = next[1] - r.z;
          const d = Math.hypot(dx, dz);
          if (d <= step) {
            // Past a corner of the route without losing the rest of this frame's step.
            r.x = next[0];
            r.z = next[1];
            r.path.shift();
            step -= d;
          } else {
            r.x += (dx / d) * step;
            r.z += (dz / d) * step;
            turnToward(r, Math.atan2(dx, dz), dt);
            step = 0;
          }
        }
      }
    }
    // Talking with the boss (docs/OFFICE-CHAT.md): standing, they turn to face them, and back when the talk is over.
    if (r.arrived && !dest.sit) {
      const near = Math.hypot(player.x - r.x, player.z - r.z) < FACE_REACH;
      const want = v.facesYou && near ? Math.atan2(player.x - r.x, player.z - r.z) : r.trot;
      let d = want - r.rot;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      if (Math.abs(d) > 0.02) turnToward(r, want, Math.min(rawDt, 0.05));
    }
    // Two coming the same way give each other room: a step aside while passing (drawn only; the route is the same).
    if (!r.arrived && frame.current % 3 === 0) sideWant.current = sidestep(r, positions, v.id);
    else if (r.arrived) sideWant.current = 0;
    side.current += (sideWant.current - side.current) * Math.min(1, rawDt * 4);
    g.position.set(r.x + Math.cos(r.rot) * side.current, 0, r.z - Math.sin(r.rot) * side.current);
    g.rotation.y = r.rot;
    let p = positions.get(v.id);
    if (!p) positions.set(v.id, (p = new THREE.Vector3()));
    p.set(r.x, 0, r.z);
    awayNow.speeds.set(v.id, r.arrived ? 0 : r.v);
    // Alive v2: the window holding the lease says when the walker is at the colleague's desk — within 0.45 m of the
    // place for a quarter of a second, for this walk's revision, once.
    const cue = v.alive;
    if (reportArrival && cue && cue.action === 'walk' && cue.leaseId && dest.key === `alive:${cue.id}`) {
      const near = Math.hypot(r.x - dest.x, r.z - dest.z) < 0.45;
      there.current.ms = near ? there.current.ms + rawDt * 1000 : 0;
      const k = `${cue.id}:${cue.revision}`;
      if (there.current.ms >= 250 && there.current.told !== k) {
        there.current.told = k;
        reportArrival(cue.id, cue.revision, cue.leaseId);
      }
    } else there.current.ms = 0;
    // The boss near: standing away from the desk, they look at them and greet them as they come; at the desk, a glance up.
    const toBoss = Math.hypot(player.x - r.x, player.z - r.z);
    const away = r.arrived && !dest.sit && (dest.place === 'break' || dest.place === 'lobby' || dest.place === 'callon' || dest.place === 'visit');
    // At the desk, somebody come over to them (a colleague for a word, see `visitWhom`): they look up at them.
    const visited = r.arrived && dest.place === 'desk';
    const notices = v.live && ((away && toBoss < NOTICE_REACH) || (r.arrived && dest.place === 'desk' && toBoss < GLANCE_REACH));
    if (away && v.live) {
      const t = Date.now();
      if (greetNow(toBoss, greet.current.near, greet.current.at, t)) {
        greet.current.at = t;
        setGesture({ name: 'wave', at: t });
      }
      greet.current.near = toBoss <= GREET_REACH + 0.8;
    } else greet.current.near = false;
    if (away && v.live && frame.current % 20 === 0) {
      const t = Date.now();
      // Listening: what the one next to them has just said is taken in — a clap, a thumbs up, a shrug, mostly nothing.
      const heard = mate.current ? lastSaid.get(mate.current) : undefined;
      if (heard && t - heard.at < 2500 && heard.at !== tookIn.current) {
        tookIn.current = heard.at;
        const g = listenerTakes(heard.text, hash(`${v.id}:${heard.at}`));
        if (g) setGesture({ name: g, at: t + 600 });
      }
      // The hi-fi plays, they stand about on a break: a little dance now and then.
      if (music && dest.place === 'break' && dest.act !== 'chat' && !v.chatting && (!gesture || t - gesture.at > 30_000) && dancesNow(hash(v.id), t) && Math.floor(t / 40_000) !== danced.current) {
        danced.current = Math.floor(t / 40_000);
        setGesture({ name: 'dance', at: t });
      }
    }
    // A colleague near them whose work just came good: a clap or a thumbs up now and then (character/reactions.ts).
    if (v.live && r.arrived && frame.current % 20 === 11 && awayNow.works.size && !packing && !carrying) {
      const t = Date.now();
      for (const [oid, w] of awayNow.works) {
        if (oid === v.id || t - w.at > FRESH_MS || witnessed.current.has(w.id)) continue;
        const q = positions.get(oid);
        if (!q) continue;
        const d = Math.hypot(q.x - r.x, q.z - r.z);
        if (d > WITNESS_REACH) continue;
        witnessed.current.add(w.id);
        const g = witnessReaction(w.outcome, style.expressiveness, d, `${v.id}:${w.id}`);
        if (g && (!gesture || t - gesture.at > 4000) && (!dest.sit || SEATED_GESTURES.has(g))) setGesture({ name: g, at: t + 700 });
        break;
      }
    }
    // The small things the body does by itself (alive.ts, `fidgetFor`): a look at the watch while waiting, a hand to
    // the chin over a hard bit, a stretch… Not while walking, being talked to, or with the hands full.
    if (v.live && r.arrived && frame.current % 30 === 7 && !packing && !carrying && !v.chatting && !v.facesYou) {
      const t = Date.now();
      const f = fidgetFor(v.id, t, {
        sitting: dest.sit,
        working: WORKING.has(v.activity),
        waiting: v.attention === 'question' || v.attention === 'approval' || !!v.waitingSince,
        busy: !!dest.act && dest.act !== 'tv',
        expressiveness: style.expressiveness,
      });
      if (f && f.turn !== fidgetTurn.current && (!gesture || t - gesture.at > 8000) && (!dest.sit || SEATED_GESTURES.has(f.name))) {
        fidgetTurn.current = f.turn;
        setGesture({ name: f.name, at: t });
      }
    }
    // Someone who needs the boss, or is talking with them, or has just noticed them, looks toward the boss.
    if (v.attention === 'question' || v.attention === 'approval' || v.facesYou || notices) {
      let a = Math.atan2(player.x - r.x, player.z - r.z) - r.rot;
      while (a > Math.PI) a -= Math.PI * 2;
      while (a < -Math.PI) a += Math.PI * 2;
      look.current += (THREE.MathUtils.clamp(a, -1.1, 1.1) - look.current) * Math.min(1, rawDt * 4);
    } else if (away || visited) {
      // On a break: they look at whoever is next to them — the one they talk with, the one at the machine beside them.
      if (frame.current % 15 === 0) {
        let best: string | null = null;
        let bestD = away ? 2.6 : 1.5;
        for (const [id, q] of positions) {
          if (id === v.id || (visited && awayNow.places.get(id) !== 'visit')) continue;
          const d = Math.hypot(q.x - r.x, q.z - r.z);
          if (d < bestD) {
            bestD = d;
            best = id;
          }
        }
        mate.current = best;
      }
      // At the desk with nobody come over: a glance at someone talking near, or walking past, now and then.
      if (visited && !mate.current && v.live && frame.current % 10 === 3) {
        const seen: Seen[] = [];
        for (const [id, q] of positions) {
          if (id === v.id || Math.abs(q.x - r.x) > 4 || Math.abs(q.z - r.z) > 4) continue;
          seen.push({ id, x: q.x, z: q.z, speed: awayNow.speeds.get(id) ?? 0, speaking: awayNow.talking.has(id) });
        }
        glance.current = nextGlance({ id: v.id, x: r.x, z: r.z, rot: r.rot, working: WORKING.has(v.activity), focus: style.focus }, seen, glance.current, Date.now());
      } else if (mate.current || !visited) glance.current = { id: null, until: 0 };
      const looking = mate.current ?? (visited ? glance.current.id : null);
      const q = looking ? positions.get(looking) : undefined;
      let a = q ? Math.atan2(q.x - r.x, q.z - r.z) - r.rot : 0;
      while (a > Math.PI) a -= Math.PI * 2;
      while (a < -Math.PI) a += Math.PI * 2;
      // (Over the shoulder is too far to look: then straight ahead — except for somebody come over to them at the desk,
      // whom they turn round to as far as the head goes.)
      const reach = visited && mate.current ? 2.6 : 1.6;
      const want = Math.abs(a) < reach ? THREE.MathUtils.clamp(a, visited && mate.current ? -1.15 : -1.0, visited && mate.current ? 1.15 : 1.0) : 0;
      look.current += (want - look.current) * Math.min(1, rawDt * 3);
    } else look.current *= 0.9;
    frame.current++;
    if (!drawn) setDrawn(true);
    if (frame.current % 3 === 0 && tag.current) {
      // Tags shrink with distance but never balloon when the owner stands right next to someone.
      // They are never switched off by distance: a name is how the owner finds someone across the floor.
      const d = camera.position.distanceTo(g.position);
      tag.current.style.transform = `translateY(-50%) scale(${THREE.MathUtils.clamp((cutaway ? 15 : 9) / d, 0.42, 1.1).toFixed(3)})`;
    }
    // From across the office the smallest parts of a person (eyes, cuffs, buttons) are thinner than a pixel, and their
    // shadows smaller still. They are left out there: in a full office people are two thirds of everything drawn, and
    // every part drawn costs the same whether it can be seen or not. Closer than a few desks, everything is back.
    if (frame.current % 12 === detailTurn.current && g) {
      const d = camera.position.distanceTo(g.position);
      const was = detail.current;
      const tier = was === 0 ? (d > 16 ? 1 : 0) : was === 1 ? (d < 14 ? 0 : d > 30 ? 2 : 1) : d < 27 ? 1 : 2;
      // Applied again every time even when the tier has not changed: a change of clothes brings new parts.
      detail.current = tier;
      const hideBelow = tier === 0 ? 0 : tier === 1 ? 0.045 : 0.062;
      const shadowFrom = tier === 0 ? 0 : tier === 1 ? 0.12 : 0.25;
      g.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || !m.geometry) return;
        if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
        const size = m.geometry.boundingSphere?.radius ?? 1;
        if (m.userData.casts === undefined) m.userData.casts = m.castShadow;
        // Hidden by layer, not by `visible`: whether a part is shown at all stays the character's own business.
        const hide = size < hideBelow;
        if (hide !== (m.userData.left === true)) {
          m.userData.left = hide;
          m.layers.set(hide ? 1 : 0);
        }
        const casts = m.userData.casts === true && size >= shadowFrom;
        if (m.castShadow !== casts) m.castShadow = casts;
      });
    }
    if (frame.current % 30 === 0) {
      const limit = cutaway ? 95 : 38;
      const isFar = camera.position.distanceToSquared(g.position) > limit * limit;
      if (isFar !== far) setFar(isFar);
    }
    // In the break room: what they use is told so (the machine pours, the door opens), and talk goes by turns.
    // Said out loud in the office chat (docs/OFFICE-CHAT.md): their own words over their head for a while, wherever they are.
    // (A few words at a time, as subtitles: the whole line is in the chat.)
    if (v.says && saysParts.current.text !== v.says.text) {
      saysParts.current = { text: v.says.text, parts: bubbleParts(v.says.text) };
      lastSaid.set(v.id, { text: v.says.text, at: v.says.at });
      // Something new said: with a gesture that goes with it, now and then (standing, and only while it is fresh).
      const g = Date.now() - v.says.at < 4000 && !dest.sit ? gestureFor(v.says.text, hash(v.says.text)) : null;
      if (g) setGesture({ name: g, at: Date.now() });
    }
    const real = v.says ? bubbleAt(saysParts.current.parts, Date.now() - v.says.at) : null;
    // (Others near look up at somebody really saying something: attention.ts.)
    if (real) awayNow.talking.add(v.id);
    else awayNow.talking.delete(v.id);
    if (real) {
      if (real !== said) setSaid(real);
      if (!speaking) setSpeaking(true);
      if ((dest.place === 'break' || dest.place === 'visit') && dest.act && r.arrived) markInUse(dest.act, dest.slot);
    } else if ((dest.place === 'break' || dest.place === 'visit') && dest.act && r.arrived) {
      markInUse(dest.act, dest.slot);
      // (The cooler bubbles while the cup is under its tap; the can pours while it is tipped: `BreakThings`.)
      if (dest.act === 'water' && waterAt(_s.clock.elapsedTime, phase).phase === 'fill') markInUse('water', 1);
      if (dest.act === 'plant' && plantAt(_s.clock.elapsedTime, phase).pouring) markInUse('plant', 1);
      if (v.chatting) {
        // Listening, or thinking of an answer: no made-up words in between real ones.
        if (speaking) setSpeaking(false);
        if (said) setSaid(null);
      } else if (dest.act === 'chat') {
        const turn = Math.floor(_s.clock.elapsedTime / 3.6);
        const mine = Number(dest.key.split(':')[1] ?? 0) % 2 === turn % 2;
        if (mine !== speaking) setSpeaking(mine);
        const word = mine && turn % 3 !== 2 ? CHAT_WORDS[(hash(v.id) + turn) % CHAT_WORDS.length]! : null;
        if (word !== said) setSaid(word);
      }
    } else {
      if (speaking) setSpeaking(false);
      if (said) setSaid(null);
    }
    if (mug.current) mug.current.visible = dest.place === 'break' && dest.act === 'coffee' && r.arrived && sipping(coffeeAt(_s.clock.elapsedTime, phase));
    // Before the character animates (see `motion` in Character.tsx): its feet are then placed for this frame's position.
  }, -1);

  // No session and no desk to sleep at: dozing on their feet.
  // (Packing their desk: busy with the hands at it, whatever the session is doing — it is stopped meanwhile.)
  const atBox = packing && !carrying && !moving && dest.place === 'pack';
  // At something in the break room (`break-room.ts`): standing at the counter, the fridge, or talking; or on the sofa.
  const act = dest.place === 'break' && !moving ? dest.act : undefined;
  const usual: PoseName = moving ? 'walk' : dest.sit ? (act === 'tv' || act === 'read' ? 'watching' : seatedPose(v, dest.place)) : v.live || carrying || packing || neverSleeps(v) ? 'stand' : 'doze';
  const pose: PoseName = ouch && !moving ? 'ouch' : acts.pose && !moving && (!dest.sit || acts.pose === 'whip' || (isEmotePose(acts.pose) && SEATED_GESTURES.has(acts.pose))) && v.live ? acts.pose : usual;
  const cls = STATE_CLASS[v.activity] ?? 'unknown';
  ((window as any).__dbgPose ??= {})[v.id] = [pose, moving, dest.sit, act, rt.current.arrived];
  const labelY = moving || !dest.sit ? 1.95 : 1.62;

  return (
    <group ref={group} position={[dest.x, 0, dest.z]} rotation={[0, dest.rot, 0]}>
      <group
        onClick={(e) => {
          e.stopPropagation();
          onSelect(v.id);
        }}
        onContextMenu={(e) => {
          e.stopPropagation();
          e.nativeEvent.preventDefault();
          onContext(v.id, e.nativeEvent.clientX, e.nativeEvent.clientY);
        }}
        onPointerOver={() => (document.body.style.cursor = 'pointer')}
        onPointerOut={() => (document.body.style.cursor = '')}
      >
        <Character appearance={v.appearance} pose={pose} cue={acts.cue ?? whippedAt} whip={acts.whipping} offline={!v.live && !packing && !carrying && !neverSleeps(v)} look={look} level={v.level} phase={phase} frozen={() => far} carrying={carrying && !closing && (moving || !dest.sit)} packing={atBox} breakAct={act && act !== 'tv' ? act : null} actSlot={dest.slot ?? 0} speaking={speaking} />
      </group>
      {(atBox || (carrying && (closing || moving || !dest.sit))) && (
        // One box: on the desk in front of them, open and filling, then closed there; then in both hands in front of the chest.
        <group position={atBox || closing ? PACK_BOX : [0, 0.86, 0.36]}>
          <MoveBox fill={carrying ? 1 : shownPct / 100} closed={carrying} name={v.name} />
        </group>
      )}
      {dest.place === 'break' && dest.act === 'coffee' && (
        // The cup, in the right hand while they drink from it.
        <group ref={mug} position={[-0.1, 1.38, 0.2]} visible={false}>
          <mesh>
            <cylinderGeometry args={[0.038, 0.034, 0.09, 14]} />
            <meshStandardMaterial color="#f2f0ea" roughness={0.4} />
          </mesh>
        </group>
      )}
      {dest.sit && !moving && shown.length > 0 &&
        // Its subagents: small helpers that walk in beside the chair, work there, wave and walk off (Helpers.tsx).
        shown.map((h) => {
          // At a desk of the bench when there is one free for its place (in this person's own frame), else beside the chair.
          const b = bench?.[h.slot];
          const seat = b ? toLocal(b, dest) : null;
          return <HelperFigure key={h.id} parent={v.appearance} helper={h} index={h.slot} hideLabels={hideLabels} far={() => far} seat={seat} from={seat ? { x: 0, z: -0.3 } : undefined} />;
        })}
      {said && !hideLabels && (
        <Html position={[0, labelY, 0]} center zIndexRange={[38, 0]} style={{ pointerEvents: 'none' }}>
          <div className="chat-wrap">
            <div className="chat-bubble">{said}</div>
          </div>
        </Html>
      )}
      {atBox &&
        // What is still to go in, beside the box to their right.
        PACKED.map((p, i) =>
          shownPct / 100 < p.at ? (
            <group key={p.kind} position={PACK_THINGS[i]}>
              <Thing kind={p.kind} />
            </group>
          ) : null,
        )}
      {drawn && (packing || arrived100) && !hideLabels && (
        <Html position={[0, labelY, 0]} center zIndexRange={[40, 0]} style={{ pointerEvents: 'none' }}>
          <div className="move-wrap" data-move-badge={v.id}>
            <div className={`move-badge ${arrived100 ? 'move-badge-done' : ''}`}>
              <span className="move-badge-box">📦</span>
              {arrived100 ? '100' : shownPct}
              <span className="move-badge-pct">%</span>
            </div>
          </div>
        </Html>
      )}
      {selected && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
          <ringGeometry args={[0.5, 0.58, 40]} />
          <meshBasicMaterial color="#6ea8ff" transparent opacity={0.9} toneMapped={false} />
        </mesh>
      )}
      {ouch && (
        <Html position={[0, labelY, 0]} center zIndexRange={[45, 0]} style={{ pointerEvents: 'none' }}>
          {/* Lifted clear of the name tag, which sits just above this point. */}
          <div className="ouch-wrap">
            <div className="ouch-bubble">{ouch}</div>
          </div>
        </Html>
      )}
      {drawn && (
        <Html position={[0, labelY, 0]} center zIndexRange={[30, 0]} style={{ pointerEvents: 'none', display: hideLabels ? 'none' : 'block' }}>
          <div ref={tag} className={`tag tag-${cls} ${v.dimmed ? 'tag-dim' : ''} ${selected ? 'tag-selected' : ''}`}>
            {v.attention && <div className={`tag-icon tag-icon-${v.attention}`}>{ICON[v.attention]}</div>}
            <div className="tag-name">
              {v.name}
              {v.controlled && <span className="tag-ctl">YOU</span>}
            </div>
            <div className="tag-state">{v.label}</div>
            {v.goal && (
              <div className="tag-goal" title={`Goal: ${v.goal}`}>
                🎯 {v.goal}
              </div>
            )}
            {v.background && (
              <div className="tag-bg" title={v.background.what}>
                ⏳ {v.background.count > 1 ? `${v.background.count} commands running` : v.background.what}
              </div>
            )}
            {v.taskKey && (
              <div className="tag-task">
                {v.taskKey}
                {v.progress != null && (
                  <span className="tag-bar">
                    <i style={{ width: `${v.progress}%` }} />
                  </span>
                )}
              </div>
            )}
          </div>
        </Html>
      )}
    </group>
  );
});

/**
 * All employees in the office. Where an avatar is and how it moves is a
 * visualisation of recorded state: a seat at their desk, a chair in a real
 * meeting, the project board while thinking through a planning task, the break
 * room when genuinely idle, or a walk to a colleague's desk when a real
 * collaboration request was sent.
 */
/** Height of a desk top (`DESK_SIZE.h`). */
const DESK_TOP = 0.74;
/** Where someone stands to pack their desk (`docs/MOVE.md`), in their seat's frame: beside the chair, at the desk's front edge. */
const PACK_SPOT = { x: 0.5, z: 0.02 };
/** The box on the desk in front of them, and the things still to go in beside it (to their right), in their own frame. */
const PACK_BOX: [number, number, number] = [0.02, DESK_TOP, 0.56];
const PACK_THINGS: Array<[number, number, number]> = [
  [-0.36, DESK_TOP, 0.5],
  [-0.5, DESK_TOP, 0.66],
  [-0.3, DESK_TOP, 0.72],
  [-0.46, DESK_TOP, 0.42],
  [-0.22, DESK_TOP, 0.6],
];

export function People({
  people,
  whips,
  world,
  walks,
  player,
  selectedId,
  cutaway,
  hideLabels,
  onSelect,
  onContext,
  positions,
  onBreakPair,
  clientId,
  onAliveArrived,
  calls,
  lastGesture,
  music,
}: {
  people: PersonView[];
  /** Who the owner last cracked the whip at, and when (ms). A visual gag: nothing about their work changes. */
  whips: Record<string, number>;
  world: World;
  walks: WalkRequest[];
  player: THREE.Vector3;
  selectedId: string | null;
  cutaway: boolean;
  /** Sitting at a workstation: the terminal has the owner's attention, not the tags. */
  hideLabels: boolean;
  onSelect: (id: string) => void;
  onContext: (id: string, x: number, y: number) => void;
  positions: Map<string, THREE.Vector3>;
  /** Two employees stand to talk in the break room (docs/OFFICE-CHAT.md). */
  onBreakPair?: (a: string, b: string) => void;
  /** Alive v2 (docs/ALIVE-V2.md): this window's id; how it says a walker it holds the lease for is there. */
  clientId?: string;
  onAliveArrived?: (intentId: string, revision: number, leaseId: string) => void;
  /** Employees on their way to a person, and where that person stands (docs/OFFICE-CHAT.md, "Coming to you"). */
  calls?: Record<string, { x: number; z: number; walk?: boolean }>;
  /** The newest gesture somebody made in the office, and where (docs/OFFICE-CHAT.md, "Living people"). */
  lastGesture?: Gesture | null;
  /** The office's hi-fi is playing: a little dance on a break now and then. */
  music?: boolean;
}) {
  // Tags that cover each other: the ones that matter less step back (labels.ts), looked at a few times a second.
  const { camera } = useThree();
  const labelClock = useRef(0);
  const labelsHidden = useRef(new Set<string>());
  useFrame((_s, dt) => {
    labelClock.current += dt;
    if (labelClock.current < 0.25) return;
    labelClock.current = 0;
    if (hideLabels) return;
    const boxes: LabelBox[] = [];
    const els = new Map<string, HTMLElement>();
    for (const [id, l] of labelRegistry) {
      const el = l.el();
      const at = l.at();
      if (!el || !at) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      els.set(id, el);
      boxes.push({ id, tier: l.tier(), dist: camera.position.distanceTo(at as THREE.Vector3), x: r.left, y: r.top, w: r.width, h: r.height });
    }
    const hidden = hiddenLabels(boxes, labelsHidden.current);
    for (const [id, el] of els) {
      const off = hidden.has(id);
      if (off !== labelsHidden.current.has(id) || el.dataset.labelHidden !== String(off)) {
        el.dataset.labelHidden = String(off);
        el.style.opacity = off ? '0' : '';
      }
    }
    labelsHidden.current = hidden;
  });

  // Re-evaluate idle time (for break-room visits) on a slow clock, not every frame.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(t);
  }, []);

  // Who is eligible to stand at the project board, and since when: a short spell of thinking between
  // two commands should not send anyone across the floor and straight back.
  const boardSince = useRef(new Map<string, number>()).current;
  const [boardTick, setBoardTick] = useState(0);
  useEffect(() => {
    const t = Date.now();
    let waiting = false;
    for (const v of people) {
      if (!v.atBoard) boardSince.delete(v.id);
      else if (!boardSince.has(v.id)) boardSince.set(v.id, t);
      if (v.atBoard && t - boardSince.get(v.id)! < BOARD_DWELL_MS) waiting = true;
    }
    for (const id of [...boardSince.keys()]) if (!people.some((v) => v.id === id)) boardSince.delete(id);
    if (!waiting) return;
    const timer = window.setTimeout(() => setBoardTick((n) => n + 1), BOARD_DWELL_MS + 50);
    return () => window.clearTimeout(timer);
  }, [people, boardSince, boardTick]);

  // Whipped while away from their chair: after one crack, or two, or three (`whip-back.ts`), they run back and stay.
  const told = useRef(new Map<string, Told>()).current;
  const counted = useRef(new Map<string, number>()).current;
  const awayRef = useRef(new Map<string, boolean>());
  const [backTick, setBackTick] = useState(0);
  useEffect(() => {
    let changed = false;
    for (const [id, at] of Object.entries(whips)) {
      if (!at || counted.get(id) === at) continue;
      counted.set(id, at);
      // Only somebody who is away: at their desk a crack is a crack. (A meeting is work: nobody is whipped out of one.)
      if (!awayRef.current.get(id)) continue;
      told.set(id, crackAt(told.get(id), id, at));
      changed = true;
    }
    if (changed) setBackTick((n) => n + 1);
  }, [whips, told, counted]);

  const dests = useMemo(() => {
    const desks = new Map(world.layout.desks.map((d) => [d.id, d]));
    const out = new Map<string, Dest>();
    let lobby = 0;
    const breakTaken = new Set<number>();
    let boardTaken = 0;
    const t = Date.now();
    // Who is on a break now (idle for a while, and nothing else to be at), and where in the break room each of them is
    // (`breakPlan`: a place for something each, two of them talking together, on to something else every half minute).
    const onBreak = people
      .filter((v) => {
        if (!v.live || !world.breakSpots.length || (v.moving && v.moving.phase !== 'failed')) return false;
        // In the middle of a conversation (they think about their answer): they stay where they are.
        if (v.chatting && awayNow.places.get(v.id) === 'break') return true;
        if (walks.some((w) => w.fromId === v.id) || v.meetingSeat != null || v.atBoard) return false;
        // Carried through a visit by the office (Alive v2): that, not a break.
        if (v.alive && v.alive.action !== 'return') return false;
        // What it decided itself (mind.ts): the break room, or its own desk.
        if (v.doing?.kind === 'break') return true;
        if (v.doing) return false;
        const h = hash(v.id);
        // Waiting for somebody's answer for a while: up and about rather than sitting and waiting (the mark over their head goes with them).
        if (v.waitingSince && now - v.waitingSince > 45_000 + (h % 30) * 1000) return true;
        if (!v.idleSince) return false;
        return now - v.idleSince > 70_000 + (h % 60) * 1000 && h % 5 < 3;
      })
      .map((v) => v.id)
      .sort();
    const plan = breakPlan(
      onBreak,
      world.breakSpots,
      now,
      people.filter((v) => v.chatting).map((v) => v.id),
      // What some went there to do, as they decided themselves (mind.ts, `go`): darts, coffee, the sofa…
      new Map(people.filter((v) => v.doing?.kind === 'break' && v.doing.act).map((v) => [v.id, v.doing!.act as BreakAct])),
    );
    for (const v of people) {
      const desk = v.deskId ? desks.get(v.deskId) : undefined;
      const home: Dest = desk
        ? { ...deskSeat(desk), sit: true, place: 'desk', key: `desk:${desk.id}` }
        : { x: world.spawn.x - 3 + (lobby % 6) * 1.1, z: world.spawn.z - 3 - Math.floor(lobby++ / 6), rot: 0, sit: false, place: 'lobby', key: `lobby:${lobby}` };
      let dest = home;
      // Being moved to another machine: up from the chair, packing at the desk beside it (`docs/MOVE.md`).
      if (desk && v.moving && v.moving.phase !== 'failed') {
        const seat = deskSeat(desk);
        const c = Math.cos(seat.rot);
        const sn = Math.sin(seat.rot);
        dest = { x: seat.x + PACK_SPOT.x * c + PACK_SPOT.z * sn, z: seat.z - PACK_SPOT.x * sn + PACK_SPOT.z * c, rot: seat.rot, sit: false, place: 'pack', key: `pack:${desk.id}` };
        out.set(v.id, dest);
        awayRef.current.set(v.id, false);
        continue;
      }
      const walk = walks.find((w) => w.fromId === v.id);
      const target = walk ? people.find((p) => p.id === walk.toId) : undefined;
      const targetDesk = target?.deskId ? desks.get(target.deskId) : undefined;
      const call = calls?.[v.id];
      if (call && v.live) {
        // On the way to a person to tell them something: hurrying over, stopping a step short, facing them.
        const from = positions.get(v.id) ?? { x: home.x, z: home.z };
        const d = Math.hypot(from.x - call.x, from.z - call.z) || 1;
        const x = call.x + ((from.x - call.x) / d) * 1.2;
        const z = call.z + ((from.z - call.z) / d) * 1.2;
        dest = { x, z, rot: Math.atan2(call.x - x, call.z - z), sit: false, place: 'callon', run: !call.walk, key: `callon:${call.x}:${call.z}` };
      } else if (v.alive && v.alive.action !== 'return' && v.live && desks.has(people.find((p) => p.id === v.alive!.targetId)?.deskId ?? '')) {
        // Alive v2 (docs/ALIVE-V2.md): the office is carrying a visit of theirs — beside the colleague's chair, facing
        // them; the same place while they walk there and while they speak (one key: no second walk).
        const seat = deskSeat(desks.get(people.find((p) => p.id === v.alive!.targetId)!.deskId!)!);
        const side = { x: seat.x + Math.cos(seat.rot) * 0.95 - Math.sin(seat.rot) * 0.12, z: seat.z - Math.sin(seat.rot) * 0.95 - Math.cos(seat.rot) * 0.12 };
        dest = { x: side.x, z: side.z, rot: Math.atan2(seat.x - side.x, seat.z - side.z), sit: false, act: 'chat', place: 'visit', key: `alive:${v.alive.id}` };
      } else if (v.doing?.kind === 'visit' && v.live && desks.has(people.find((p) => p.id === v.doing!.targetId)?.deskId ?? '')) {
        // Gone over to a colleague's desk, as it decided itself (mind.ts): standing beside their chair, facing them.
        const seat = deskSeat(desks.get(people.find((p) => p.id === v.doing!.targetId)!.deskId!)!);
        const side = { x: seat.x + Math.cos(seat.rot) * 0.95 - Math.sin(seat.rot) * 0.35, z: seat.z - Math.sin(seat.rot) * 0.95 - Math.cos(seat.rot) * 0.35 };
        dest = { x: side.x, z: side.z, rot: Math.atan2(seat.x - side.x, seat.z - side.z), sit: false, act: 'chat', place: 'visit', key: `mind:${v.doing.targetId}` };
      } else if (walk && targetDesk) {
        // Stand beside the colleague's chair, facing them.
        const seat = deskSeat(targetDesk);
        const side = { x: seat.x + Math.cos(seat.rot) * 0.95 - Math.sin(seat.rot) * 0.35, z: seat.z - Math.sin(seat.rot) * 0.95 - Math.cos(seat.rot) * 0.35 };
        dest = { x: side.x, z: side.z, rot: Math.atan2(seat.x - side.x, seat.z - side.z), sit: false, place: 'visit', key: `visit:${walk.id}` };
      } else if (v.meetingSeat != null && world.meeting) {
        const seat = world.meeting.seats[v.meetingSeat % world.meeting.seats.length]!;
        dest = { ...seat, place: 'meeting', key: `meeting:${v.meetingSeat}` };
      } else if (v.atBoard && boardTaken < world.boardSpots.length && t - (boardSince.get(v.id) ?? t) >= BOARD_DWELL_MS) {
        // Planning, and thinking or reading rather than typing: standing at the project board, facing it.
        // Spots are handed out centre first, so several planners stand side by side.
        const i = boardTaken++;
        dest = { ...world.boardSpots[i]!, place: 'board', key: `board:${i}` };
      } else if ((plan.get(v.id) ?? -1) >= 0) {
        // Genuinely idle for a while → the break room, doing something there (staggered so the floor never empties at once).
        const i = plan.get(v.id)!;
        const spot = world.breakSpots[i]!;
        breakTaken.add(i);
        const slot = world.breakSpots.slice(0, i).filter((x) => x.act === spot.act).length;
        dest = { x: spot.x, z: spot.z, rot: spot.rot, sit: spot.sit, act: spot.act, slot, place: 'break', key: `break:${i}` };
        // Now and then, instead, over to a colleague at their desk for a word (`alive.ts`).
        const mate = spot.act !== 'chat' && !v.chatting ? visitWhom(v.id, people.filter((p) => p.id !== v.id && p.live && p.deskId && desks.has(p.deskId) && !onBreak.includes(p.id) && p.meetingSeat == null).map((p) => p.id), now) : null;
        const mateDesk = mate ? desks.get(people.find((p) => p.id === mate)!.deskId!) : undefined;
        if (mate && mateDesk) {
          const seat = deskSeat(mateDesk);
          const side = { x: seat.x + Math.cos(seat.rot) * 0.95 - Math.sin(seat.rot) * 0.35, z: seat.z - Math.sin(seat.rot) * 0.95 - Math.cos(seat.rot) * 0.35 };
          dest = { x: side.x, z: side.z, rot: Math.atan2(seat.x - side.x, seat.z - side.z), sit: false, act: 'chat', place: 'visit', key: `bvisit:${mate}` };
        }
      }
      // Away from the chair for something that can wait — a break, the board, a word with a colleague.
      const away = !!desk && dest !== home && dest.place !== 'meeting' && dest.place !== 'callon';
      awayRef.current.set(v.id, away || (sentBack(told.get(v.id), t) && !!desk));
      if (away && sentBack(told.get(v.id), t)) dest = { ...home, run: true };
      out.set(v.id, dest);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [people, world, walks, now, boardTick, backTick, calls, positions]);

  // For the UI tests (see `window.__orchScene`): where each person is meant to be, and where they are right now.
  useEffect(() => {
    const probe = ((window as any).__orchScene ??= { detail: {} });
    probe.places = Object.fromEntries([...dests].map(([id, d]) => [id, d.place]));
    probe.where = (id: string) => {
      const p = positions.get(id);
      return p ? { x: p.x, z: p.z } : null;
    };
    probe.dest = (id: string) => dests.get(id) ?? null;
    probe.boardSpots = world.boardSpots.map((s) => ({ x: s.x, z: s.z }));
    awayNow.positions = positions;
    awayNow.places = new Map([...dests].map(([id, d]) => [id, d.place]));
  }, [dests, positions, world]);

  // Two standing to talk in the break room: the office is asked to let them really talk (it decides whether they may).
  const asked = useRef(new Map<string, number>());
  useEffect(() => {
    if (!onBreakPair) return;
    const pair = [...dests].filter(([, d]) => d.place === 'break' && d.act === 'chat').map(([id]) => id).sort();
    if (pair.length !== 2) return;
    const key = pair.join('|');
    const t = Date.now();
    if (t - (asked.current.get(key) ?? 0) < 5 * 60_000) return;
    asked.current.set(key, t);
    onBreakPair(pair[0]!, pair[1]!);
  }, [dests, onBreakPair]);

  // The Builders' bench: the free desks of their room, for helpers to sit at.
  const deskKey = people.map((p) => p.deskId ?? '').join('|');
  const bench = useMemo(() => {
    const taken = new Set(people.map((p) => p.deskId).filter(Boolean));
    return world.memberDesks.filter((d) => d.id.startsWith(`m:${BUILDERS_ROOM_ID}:`) && !taken.has(d.id)).map((d) => deskSeat(d));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deskKey, world]);
  return (
    <group>
      {people.map((v) => (
        <Person key={v.id} bench={v.roleKey === 'builder' ? bench : undefined} v={v} reportArrival={v.alive?.action === 'walk' && !!clientId && v.alive.holder === clientId ? onAliveArrived : undefined} whippedAt={whips[v.id] ?? 0} world={world} dest={dests.get(v.id)!} player={player} selected={selectedId === v.id} cutaway={cutaway} hideLabels={hideLabels} onSelect={onSelect} onContext={onContext} positions={positions} lastGesture={lastGesture ?? null} music={!!music} />
      ))}
      <Lineup />
    </group>
  );
}

/** The Builders' room's id among the rooms (apps/desktop views.ts `BUILDERS_ROOM`). */
const BUILDERS_ROOM_ID = 'builders-room';

/** A point of the floor in a person's own frame (it stands at `at`, turned `at.rot`). */
function toLocal(p: { x: number; z: number; rot: number }, at: { x: number; z: number; rot: number }): { x: number; z: number; rot: number } {
  const dx = p.x - at.x;
  const dz = p.z - at.z;
  const c = Math.cos(at.rot);
  const n = Math.sin(at.rot);
  return { x: dx * c - dz * n, z: dx * n + dz * c, rot: p.rot - at.rot };
}
