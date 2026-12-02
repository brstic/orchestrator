import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { MemberRoom } from './member-rooms.ts';
import type { Box, World } from './world.ts';
import type { Quality } from './types.ts';

/** A colleague remembered in the office, as the scene draws it (docs/MEMORIAL.md). */
export interface MemorialView {
  /** The member remembered; null for somebody remembered by name alone (a grave, no room). */
  memberId: string | null;
  name: string;
  words: string;
  /** Their picture, as an address a window can load (a blob: URL); null while there is none. */
  photoUrl: string | null;
  /** Their colour: the frame's background when there is no picture (by itself, their room's colour). */
  color?: string;
}

const STAND_W = 0.72;
const STAND_D = 0.36;
const STAND_H = 0.72;

/**
 * Where a memorial stands: on the floor in front of the remembered member's room, against the wall beside its door —
 * near the name plate, on free floor: not in the doorway and not on anything the office has there (a plant, a sofa).
 * `rot` faces into the office.
 */
export function memorialSpot(room: MemberRoom, solids: Box[] = []): { x: number; z: number; rot: number } {
  const rot = room.plaque.rot;
  const fx = Math.sin(rot);
  const fz = Math.cos(rot);
  // Along the wall (the plate's own x axis).
  const ax = Math.cos(rot);
  const az = -Math.sin(rot);
  const out = STAND_D / 2 + 0.12;
  // Which side of the door the plate is on: that side first.
  const plateSide = Math.sign((room.plaque.x - room.door.x) * ax + (room.plaque.z - room.door.z) * az) || 1;
  const at = (along: number) => ({ x: room.door.x + ax * along + fx * out, z: room.door.z + az * along + fz * out, rot });
  // What it takes of the floor: the stand, and the candles and flowers in front of it.
  const free = (p: { x: number; z: number }) => {
    const corners = [-0.45, 0.45].flatMap((a) => [-0.25, 0.75].map((f) => [p.x + ax * a + fx * f, p.z + az * a + fz * f] as const));
    const box = { minX: Math.min(...corners.map((c) => c[0])), maxX: Math.max(...corners.map((c) => c[0])), minZ: Math.min(...corners.map((c) => c[1])), maxZ: Math.max(...corners.map((c) => c[1])) };
    return !solids.some((b) => b.minX < box.maxX && b.maxX > box.minX && b.minZ < box.maxZ && b.maxZ > box.minZ);
  };
  const first = room.door.width / 2 + STAND_W / 2 + 0.2;
  for (let k = 0; k < 8; k++) for (const side of [plateSide, -plateSide]) {
    const p = at(side * (first + k * 0.35));
    if (free(p)) return p;
  }
  return at(plateSide * first);
}

/** Every memorial whose member's room stands in this office. */
export function Memorials({ world, memorials, quality }: { world: World; memorials: MemorialView[]; quality: Quality }) {
  return (
    <>
      {memorials.map((m) => {
        const room = m.memberId ? world.memberRooms.find((r) => r.memberId === m.memberId) : undefined;
        return room ? <Shrine key={m.memberId} memorial={{ ...m, color: m.color ?? room.color }} spot={memorialSpot(room, world.solids)} quality={quality} /> : null;
      })}
    </>
  );
}

function font(px: number, weight = 600, serif = false): string {
  return serif ? `${weight} ${px}px Georgia, 'Times New Roman', serif` : `${weight} ${px}px Inter, system-ui, sans-serif`;
}

/** The picture in the frame: the photo when there is one, otherwise their colour with their initial and name. */
function usePortrait(m: MemorialView): THREE.Texture {
  const fallback = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 384;
    c.height = 480;
    const ctx = c.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, c.height);
    g.addColorStop(0, m.color ?? '#5a6b8a');
    g.addColorStop(1, '#14161c');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = font(190, 700, true);
    ctx.fillText((m.name.trim()[0] ?? '?').toUpperCase(), c.width / 2, c.height * 0.44);
    ctx.font = font(40, 600, true);
    ctx.fillText(m.name, c.width / 2, c.height * 0.82, c.width * 0.9);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, [m.color, m.name]);
  const [photo, setPhoto] = useState<THREE.Texture | null>(null);
  useEffect(() => {
    if (!m.photoUrl) return setPhoto(null);
    let gone = false;
    let made: THREE.Texture | null = null;
    new THREE.TextureLoader().load(m.photoUrl, (t) => {
      if (gone) return t.dispose();
      t.colorSpace = THREE.SRGBColorSpace;
      // Fill the frame (3:4) without stretching: the middle of the picture.
      const img = t.image as { width: number; height: number };
      const aspect = img.width / img.height;
      const want = 3 / 4;
      if (aspect > want) {
        t.repeat.set(want / aspect, 1);
        t.offset.set((1 - want / aspect) / 2, 0);
      } else {
        t.repeat.set(1, aspect / want);
        t.offset.set(0, (1 - aspect / want) / 2);
      }
      made = t;
      setPhoto(t);
    });
    return () => {
      gone = true;
      made?.dispose();
    };
  }, [m.photoUrl]);
  useEffect(() => () => fallback.dispose(), [fallback]);
  return photo ?? fallback;
}

