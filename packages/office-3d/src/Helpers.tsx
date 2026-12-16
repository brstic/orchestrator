/**
 * An employee's helpers (its subagents) as small people beside it (docs/plans/BUILDERS.md, phase 1 and the owner's
 * "the Builder must have good animations too"): each walks in to its place when started, works there — thinks,
 * reads, nods now and then — and when it is done waves and walks off. Drawn in the employee's own frame.
 */
import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useEffect, useRef, useState } from 'react';
import type * as THREE from 'three';
import type { Appearance } from '@orchestrator/contracts';
import { Character, type PoseName } from './Character.tsx';
import { ENTER_S, HELPER_SCALE, LEAVE_S, helperLabel, helperLook, helperSpot, helperWork, type ShownHelper } from './helpers.ts';

export { shownHelpers, type ShownHelper } from './helpers.ts';

/** How much higher a seated helper sits than a grown-up would: its hips on the chair (m). */
const SEAT_LIFT = 0.47 * (1 - HELPER_SCALE);


/**
 * `seat`: where it works when it has a desk of its own (a Builder's bench: the free desks of the Builders' room), in the
 * same frame as `from` (where it walks in from — the employee's chair). Without one it stands at `helperSpot(index)` in
 * the employee's own frame.
 */
export function HelperFigure({ parent, helper, index, hideLabels, far, seat, from }: { parent: Appearance; helper: ShownHelper; index: number; hideLabels: boolean; far: () => boolean; seat?: { x: number; z: number; rot: number } | null; from?: { x: number; z: number } }) {
  const g = useRef<THREE.Group>(null);
  const born = useRef(performance.now());
  const spot = seat ?? helperSpot(index);
  const sits = !!seat;
  const start = from ?? { x: spot.x * 0.3, z: -1.2 };
  const [pose, setPose] = useState<PoseName>('stand');
  const [cue, setCue] = useState(0);
  // What it does while it works: the same rhythm in every window (helperWork), a nod now and then.
  useEffect(() => {
    if (helper.leftAt) {
      setPose(sits ? 'wave' : 'wave');
      setCue((c) => c + 1);
      return;
    }
    let k = 0;
    const tick = () => {
      const w = helperWork(helper.id, k++, sits);
      setPose(w);
      if (w === 'nod') setCue((c) => c + 1);
    };
    const first = setTimeout(tick, ENTER_S * 1000);
    const every = setInterval(tick, 4200);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, [helper.id, helper.leftAt]);
  useFrame(() => {
    const o = g.current;
    if (!o) return;
    const t = (performance.now() - born.current) / 1000;
    // In: from behind the chair to its place. Out: after the wave, back the way it came.
    const into = Math.min(1, t / ENTER_S);
    const out = helper.leftAt ? Math.max(0, Math.min(1, ((performance.now() - helper.leftAt) / 1000 - 1.2) / (LEAVE_S - 1.2))) : 0;
    const k = into * (1 - out);
    const walking = into < 1 || out > 0;
    // (Seated, a small body sits higher: its hips on the chair a grown-up's would be on.)
    o.position.set(start.x + (spot.x - start.x) * k, sits && !walking ? SEAT_LIFT : 0, start.z + (spot.z - start.z) * k);
    // Facing where it walks while it walks, its place's way when there.
    o.rotation.y = walking ? Math.atan2(spot.x - start.x, spot.z - start.z) + (out > 0 ? Math.PI : 0) : spot.rot;
  });
  return (
    <group ref={g} scale={HELPER_SCALE}>
      <Character appearance={helperLook(parent, helper.id)} pose={pose} cue={cue} level={1} phase={index * 0.7} frozen={far} />
      {!hideLabels && !helper.leftAt && (
        <Html position={[0, 2.0, 0]} center zIndexRange={[37, 0]} style={{ pointerEvents: 'none' }}>
          <div className="helper-tag" data-helper={helper.id}>
            {helperLabel(helper)}
          </div>
        </Html>
      )}
    </group>
  );
}

