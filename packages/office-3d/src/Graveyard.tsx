import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { World } from './world.ts';
import type { Quality } from './types.ts';
import type { MemorialView } from './Memorial.tsx';
import { GRAVE_LENGTH, graveyardSite } from './graveyard.ts';
import { sceneProbe } from './Environment.tsx';

const STONE_W = 0.62;
const STONE_H = 0.92;

/**
 * The office's little graveyard outside (docs/MEMORIAL.md): a grave for everybody remembered — a black granite
 * headstone with their picture and their name in gold, a kerb round the grave, a lantern and flowers — on a patch of
 * grass with a low fence and two cypresses, on the floor round the building.
 */
export function Graveyard({ world, memorials, quality }: { world: World; memorials: MemorialView[]; quality: Quality }) {
  const site = useMemo(() => graveyardSite(world, memorials.length), [world, memorials.length]);
  const flames = useRef<Array<THREE.Mesh | null>>([]);
  const light = useRef<THREE.PointLight>(null);
  const lit = quality !== 'low';
  // For tests and captures: where it is, and how many graves.
  useEffect(() => {
    sceneProbe().graveyard = { x: site.x, z: site.z, rot: site.rot, graves: memorials.length };
  }, [site, memorials.length]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    flames.current.forEach((f, i) => {
      if (!f) return;
      f.scale.set(1, 1 + 0.14 * Math.sin(t * (6.3 + i * 1.7) + i * 2.3) + 0.06 * Math.sin(t * (14.1 + i) + i), 1);
    });
    if (light.current) light.current.intensity = 1.4 + 0.15 * Math.sin(t * 7.7) + 0.07 * Math.sin(t * 15.3);
  });
  const hw = site.width / 2;
  const hd = site.depth / 2;
  const posts = useMemo(() => {
    const out: Array<[number, number]> = [];
    const step = 0.5;
    for (let x = -hw; x <= hw + 1e-6; x += site.width / Math.max(1, Math.round(site.width / step))) {
      out.push([x, -hd]);
      // The gate: an opening in the middle of the side towards the office.
      if (Math.abs(x) > 0.55) out.push([x, hd]);
    }
    for (let z = -hd + step; z < hd - 1e-6; z += site.depth / Math.max(1, Math.round(site.depth / step))) out.push([-hw, z], [hw, z]);
    return out;
  }, [hw, hd, site.width, site.depth]);
  return (
    <group position={[site.x, 0, site.z]} rotation={[0, site.rot, 0]} userData={{ graveyard: memorials.length }}>
      {/* Grass, with a gravel path from the gate. */}
      <mesh position={[0, -0.02, 0]} receiveShadow={lit}>
        <boxGeometry args={[site.width, 0.06, site.depth]} />
        <meshStandardMaterial color="#3d5e32" roughness={0.95} />
      </mesh>
      <mesh position={[0, 0.0125, hd - 0.35]} receiveShadow={lit}>
        <boxGeometry args={[1.0, 0.005, 0.7]} />
        <meshStandardMaterial color="#9a958a" roughness={1} />
      </mesh>
      {/* A low iron fence. */}
      {posts.map(([x, z], i) => (
        <mesh key={i} position={[x, 0.3, z]}>
          <boxGeometry args={[0.03, 0.6, 0.03]} />
          <meshStandardMaterial color="#1b1c20" roughness={0.5} metalness={0.6} />
        </mesh>
      ))}
      {[
        [0, -hd, site.width, 0],
        [-(hw + 0.55) / 2, hd, hw - 0.55, 0],
        [(hw + 0.55) / 2, hd, hw - 0.55, 0],
        [-hw, 0, 0, site.depth],
        [hw, 0, 0, site.depth],
      ].map(([x, z, lx, lz], i) =>
        [0.55, 0.2].map((y) => (
          <mesh key={`${i}-${y}`} position={[x!, y, z!]}>
            <boxGeometry args={[lx || 0.025, 0.025, lz || 0.025]} />
            <meshStandardMaterial color="#1b1c20" roughness={0.5} metalness={0.6} />
          </mesh>
        )),
      )}
      {/* Two cypresses at the back corners. */}
      {[-1, 1].map((s) => (
        <group key={s} position={[s * (hw - 0.35), 0, -hd + 0.35]}>
          <mesh position={[0, 0.15, 0]}>
            <cylinderGeometry args={[0.05, 0.06, 0.3, 8]} />
            <meshStandardMaterial color="#4a3526" />
          </mesh>
          <mesh position={[0, 1.25, 0]} castShadow={lit} scale={[1, 1, 1]}>
            <coneGeometry args={[0.32, 2.1, 12]} />
            <meshStandardMaterial color="#21402a" roughness={0.9} />
          </mesh>
          <mesh position={[0, 0.55, 0]}>
            <sphereGeometry args={[0.3, 12, 10]} />
            <meshStandardMaterial color="#21402a" roughness={0.9} />
          </mesh>
        </group>
      ))}
      {memorials.map((m, i) => {
        const g = site.graves[i];
        return g ? <Grave key={`${m.memberId ?? ''}:${m.name}`} memorial={m} x={g.x} z={g.z} lit={lit} flameRef={(el) => (flames.current[i] = el)} /> : null;
      })}
      {lit && <pointLight ref={light} position={[0, 1.1, 0.4]} color="#ffb35c" intensity={1.4} distance={Math.max(4, site.width)} decay={2} />}
    </group>
  );
}

