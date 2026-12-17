/**
 * The Builder's crew on the bench of the Builders' room, and the ones it has sent out (docs/plans/BUILDERS.md; `crew.ts`).
 * The bench always has its workers — small, in yellow hard hats, chatting, looking at the board; each subagent the
 * Builder starts is one of them getting up, carrying a box of parts out of the room to where the job is, setting it on
 * a trestle and working at it, and — when the subagent is done — packing up, walking back and sitting down again. Only
 * the ones out are the Builder's real subagents, each labelled with what it was sent to do.
 */
import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { Appearance } from '@orchestrator/contracts';
import { Character, type PoseName } from './Character.tsx';
import { HELPER_SCALE, helperLabel, helperLook } from './helpers.ts';
import { BENCH_SEATS, siteLayout } from './builders-site.ts';
import { alongPath, benchWork, craftOf, crewAt, crewDestination, crewSpots, pathLength, type CraftKind, type CrewPhase } from './crew.ts';
import { HAMMER_HIT, drilling, hammerAt } from './character/motion.ts';
import type { MemberRoom } from './member-rooms.ts';
import type { World } from './world.ts';

interface Job {
  id: string;
  type: string | null;
  description: string | null;
}

interface Round extends Job {
  seat: number;
  path: Array<[number, number]>;
  length: number;
  /** When it was sent (performance.now, ms), and how many seconds after that its job was done. */
  sent: number;
  done: number | null;
}

const CARDBOARD = '#b98a55';

/** The box of parts a worker carries: cardboard, a strip of tape across the top. */
function PartsBox() {
  return (
    <group>
      <mesh castShadow>
        <boxGeometry args={[0.42, 0.3, 0.34]} />
        <meshStandardMaterial color={CARDBOARD} roughness={0.9} />
      </mesh>
      <mesh position={[0, 0.151, 0]}>
        <boxGeometry args={[0.08, 0.004, 0.345]} />
        <meshStandardMaterial color="#d9c49a" roughness={0.5} />
      </mesh>
    </group>
  );
}

const WOOD = '#c98b3e';
const PLY = '#d8b47e';

/**
 * Where a worker works: a little trestle, and on it what the job is — boards being nailed (hammer), a panel with its
 * holes (drill), or an open box of parts being checked (clipboard). Its own size: a grown-up's workbench is too high.
 */
function Trestle({ craft }: { craft: CraftKind }) {
  return (
    <group>
      {[-0.32, 0.32].map((x) =>
        [-1, 1].map((s) => (
          // (Splayed outward: the tops under the beam, the feet apart.)
          <mesh key={`${x}${s}`} position={[x, 0.33, s * 0.14]} rotation={[-s * 0.28, 0, 0]}>
            <boxGeometry args={[0.04, 0.68, 0.04]} />
            <meshStandardMaterial color={WOOD} roughness={0.8} />
          </mesh>
        )),
      )}
      <mesh position={[0, 0.66, 0]} castShadow>
        <boxGeometry args={[0.8, 0.05, 0.12]} />
        <meshStandardMaterial color={WOOD} roughness={0.8} />
      </mesh>
      {craft === 'inspect' ? (
        <group position={[0, 0.84, 0]}>
          <PartsBox />
        </group>
      ) : craft === 'hammer' ? (
        <group position={[0, 0.7, 0]}>
          {/* Two boards crossed, being nailed together; nails standing in a row. */}
          <mesh position={[0, 0.02, 0]} castShadow>
            <boxGeometry args={[0.9, 0.04, 0.22]} />
            <meshStandardMaterial color={PLY} roughness={0.75} />
          </mesh>
          <mesh position={[0.05, 0.06, 0]} rotation={[0, 0.5, 0]} castShadow>
            <boxGeometry args={[0.5, 0.04, 0.12]} />
            <meshStandardMaterial color={WOOD} roughness={0.75} />
          </mesh>
          {[-0.08, 0.0, 0.08].map((x) => (
            <mesh key={x} position={[x, 0.09, -0.02]}>
              <cylinderGeometry args={[0.006, 0.006, 0.03, 6]} />
              <meshStandardMaterial color="#9aa1a8" metalness={0.8} roughness={0.3} />
            </mesh>
          ))}
        </group>
      ) : (
        <group position={[0, 0.7, 0]}>
          {/* A panel to be fixed in, its holes drilled along it. */}
          <mesh position={[0, 0.02, 0]} castShadow>
            <boxGeometry args={[0.8, 0.035, 0.3]} />
            <meshStandardMaterial color="#8d97a3" metalness={0.6} roughness={0.35} />
          </mesh>
          {[-0.3, -0.15, 0, 0.15, 0.3].map((x) => (
            <mesh key={x} position={[x, 0.039, 0.09]}>
              <cylinderGeometry args={[0.012, 0.012, 0.004, 10]} />
              <meshStandardMaterial color="#20242a" />
            </mesh>
          ))}
        </group>
      )}
    </group>
  );
}