/** The brass plate on the stand: their name and the words. */
function usePlate(m: MemorialView): THREE.CanvasTexture {
  const tex = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 768;
    c.height = 192;
    const ctx = c.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, c.width, c.height);
    g.addColorStop(0, '#c9a548');
    g.addColorStop(0.5, '#f0d68a');
    g.addColorStop(1, '#a8822f');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = 'rgba(70,48,10,0.6)';
    ctx.lineWidth = 6;
    ctx.strokeRect(10, 10, c.width - 20, c.height - 20);
    ctx.fillStyle = '#3a2a08';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let size = 64;
    ctx.font = font(size, 700, true);
    while (size > 30 && ctx.measureText(m.name).width > c.width * 0.86) ctx.font = font((size *= 0.92), 700, true);
    ctx.fillText(m.name, c.width / 2, c.height * 0.38, c.width * 0.9);
    size = 34;
    ctx.font = font(size, 400, true);
    while (size > 18 && ctx.measureText(m.words).width > c.width * 0.9) ctx.font = font((size *= 0.92), 400, true);
    ctx.fillText(m.words, c.width / 2, c.height * 0.74, c.width * 0.92);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, [m.name, m.words]);
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

/** Candles: where each stands (x along the stand, z out from it, on the table or the floor) and how tall it is. */
const CANDLES: Array<{ x: number; z: number; y: number; h: number }> = [
  { x: -0.27, z: 0.06, y: STAND_H, h: 0.11 },
  { x: 0.27, z: 0.06, y: STAND_H, h: 0.08 },
  { x: -0.34, z: 0.36, y: 0, h: 0.14 },
  { x: -0.12, z: 0.44, y: 0, h: 0.09 },
  { x: 0.1, z: 0.42, y: 0, h: 0.12 },
  { x: 0.3, z: 0.34, y: 0, h: 0.1 },
  { x: 0.42, z: 0.48, y: 0, h: 0.07 },
];

const FLOWERS: Array<{ x: number; z: number; color: string }> = [
  { x: -0.2, z: 0.6, color: '#c0182b' },
  { x: -0.14, z: 0.63, color: '#f4f1ea' },
  { x: 0.22, z: 0.58, color: '#c0182b' },
  { x: 0.27, z: 0.62, color: '#f2c94c' },
];