function font(px: number, weight = 600): string {
  return `${weight} ${px}px Georgia, 'Times New Roman', serif`;
}

/** The headstone's face: black granite, their picture in an oval, their name and the words in gold. */
function useStoneFace(m: MemorialView): THREE.CanvasTexture {
  const [photo, setPhoto] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!m.photoUrl) return setPhoto(null);
    let gone = false;
    const img = new Image();
    img.onload = () => !gone && setPhoto(img);
    img.src = m.photoUrl;
    return () => {
      gone = true;
    };
  }, [m.photoUrl]);
  const tex = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 496;
    c.height = 736;
    const ctx = c.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, c.width, c.height);
    g.addColorStop(0, '#1c1d21');
    g.addColorStop(0.5, '#2a2b31');
    g.addColorStop(1, '#141518');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, c.width, c.height);
    // The granite's grain.
    for (let i = 0; i < 1400; i++) {
      const v = 40 + ((i * 97) % 50);
      ctx.fillStyle = `rgba(${v},${v},${v + 6},0.5)`;
      ctx.fillRect((i * 131) % c.width, (i * 257) % c.height, 2, 2);
    }
    const gold = ctx.createLinearGradient(0, 0, c.width, 0);
    gold.addColorStop(0, '#b8913a');
    gold.addColorStop(0.5, '#f3d98d');
    gold.addColorStop(1, '#b8913a');
    // The picture in an oval with a gold rim; without one, a gold cross in its place.
    const cx = c.width / 2;
    const cy = 230;
    if (photo) {
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(cx, cy, 125, 160, 0, 0, Math.PI * 2);
      ctx.clip();
      const s = Math.max(250 / photo.width, 320 / photo.height);
      ctx.drawImage(photo, cx - (photo.width * s) / 2, cy - (photo.height * s) / 2, photo.width * s, photo.height * s);
      ctx.restore();
      ctx.strokeStyle = gold;
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 125, 160, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.fillStyle = gold;
      ctx.fillRect(cx - 9, cy - 120, 18, 240);
      ctx.fillRect(cx - 70, cy - 60, 140, 18);
    }
    ctx.fillStyle = gold;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let size = 76;
    ctx.font = font(size, 700);
    while (size > 34 && ctx.measureText(m.name).width > c.width * 0.86) ctx.font = font((size *= 0.92), 700);
    ctx.fillText(m.name, cx, 480, c.width * 0.9);
    ctx.fillRect(cx - 110, 540, 220, 3);
    // The words, on up to three lines.
    ctx.font = font(32, 400);
    const lines: string[] = [];
    let line = '';
    for (const w of m.words.split(' ')) {
      const t = line ? `${line} ${w}` : w;
      if (ctx.measureText(t).width > c.width * 0.82 && line) {
        lines.push(line);
        line = w;
      } else line = t;
    }
    if (line) lines.push(line);
    lines.slice(0, 3).forEach((l, i) => ctx.fillText(l, cx, 590 + i * 42, c.width * 0.86));
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }, [m.name, m.words, photo]);
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