/** Sparks and a puff of dust at the work: at each blow of the hammer, all the while the drill bites. */
function Sparks({ craft, phase, far }: { craft: CraftKind; phase: number; far: () => boolean }) {
  const g = useRef<THREE.Group>(null);
  const seeds = useMemo(() => Array.from({ length: 7 }, (_x, i) => ({ a: (i / 7) * Math.PI * 2 + i * 0.7, up: 0.5 + ((i * 37) % 10) / 20, sp: 0.6 + ((i * 53) % 10) / 15 })), []);
  useFrame(({ clock }) => {
    const o = g.current;
    if (!o) return;
    if (far()) {
      o.visible = false;
      return;
    }
    const t = clock.elapsedTime;
    // Seconds since the last burst began, and whether there is one now.
    let since = -1;
    if (craft === 'hammer') {
      const c = hammerAt(t, phase);
      since = c >= HAMMER_HIT ? (c - HAMMER_HIT) * 0.8 : -1;
    } else if (craft === 'drill' && drilling(t, phase)) since = (t * 3.3) % 0.3;
    o.visible = since >= 0 && since < 0.28;
    if (!o.visible) return;
    o.children.forEach((m, i) => {
      const s = seeds[i]!;
      const r = since * s.sp;
      m.position.set(Math.cos(s.a) * r, since * s.up * 1.6 - since * since * 6, Math.sin(s.a) * r);
      const k = 1 - since / 0.28;
      m.scale.setScalar(Math.max(0.01, k));
    });
  });
  const hot = craft === 'drill';
  return (
    <group ref={g} position={[0, 0.78, 0]} visible={false}>
      {seeds.map((_s, i) => (
        <mesh key={i}>
          <sphereGeometry args={[hot ? 0.014 : 0.02, 6, 4]} />
          <meshBasicMaterial color={hot ? '#ffd34d' : i % 2 ? '#e8dcc4' : '#ffcf6b'} toneMapped={false} transparent opacity={hot ? 1 : 0.8} />
        </mesh>
      ))}
    </group>
  );
}