function Shrine({ memorial, spot, quality }: { memorial: MemorialView; spot: { x: number; z: number; rot: number }; quality: Quality }) {
  const portrait = usePortrait(memorial);
  const plate = usePlate(memorial);
  const flames = useRef<Array<THREE.Mesh | null>>([]);
  const light = useRef<THREE.PointLight>(null);
  const lit = quality !== 'low';
  // The flames move a little, each its own way; the light they give with them. Calm: no more than a candle does.
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    flames.current.forEach((f, i) => {
      if (!f) return;
      const k = 1 + 0.12 * Math.sin(t * (7.1 + i * 1.3) + i * 2.1) + 0.06 * Math.sin(t * (13.7 + i) + i);
      f.scale.set(1, k, 1);
      f.rotation.z = 0.08 * Math.sin(t * (3.3 + i * 0.7) + i);
    });
    if (light.current) light.current.intensity = 0.9 + 0.12 * Math.sin(t * 8.3) + 0.06 * Math.sin(t * 17.1);
  });
  return (
    <group position={[spot.x, 0, spot.z]} rotation={[0, spot.rot, 0]} userData={{ memorial: memorial.memberId }}>
      {/* The stand, under a black cloth. */}
      <mesh position={[0, STAND_H / 2, 0]} castShadow={lit} receiveShadow={lit}>
        <boxGeometry args={[STAND_W, STAND_H, STAND_D]} />
        <meshStandardMaterial color="#3b2a1e" roughness={0.7} />
      </mesh>
      <mesh position={[0, STAND_H + 0.006, 0]}>
        <boxGeometry args={[STAND_W + 0.04, 0.012, STAND_D + 0.04]} />
        <meshStandardMaterial color="#111114" roughness={0.95} />
      </mesh>
      <mesh position={[0, STAND_H - 0.12, STAND_D / 2 + 0.021]}>
        <boxGeometry args={[STAND_W + 0.04, 0.24, 0.004]} />
        <meshStandardMaterial color="#111114" roughness={0.95} />
      </mesh>
      {/* The brass plate on the cloth's front. */}
      <mesh position={[0, STAND_H - 0.13, STAND_D / 2 + 0.025]}>
        <planeGeometry args={[0.5, 0.125]} />
        <meshStandardMaterial map={plate} metalness={0.55} roughness={0.35} />
      </mesh>
      {/* The picture, standing on the stand and leaning back a little, in a black frame with a black ribbon over its corner. */}
      <group position={[0, STAND_H + 0.01, -0.05]} rotation={[-0.14, 0, 0]}>
        <mesh position={[0, 0.215, 0]} castShadow={lit}>
          <boxGeometry args={[0.34, 0.43, 0.025]} />
          <meshStandardMaterial color="#0c0c0e" roughness={0.4} metalness={0.2} />
        </mesh>
        <mesh position={[0, 0.215, 0.0135]}>
          <planeGeometry args={[0.27, 0.36]} />
          <meshStandardMaterial map={portrait} roughness={0.6} />
        </mesh>
        <mesh position={[0.12, 0.38, 0.016]} rotation={[0, 0, -Math.PI / 4]}>
          <planeGeometry args={[0.2, 0.03]} />
          <meshStandardMaterial color="#050505" roughness={0.8} />
        </mesh>
      </group>
      {/* A vase of flowers on the stand, and flowers laid on the floor. */}
      <group position={[0.24, STAND_H, -0.08]}>
        <mesh position={[0, 0.07, 0]}>
          <cylinderGeometry args={[0.035, 0.045, 0.14, 16]} />
          <meshStandardMaterial color="#e8e6e1" roughness={0.25} metalness={0.1} />
        </mesh>
        {[-0.03, 0, 0.03, 0.015].map((dx, i) => (
          <group key={i} position={[dx, 0.14, (i % 2) * 0.02 - 0.01]} rotation={[0, 0, dx * 3]}>
            <mesh position={[0, 0.07, 0]}>
              <cylinderGeometry args={[0.003, 0.003, 0.14, 4]} />
              <meshStandardMaterial color="#2f6b2a" />
            </mesh>
            <mesh position={[0, 0.15, 0]}>
              <sphereGeometry args={[0.026, 12, 10]} />
              <meshStandardMaterial color={i % 2 ? '#f4f1ea' : '#c0182b'} roughness={0.7} />
            </mesh>
          </group>
        ))}
      </group>
      {FLOWERS.map((f, i) => (
        <group key={i} position={[f.x, 0.012, f.z]} rotation={[0, i * 0.9, 0]}>
          <mesh rotation={[0, 0, Math.PI / 2]} position={[0.05, 0, 0]}>
            <cylinderGeometry args={[0.003, 0.003, 0.12, 4]} />
            <meshStandardMaterial color="#2f6b2a" />
          </mesh>
          <mesh>
            <sphereGeometry args={[0.024, 12, 10]} />
            <meshStandardMaterial color={f.color} roughness={0.7} />
          </mesh>
        </group>
      ))}
      {/* Candles, on the stand and on the floor in front of it. */}
      {CANDLES.map((c, i) => (
        <group key={i} position={[c.x, c.y, c.y > 0 ? c.z : STAND_D / 2 + c.z - 0.18]}>
          <mesh position={[0, c.h / 2, 0]}>
            <cylinderGeometry args={[0.022, 0.024, c.h, 14]} />
            <meshStandardMaterial color="#f3ecdc" roughness={0.6} emissive="#ffcf80" emissiveIntensity={0.08} />
          </mesh>
          {/* A small red glass for the ones on the floor. */}
          {c.y === 0 && (
            <mesh position={[0, 0.035, 0]}>
              <cylinderGeometry args={[0.034, 0.03, 0.07, 14, 1, true]} />
              <meshStandardMaterial color="#b3141f" transparent opacity={0.55} roughness={0.15} side={THREE.DoubleSide} />
            </mesh>
          )}
          <mesh
            ref={(el) => {
              flames.current[i] = el;
            }}
            position={[0, c.h + 0.022, 0]}
          >
            <coneGeometry args={[0.011, 0.045, 10]} />
            <meshBasicMaterial color="#ffc861" toneMapped={false} />
          </mesh>
        </group>
      ))}
      {lit && <pointLight ref={light} position={[0, STAND_H + 0.25, 0.3]} color="#ffb35c" intensity={0.9} distance={2.6} decay={2} />}
    </group>
  );
}