function Grave({ memorial, x, z, lit, flameRef }: { memorial: MemorialView; x: number; z: number; lit: boolean; flameRef: (el: THREE.Mesh | null) => void }) {
  const face = useStoneFace(memorial);
  const back = -GRAVE_LENGTH / 2;
  return (
    <group position={[x, 0, z]}>
      {/* The headstone on its plinth: the face towards the office. */}
      <mesh position={[0, 0.06, back + 0.06]} castShadow={lit} receiveShadow={lit}>
        <boxGeometry args={[STONE_W + 0.16, 0.12, 0.26]} />
        <meshStandardMaterial color="#1d1e22" roughness={0.3} metalness={0.25} />
      </mesh>
      <mesh position={[0, 0.12 + STONE_H / 2, back]} castShadow={lit}>
        <boxGeometry args={[STONE_W, STONE_H, 0.09]} />
        <meshStandardMaterial color="#1d1e22" roughness={0.25} metalness={0.3} />
      </mesh>
      <mesh position={[0, 0.12 + STONE_H / 2, back + 0.0455]}>
        <planeGeometry args={[STONE_W, STONE_H]} />
        <meshStandardMaterial map={face} roughness={0.22} metalness={0.25} />
      </mesh>
      {/* The grave: a granite kerb round dark earth, a few white stones. */}
      {[
        [0, back + 0.25, STONE_W + 0.16, 0.08],
        [0, GRAVE_LENGTH / 2 - 0.04, STONE_W + 0.16, 0.08],
        [-(STONE_W + 0.08) / 2, 0.1, 0.08, GRAVE_LENGTH - 0.3],
        [(STONE_W + 0.08) / 2, 0.1, 0.08, GRAVE_LENGTH - 0.3],
      ].map(([gx, gz, lx, lz], i) => (
        <mesh key={i} position={[gx!, 0.06, gz!]} receiveShadow={lit}>
          <boxGeometry args={[lx!, 0.12, lz!]} />
          <meshStandardMaterial color="#26272c" roughness={0.3} metalness={0.25} />
        </mesh>
      ))}
      <mesh position={[0, 0.05, 0.1]}>
        <boxGeometry args={[STONE_W, 0.1, GRAVE_LENGTH - 0.38]} />
        <meshStandardMaterial color="#3a2c22" roughness={1} />
      </mesh>
      {/* A lantern with a candle in it, by the headstone. */}
      <group position={[STONE_W / 2 - 0.08, 0.12, back + 0.3]}>
        <mesh position={[0, 0.09, 0]}>
          <boxGeometry args={[0.1, 0.18, 0.1]} />
          <meshStandardMaterial color="#b3141f" transparent opacity={0.6} roughness={0.15} />
        </mesh>
        <mesh position={[0, 0.19, 0]}>
          <coneGeometry args={[0.075, 0.06, 4]} />
          <meshStandardMaterial color="#c9a548" metalness={0.6} roughness={0.35} />
        </mesh>
        <mesh ref={flameRef} position={[0, 0.1, 0]}>
          <coneGeometry args={[0.014, 0.05, 8]} />
          <meshBasicMaterial color="#ffc861" toneMapped={false} />
        </mesh>
      </group>
      {/* Flowers on the grave. */}
      {[
        [-0.15, -0.2, '#c0182b'],
        [-0.05, -0.12, '#f4f1ea'],
        [0.08, -0.22, '#c0182b'],
        [0.14, 0.25, '#f2c94c'],
        [-0.12, 0.35, '#c0182b'],
      ].map(([fx, fz, color], i) => (
        <group key={i} position={[fx as number, 0.11, fz as number]} rotation={[0, i * 1.1, 0]}>
          <mesh rotation={[0, 0, Math.PI / 2]} position={[0.05, 0, 0]}>
            <cylinderGeometry args={[0.004, 0.004, 0.14, 4]} />
            <meshStandardMaterial color="#2f6b2a" />
          </mesh>
          <mesh>
            <sphereGeometry args={[0.03, 12, 10]} />
            <meshStandardMaterial color={color as string} roughness={0.7} />
          </mesh>
        </group>
      ))}
    </group>
  );
}
