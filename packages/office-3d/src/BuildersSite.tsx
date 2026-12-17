/**
 * The Builders' room as a building site (docs/plans/BUILDERS.md; the owner, 2026-12-17: "it should look different
 * from every other room — construction things — and the Builder never sleeps, always working, drawing, designing").
 *
 * Scaffolding against the back wall, a stack of steel beams with hard hats on it, traffic cones, a striped barrier, a
 * work light on its tripod, a large blueprint of this very office on the side wall, and a drawing sheet on every desk.
 * The floor (concrete, a hazard band round the edge) is the room's floor material (`siteFloorMaterial`).
 */
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { Desk } from '@orchestrator/contracts';
import type { MemberRoom } from './member-rooms.ts';
import type { World } from './world.ts';
import { DESK_TOP } from './models/workplace.ts';
import { ON_SURFACE } from './surface.ts';

/** Where a point of the room is: `a` along the wall the door is in (from the room's first corner), `v` in from that wall. */
function frameOf(room: MemberRoom) {
  const along = room.side === 'n' ? room.w : room.d;
  const depth = room.side === 'n' ? room.d : room.w;
  const at = (a: number, v: number): [number, number] =>
    room.side === 'w' ? [room.x + room.w - v, room.z + a] : room.side === 'e' ? [room.x + v, room.z + a] : [room.x + a, room.z + room.d - v];
  /** Turned to face the door wall (from the back of the room). */
  const toDoor = room.side === 'w' ? Math.PI / 2 : room.side === 'e' ? -Math.PI / 2 : 0;
  /** Turned to face along the wall, away from the first corner (things hung on the first side wall). */
  const toAlong = room.side === 'n' ? Math.PI / 2 : 0;
  return { along, depth, at, toDoor, toAlong };
}

function useMaterials() {
  const m = useMemo(
    () => ({
      steel: new THREE.MeshStandardMaterial({ color: '#9aa3ad', roughness: 0.45, metalness: 0.75 }),
      plank: new THREE.MeshStandardMaterial({ color: '#b8834a', roughness: 0.85 }),
      beam: new THREE.MeshStandardMaterial({ color: '#9c3b2a', roughness: 0.6, metalness: 0.4 }),
      cone: new THREE.MeshStandardMaterial({ color: '#ff6a13', roughness: 0.55 }),
      white: new THREE.MeshStandardMaterial({ color: '#f4f4f0', roughness: 0.5 }),
      black: new THREE.MeshStandardMaterial({ color: '#1b1b1b', roughness: 0.7 }),
      hat: new THREE.MeshStandardMaterial({ color: '#f2b705', roughness: 0.35 }),
      lamp: new THREE.MeshStandardMaterial({ color: '#fff3c4', emissive: '#ffe28a', emissiveIntensity: 1.6, roughness: 0.3 }),
    }),
    [],
  );
  useEffect(() => () => Object.values(m).forEach((x) => x.dispose()), [m]);
  return m;
}