function Worker({ round, look, hideLabels, far }: { round: Round; look: Appearance; hideLabels: boolean; far: () => boolean }) {
  const g = useRef<THREE.Group>(null);
  const [phase, setPhase] = useState<CrewPhase>('rising');
  const craft = useMemo(() => craftOf(round), [round.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(
    () => () => {
      const crew = (window as unknown as { __orchScene?: { crew?: Record<string, unknown> } }).__orchScene?.crew;
      if (crew) delete crew[round.id];
    },
    [round.id],
  );
  useFrame(() => {
    const o = g.current;
    if (!o) return;
    const t = (performance.now() - round.sent) / 1000;
    const at = crewAt(round.length, t, round.done);
    if (at.phase !== phase) setPhase(at.phase);
    const p = alongPath(round.path, at.s);
    o.position.set(p.x, 0, p.z);
    // Walking: the way it goes (back: the other way). At work: facing the trestle, the last stretch's way.
    const end = alongPath(round.path, round.length);
    o.rotation.y = at.phase === 'back' ? p.heading + Math.PI : at.phase === 'rising' || at.phase === 'sitting' ? round.path.length > 1 ? Math.atan2(round.path[1]![0] - round.path[0]![0], round.path[1]![1] - round.path[0]![1]) : 0 : at.phase === 'out' ? p.heading : end.heading;
    // (For checks and captures: where each worker out is, and what it is doing — `window.__orchScene.crew`.)
    const probe = ((window as unknown as { __orchScene?: Record<string, any> }).__orchScene ??= { detail: {} });
    (probe.crew ??= {})[round.id] = { x: p.x, z: p.z, rot: o.rotation.y, phase: at.phase, craft };
  });
  const walking = phase === 'out' || phase === 'back';
  const atWork = phase === 'working' || phase === 'packing-up';
  const pose: PoseName = walking ? 'walk' : 'stand';
  return (
    <group ref={g}>
      <group scale={HELPER_SCALE}>
        <Character appearance={look} pose={pose} hardHat="yellow" vest carrying={walking} packing={phase === 'packing-up'} craft={phase === 'working' ? craft : null} level={1} phase={round.seat * 0.9} frozen={far} />
        {walking && (
          <group position={[0, 0.86, 0.36]}>
            <PartsBox />
          </group>
        )}
      </group>
      {/* The trestle stands where it works, in front of it (its own size: a grown-up's workbench is too high for it). */}
      {atWork && (
        <group position={[0, 0, 0.42]} scale={0.62}>
          <Trestle craft={craft} />
          {phase === 'working' && <Sparks craft={craft} phase={round.seat * 0.9} far={far} />}
        </group>
      )}
      {!hideLabels && phase !== 'sitting' && phase !== 'gone' && (
        <Html position={[0, 1.25, 0]} center zIndexRange={[37, 0]} style={{ pointerEvents: 'none' }}>
          <div className="helper-tag" data-helper={round.id}>
            {helperLabel(round)}
          </div>
        </Html>
      )}
    </group>
  );
}

/** A worker waiting on the bench: sits, chats with the next one, looks at the board — a change every few seconds. */
function BenchWorker({ seat, at, look, far }: { seat: number; at: { x: number; z: number; rot: number }; look: Appearance; far: () => boolean }) {
  const [pose, setPose] = useState<PoseName>(benchWork(seat, 0));
  useEffect(() => {
    let k = 1;
    const every = setInterval(() => setPose(benchWork(seat, k++)), 4600 + seat * 370);
    return () => clearInterval(every);
  }, [seat]);
  return (
    <group position={[at.x, 0, at.z]} rotation={[0, at.rot, 0]} scale={HELPER_SCALE}>
      <Character appearance={look} pose={pose} hardHat="yellow" vest level={1} phase={seat * 0.9} frozen={far} />
    </group>
  );
}

export function BuilderCrew({ room, world, helpers, parent, hideLabels, far }: { room: MemberRoom; world: World; helpers: Job[]; parent: Appearance; hideLabels: boolean; far: () => boolean }) {
  const { seats } = useMemo(() => siteLayout(room), [room.x, room.z, room.w, room.d, room.side]); // eslint-disable-line react-hooks/exhaustive-deps
  const spots = useMemo(() => crewSpots(world), [world]);
  const looks = useMemo(() => Array.from({ length: BENCH_SEATS + 6 }, (_x, i) => helperLook(parent, `crew-${i}`)), [parent]);
  const [rounds, setRounds] = useState<Round[]>([]);
  /** A seat, or for more jobs than seats a place to stand at the end of the bench. */
  const seatOf = (i: number) => seats[i] ?? { ...seats[seats.length - 1]!, z: seats[seats.length - 1]!.z, x: seats[seats.length - 1]!.x };
  const key = helpers.map((h) => h.id).join('|');
  useEffect(() => {
    setRounds((prev) => {
      const now = performance.now();
      const ids = new Set(helpers.map((h) => h.id));
      const next = prev.map((r) => (r.done == null && !ids.has(r.id) ? { ...r, done: (now - r.sent) / 1000 } : r));
      const taken = new Set(next.map((r) => r.seat));
      for (const h of helpers) {
        if (next.some((r) => r.id === h.id)) continue;
        let seat = 0;
        while (taken.has(seat)) seat++;
        taken.add(seat);
        const s = seatOf(seat);
        const front: [number, number] = [s.x + Math.sin(s.rot) * 0.6, s.z + Math.cos(s.rot) * 0.6];
        const to = crewDestination(world, spots, h);
        const way = to ? world.nav.path(front[0], front[1], to[0], to[1]) : [];
        // (No way out — the door is shut in this window: it works in front of the bench.)
        const path: Array<[number, number]> = [[s.x, s.z], front, ...way];
        next.push({ ...h, seat, path, length: pathLength(path), sent: now, done: null });
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, spots]);
  // The ones back on the bench are seated workers again.
  useEffect(() => {
    if (!rounds.some((r) => r.done != null)) return;
    const t = setInterval(() => {
      const now = performance.now();
      setRounds((prev) => {
        const left = prev.filter((r) => r.done == null || crewAt(r.length, (now - r.sent) / 1000, r.done).phase !== 'gone');
        return left.length === prev.length ? prev : left;
      });
    }, 500);
    return () => clearInterval(t);
  }, [rounds]);
  const out = new Set(rounds.map((r) => r.seat));
  return (
    <group>
      {seats.map((s, i) => (out.has(i) ? null : <BenchWorker key={`bench-${i}`} seat={i} at={s} look={looks[i]!} far={far} />))}
      {rounds.map((r) => (
        <Worker key={r.id} round={r} look={looks[r.seat % looks.length]!} hideLabels={hideLabels} far={far} />
      ))}
    </group>
  );
}
