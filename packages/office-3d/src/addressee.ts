/**
 * Who a person is looking at (docs/OFFICE-CHAT.md, "Whom you speak to"): of the employees near them, the one most
 * straight ahead of their body, within a cone — so that what they say is answered by that one, not by everyone around.
 * Forward is (sin rot, cos rot), as the body walks.
 */
/** Half the cone: someone more than this far off to the side is not who you are looking at. */
export const LOOK_CONE = (40 * Math.PI) / 180;

export function lookedAt(me: { x: number; z: number; rot: number }, others: Array<{ id: string; x: number; z: number }>, cone = LOOK_CONE): string | null {
  let best: { id: string; off: number; d: number } | null = null;
  for (const o of others) {
    const dx = o.x - me.x;
    const dz = o.z - me.z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-3) continue;
    let off = Math.atan2(dx, dz) - me.rot;
    off = Math.abs(Math.atan2(Math.sin(off), Math.cos(off)));
    if (off > cone) continue;
    // The one most in line; of two nearly in line, the nearer.
    if (!best || off + d * 0.02 < best.off + best.d * 0.02) best = { id: o.id, off, d };
  }
  return best?.id ?? null;
}