/** A striped texture (yellow and black at 45°) for the barrier's rail. */
function useStripes(): THREE.Texture {
  const tex = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 32;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#f2b705';
    ctx.fillRect(0, 0, 256, 32);
    ctx.fillStyle = '#1b1b1b';
    for (let s = -32; s < 288; s += 40) {
      ctx.beginPath();
      ctx.moveTo(s, 0);
      ctx.lineTo(s + 20, 0);
      ctx.lineTo(s - 12, 32);
      ctx.lineTo(s - 32, 32);
      ctx.closePath();
      ctx.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

/** The blueprint: this office's floor plan in white on blue — the rooms of the stored office, its desks, a title block. */
function useBlueprint(world: World, w: number, h: number): THREE.Texture {
  const rooms = world.base.rooms;
  const desks = world.base.layout.desks;
  const key = JSON.stringify([rooms.map((r) => [r.x, r.z, r.w, r.d]), desks.length]);
  const tex = useMemo(() => {
    const px = 1400;
    const c = document.createElement('canvas');
    c.width = px;
    c.height = Math.round((px * h) / w);
    const ctx = c.getContext('2d')!;
    const W = c.width;
    const H = c.height;
    ctx.fillStyle = '#1d4e9e';
    ctx.fillRect(0, 0, W, H);
    // The grid.
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    for (let x = 0; x < W; x += 20) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = 0; y < H; y += 20) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    // The plan, fitted into the left three quarters.
    const b = world.base.bounds;
    const pad = 40;
    const s = Math.min((W * 0.74 - pad * 2) / (b.maxX - b.minX), (H - pad * 2) / (b.maxZ - b.minZ));
    const X = (x: number) => pad + (x - b.minX) * s;
    const Z = (z: number) => pad + (z - b.minZ) * s;
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.lineWidth = 3;
    ctx.strokeRect(X(b.minX), Z(b.minZ), (b.maxX - b.minX) * s, (b.maxZ - b.minZ) * s);
    ctx.lineWidth = 2;
    ctx.font = `600 ${Math.round(s * 0.55)}px ui-monospace, Menlo, monospace`;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const r of rooms) {
      if (r.open && r.kind !== 'open') continue;
      ctx.strokeRect(X(r.x), Z(r.z), r.w * s, r.d * s);
      ctx.fillText(r.name.toUpperCase(), X(r.x + r.w / 2), Z(r.z + r.d / 2));
    }
    ctx.lineWidth = 1.5;
    for (const d of desks) {
      ctx.save();
      ctx.translate(X(d.x), Z(d.z));
      ctx.rotate(-d.rot);
      ctx.strokeRect(-0.85 * s, -0.42 * s, 1.7 * s, 0.85 * s);
      ctx.restore();
    }
    // Dimension lines along the top and the side.
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.beginPath();
    ctx.moveTo(X(b.minX), pad / 2);
    ctx.lineTo(X(b.maxX), pad / 2);
    ctx.stroke();
    ctx.fillText(`${Math.round(b.maxX - b.minX)} m`, X((b.minX + b.maxX) / 2), pad / 2 - 10);
    // The title block.
    const tx = W * 0.76;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 2;
    ctx.strokeRect(tx, pad, W - tx - pad, H - pad * 2);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${Math.round(H * 0.07)}px system-ui, sans-serif`;
    ctx.fillText('THE OFFICE', tx + 18, pad + H * 0.1);
    ctx.font = `600 ${Math.round(H * 0.04)}px ui-monospace, Menlo, monospace`;
    const lines = ['GROUND FLOOR · PLAN', `ROOMS ${rooms.length} · DESKS ${desks.length}`, 'SCALE 1:100', 'DRAWN BY: BUILDERS', 'REV. —  WORK IN PROGRESS'];
    lines.forEach((l, i) => ctx.fillText(l, tx + 18, pad + H * 0.2 + i * H * 0.075));
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, w, h]);
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

/** A drawing on a desk: a sheet of blueprint paper with a few lines on it. */
function useSheet(): THREE.Texture {
  const tex = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 180;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#2459b3';
    ctx.fillRect(0, 0, 256, 180);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 2;
    ctx.strokeRect(14, 14, 228, 152);
    ctx.strokeRect(30, 30, 110, 70);
    ctx.strokeRect(140, 30, 86, 120);
    ctx.beginPath();
    ctx.moveTo(30, 120);
    ctx.lineTo(120, 120);
    ctx.moveTo(60, 100);
    ctx.lineTo(60, 150);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(85, 65, 18, 0, Math.PI / 2);
    ctx.stroke();
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

function Cone({ x, z, m }: { x: number; z: number; m: ReturnType<typeof useMaterials> }) {
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 0.02, 0]} material={m.black} castShadow>
        <boxGeometry args={[0.34, 0.04, 0.34]} />
      </mesh>
      <mesh position={[0, 0.27, 0]} material={m.cone} castShadow>
        <cylinderGeometry args={[0.025, 0.14, 0.46, 16]} />
      </mesh>
      <mesh position={[0, 0.3, 0]} material={m.white}>
        <cylinderGeometry args={[0.072, 0.09, 0.08, 16]} />
      </mesh>
    </group>
  );
}

export function BuildersSite({ room, world }: { room: MemberRoom; world: World }) {
  const m = useMaterials();
  const stripes = useStripes();
  const sheet = useSheet();
  const f = frameOf(room);
  const blueW = Math.min(4.6, f.depth - 3.2);
  const blueH = 2.0;
  const blueprint = useBlueprint(world, blueW, blueH);
  const desks = useMemo(() => world.layout.desks.filter((d: Desk) => room.desks.includes(d.id)), [world.layout.desks, room.desks]);
  if (room.locked) return null;

  // Scaffolding against the back wall: two rows of standards, ledgers at three heights, a deck of planks, braces.
  const back = f.depth;
  const poles: Array<[number, number]> = [];
  for (let a = 0.6; a <= f.along - 0.5; a += 1.4) for (const v of [back - 0.15, back - 0.85]) poles.push([a, v]);
  const aEnd = poles.reduce((mx, p) => Math.max(mx, p[0]), 0);
  const scaffold = (
    <group>
      {poles.map(([a, v], i) => {
        const [x, z] = f.at(a, v);
        return (
          <mesh key={`p${i}`} position={[x, 1.3, z]} material={m.steel} castShadow>
            <cylinderGeometry args={[0.024, 0.024, 2.6, 8]} />
          </mesh>
        );
      })}
      {[0.9, 1.8, 2.55].flatMap((y) =>
        [back - 0.15, back - 0.85].map((v) => {
          const [x0, z0] = f.at(0.6, v);
          const [x1, z1] = f.at(aEnd, v);
          const len = Math.hypot(x1 - x0, z1 - z0);
          return (
            <mesh key={`l${y}${v}`} position={[(x0 + x1) / 2, y, (z0 + z1) / 2]} rotation={[0, f.toAlong + Math.PI / 2, Math.PI / 2]} material={m.steel}>
              <cylinderGeometry args={[0.02, 0.02, len, 8]} />
            </mesh>
          );
        }),
      )}
      {(() => {
        // The deck of planks at 1.8 m, and a few loose planks leaning against the standards.
        const [x, z] = f.at((0.6 + aEnd) / 2, back - 0.5);
        const len = aEnd - 0.6 + 0.3;
        return (
          <mesh position={[x, 1.84, z]} rotation={[0, f.toAlong, 0]} material={m.plank} castShadow receiveShadow>
            <boxGeometry args={[0.72, 0.05, len]} />
          </mesh>
        );
      })()}
      {Array.from({ length: Math.max(0, Math.floor((aEnd - 0.6) / 1.4)) }, (_x, i) => {
        // A brace across each bay, on the outer row.
        const a0 = 0.6 + i * 1.4;
        const [x0, z0] = f.at(a0, back - 0.15);
        const [x1, z1] = f.at(a0 + 1.4, back - 0.15);
        const len = Math.hypot(1.4, 0.9);
        return (
          <mesh key={`b${i}`} position={[(x0 + x1) / 2, 1.35, (z0 + z1) / 2]} rotation={[0, f.toAlong + Math.PI / 2, Math.PI / 2 + (i % 2 ? 1 : -1) * Math.atan2(0.9, 1.4)]} material={m.steel}>
            <cylinderGeometry args={[0.016, 0.016, len, 6]} />
          </mesh>
        );
      })}
    </group>
  );

  // Steel beams stacked beside the side wall at the back, hard hats on top.
  const beams = (() => {
    const [x, z] = f.at(f.along - 0.55, back - 2.6);
    return (
      <group position={[x, 0, z]} rotation={[0, f.toDoor, 0]}>
        {[0, 1, 2].map((k) =>
          [-0.14, 0.14].map((o) => (
            <group key={`${k}${o}`} position={[o + (k % 2) * 0.04, 0.09 + k * 0.17, 0]}>
              <mesh material={m.beam} castShadow>
                <boxGeometry args={[0.16, 0.02, 2.2]} />
              </mesh>
              <mesh position={[0, 0.07, 0]} material={m.beam}>
                <boxGeometry args={[0.02, 0.14, 2.2]} />
              </mesh>
              <mesh position={[0, 0.14, 0]} material={m.beam}>
                <boxGeometry args={[0.16, 0.02, 2.2]} />
              </mesh>
            </group>
          )),
        )}
        {[-0.5, 0.35].map((dz) => (
          <mesh key={dz} position={[0, 0.66, dz]} material={m.hat} castShadow>
            <sphereGeometry args={[0.13, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />
          </mesh>
        ))}
      </group>
    );
  })();

  // The barrier: two A-frame legs and a striped rail, across the corner by the scaffolding.
  const barrier = (() => {
    const [x, z] = f.at(1.4, back - 2.0);
    return (
      <group position={[x, 0, z]} rotation={[0, f.toAlong + Math.PI / 2, 0]}>
        {[-0.7, 0.7].map((o) => (
          <group key={o} position={[o, 0, 0]}>
            {[-1, 1].map((sgn) => (
              <mesh key={sgn} position={[0, 0.45, sgn * 0.12]} rotation={[sgn * 0.26, 0, 0]} material={m.black}>
                <boxGeometry args={[0.05, 0.92, 0.05]} />
              </mesh>
            ))}
          </group>
        ))}
        <mesh position={[0, 0.88, 0]} castShadow>
          <boxGeometry args={[1.8, 0.18, 0.04]} />
          <meshStandardMaterial map={stripes} roughness={0.6} />
        </mesh>
      </group>
    );
  })();

  // A work light on a tripod in the corner by the door, aimed into the room.
  const light = (() => {
    const [x, z] = f.at(f.along - 0.45, 0.6);
    return (
      <group position={[x, 0, z]} rotation={[0, f.toDoor + Math.PI, 0]}>
        {[0, 1, 2].map((k) => (
          <mesh key={k} position={[Math.sin((k * 2 * Math.PI) / 3) * 0.16, 0.7, Math.cos((k * 2 * Math.PI) / 3) * 0.16]} rotation={[Math.cos((k * 2 * Math.PI) / 3) * 0.22, 0, -Math.sin((k * 2 * Math.PI) / 3) * 0.22]} material={m.black}>
            <cylinderGeometry args={[0.012, 0.012, 1.45, 6]} />
          </mesh>
        ))}
        <mesh position={[0, 1.5, 0]} rotation={[0.35, 0, 0]} material={m.hat} castShadow>
          <boxGeometry args={[0.32, 0.24, 0.14]} />
        </mesh>
        <mesh position={[0, 1.48, 0.075]} rotation={[0.35, 0, 0]} material={m.lamp}>
          <planeGeometry args={[0.26, 0.18]} />
        </mesh>
      </group>
    );
  })();

  // Cones: by the door, along the side walls, round the beams.
  const cones: Array<[number, number]> = [
    [0.45, 1.3],
    [f.along - 0.45, 1.6],
    [0.45, back - 2.9],
    [f.along - 0.45, back - 4.2],
    [f.along - 1.2, back - 1.4],
  ];

  // The blueprint on the first side wall, in the open part of the room.
  const [bx, bz] = f.at(0.035, Math.max(blueW / 2 + 1.2, back - 2.4 - blueW / 2));

  return (
    <group>
      {scaffold}
      {beams}
      {barrier}
      {light}
      {cones.map(([a, v], i) => {
        const [x, z] = f.at(a, v);
        return <Cone key={i} x={x} z={z} m={m} />;
      })}
      <group position={[bx, 1.55, bz]} rotation={[0, f.toAlong, 0]}>
        <mesh position={[0, 0, -0.012]} material={m.black}>
          <boxGeometry args={[blueW + 0.1, blueH + 0.1, 0.02]} />
        </mesh>
        <mesh>
          <planeGeometry args={[blueW, blueH]} />
          <meshBasicMaterial map={blueprint} toneMapped={false} />
        </mesh>
      </group>
      {/* A drawing on every desk of the room, by the chair. */}
      {desks.map((d) => (
        <group key={d.id} position={[d.x, 0, d.z]} rotation={[0, d.rot, 0]}>
          {/* (On top of the desk mat a Builder's specialized desk has: 6 mm over the top.) */}
          <mesh position={[0.26, DESK_TOP + 0.0075, -0.19]} rotation={[-Math.PI / 2, 0, 0.14]}>
            <planeGeometry args={[0.44, 0.3]} />
            <meshStandardMaterial map={sheet} roughness={0.8} {...ON_SURFACE} />
          </mesh>
        </group>
      ))}
    </group>
  );
}
