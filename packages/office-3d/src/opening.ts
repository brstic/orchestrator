/**
 * How the office is seen when it opens: the third-person camera at rest behind the person at reception — its yaw and
 * pitch, how far it stands (m), the height it looks at (m) and how high the picture is (degrees). The drawing shown
 * while the page starts is made from the same numbers (docs/START.md), so the office appears exactly where it was drawn.
 */
export const OPENING = { yaw: 0.95, pitch: 0.5, dist: 11, eye: 1.35, fov: 50 };

/** Where that camera stands, for a person at `at`. */
export function openingCamera(at: { x: number; z: number }): [x: number, y: number, z: number] {
  const flat = Math.cos(OPENING.pitch) * OPENING.dist;
  return [at.x + Math.sin(OPENING.yaw) * flat, OPENING.eye + Math.sin(OPENING.pitch) * OPENING.dist, at.z + Math.cos(OPENING.yaw) * flat];
}
