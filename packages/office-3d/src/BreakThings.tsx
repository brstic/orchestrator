import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { DARTS_ROUND, dartSpot, dartsAt, inUse } from './break-room.ts';
import type { World } from './world.ts';

/**
 * The break room's things doing what they do while somebody uses them (`break-room.ts`): the coffee machine pours
 * into the cup under it and the cup steams; the tap runs into the sink; the fridge's door swings open on a lit
 * inside with its shelves, and closes again when nobody is there. Nothing moves while nobody is at them.
 */
const COFFEE = new THREE.MeshStandardMaterial({ color: '#4a2a14', roughness: 0.3, transparent: true, opacity: 0.9 });
const STEAM = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.22, depthWrite: false });
const WATER = new THREE.MeshStandardMaterial({ color: '#bfe3ff', roughness: 0.05, metalness: 0, transparent: true, opacity: 0.55, depthWrite: false });
const DOOR = new THREE.MeshStandardMaterial({ color: '#c9ced6', roughness: 0.42, metalness: 0.6 });
const DARK = new THREE.MeshStandardMaterial({ color: '#2a2f38', roughness: 0.35, metalness: 0.5 });
const LINER = new THREE.MeshStandardMaterial({ color: '#f4f8ff', emissive: '#eaf3ff', emissiveIntensity: 0.55, roughness: 0.6 });
const SHELF = new THREE.MeshStandardMaterial({ color: '#dfe9f5', roughness: 0.2, transparent: true, opacity: 0.75 });
const GLOW = new THREE.MeshBasicMaterial({ color: '#6ea8ff' });
const THINGS = ['#e45b3c', '#f2c94c', '#6fcf97', '#ffffff', '#56ccf2', '#bb6bd9'].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.5 }));

function CoffeeBrew({ at }: { at: { x: number; y: number; z: number } }) {
  const group = useRef<THREE.Group>(null);
  const stream = useRef<THREE.Mesh>(null);
  const puffs = useRef<THREE.Mesh[]>([]);
  useFrame(({ clock }) => {
    const on = inUse('coffee');
    if (group.current) group.current.visible = on;
    if (!on) return;
    const t = clock.elapsedTime;
    // The stream pours in bursts (the machine's own rhythm), the steam goes up all the time.
    if (stream.current) stream.current.visible = t % 9 > 2 && t % 9 < 6.2;
    puffs.current.forEach((p, i) => {
      const k = ((t * 0.45 + i / puffs.current.length) % 1 + 1) % 1;
      p.position.set(Math.sin(t * 1.3 + i * 2.1) * 0.02 * k, 0.12 + k * 0.32, Math.cos(t * 1.1 + i) * 0.02 * k);
      const s = 0.012 + k * 0.035;
      p.scale.setScalar(s / 0.02);
      (p.material as THREE.MeshBasicMaterial).opacity = 0.26 * (1 - k);
    });
  });
  const puffMats = useMemo(() => Array.from({ length: 6 }, () => STEAM.clone()), []);
  return (
    <group ref={group} position={[at.x, at.y, at.z]} visible={false}>
      <mesh ref={stream} position={[0, 0.17, 0]} material={COFFEE}>
        <cylinderGeometry args={[0.004, 0.004, 0.12, 6]} />
      </mesh>
      {puffMats.map((m, i) => (
        <mesh key={i} ref={(el) => void (el && (puffs.current[i] = el))} material={m}>
          <sphereGeometry args={[0.02, 8, 6]} />
        </mesh>
      ))}
    </group>
  );
}

function TapWater({ at }: { at: { x: number; y: number; z: number } }) {
  const water = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    const on = inUse('sink');
    if (!water.current) return;
    water.current.visible = on;
    if (on) water.current.scale.x = water.current.scale.z = 1 + Math.sin(clock.elapsedTime * 23) * 0.12;
  });
  return (
    <mesh ref={water} position={[at.x, at.y - 0.12, at.z]} material={WATER} visible={false}>
      <cylinderGeometry args={[0.008, 0.01, 0.24, 8]} />
    </mesh>
  );
}

/**
 * The fridge's upper door (the rest of the fridge is `fridge()` in models/rooms.ts), hinged on the side away from its
 * handle: open while somebody is at the fridge, on a lit inside — glass shelves with things on them.
 */
function FridgeDoor({ at }: { at: { x: number; z: number } }) {
  const hinge = useRef<THREE.Group>(null);
  const inside = useRef<THREE.Group>(null);
  const open = useRef(0);
  useFrame((_s, dt) => {
    const want = inUse('fridge') ? 1 : 0;
    open.current += (want - open.current) * Math.min(1, dt * (want ? 2.4 : 3.5));
    if (hinge.current) hinge.current.rotation.y = open.current * 1.75;
    if (inside.current) inside.current.visible = open.current > 0.02;
  });
  return (
    // (Turned as the fridge is: its doors toward the room. In its own frame the door faces +z; the hinge at +x.)
    <group position={[at.x, 0, at.z]} rotation={[0, -Math.PI / 2, 0]}>
      <group ref={inside} visible={false}>
        <mesh position={[0, 1.3, 0.322]} material={LINER}>
          <boxGeometry args={[0.7, 1.08, 0.004]} />
        </mesh>
        {[0.98, 1.3, 1.6].map((y) => (
          <mesh key={y} position={[0, y, 0.33]} material={SHELF}>
            <boxGeometry args={[0.68, 0.01, 0.03]} />
          </mesh>
        ))}
        {[
          [-0.22, 0.99, 0.05, 0.16],
          [-0.05, 0.99, 0.07, 0.1],
          [0.16, 0.99, 0.09, 0.12],
          [-0.18, 1.31, 0.12, 0.08],
          [0.1, 1.31, 0.05, 0.2],
          [0.0, 1.61, 0.14, 0.07],
        ].map(([x, y, w, h], i) => (
          <mesh key={i} position={[x!, y! + h! / 2, 0.336]} material={THINGS[i % THINGS.length]}>
            <boxGeometry args={[w!, h!, 0.02]} />
          </mesh>
        ))}
      </group>
      <group ref={hinge} position={[0.39, 0, 0.345]}>
        <group position={[-0.39, 0, 0]}>
          <mesh position={[0, 1.3, 0]} material={DOOR} castShadow>
            <boxGeometry args={[0.78, 1.16, 0.05]} />
          </mesh>
          <mesh position={[-0.31, 1.18, 0.045]} material={DARK}>
            <boxGeometry args={[0.022, 0.62, 0.03]} />
          </mesh>
          <mesh position={[0.12, 1.5, 0.027]} material={DARK}>
            <boxGeometry args={[0.16, 0.1, 0.004]} />
          </mesh>
          <mesh position={[0.12, 1.5, 0.03]} material={GLOW}>
            <boxGeometry args={[0.06, 0.02, 0.002]} />
          </mesh>
        </group>
      </group>
    </group>
  );
}

/** A dartboard's face, drawn once: twenty black and cream segments, the red and green double and treble rings, the bull. */
function boardTexture(): THREE.CanvasTexture {
  const n = 512;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  const R = n / 2;
  g.fillStyle = '#121212';
  g.fillRect(0, 0, n, n);
  const ring = (r0: number, r1: number, odd: string, even: string) => {
    for (let i = 0; i < 20; i++) {
      const a0 = ((i - 0.5) / 20) * Math.PI * 2 - Math.PI / 2;
      const a1 = ((i + 0.5) / 20) * Math.PI * 2 - Math.PI / 2;
      g.beginPath();
      g.arc(R, R, r1 * R, a0, a1);
      g.arc(R, R, r0 * R, a1, a0, true);
      g.closePath();
      g.fillStyle = i % 2 ? odd : even;
      g.fill();
    }
  };
  ring(0.1, 0.94, '#f0e2c0', '#1b1b1b');
  ring(0.86, 0.94, '#2f8f4e', '#c8302c');
  ring(0.52, 0.6, '#2f8f4e', '#c8302c');
  g.fillStyle = '#2f8f4e';
  g.beginPath();
  g.arc(R, R, 0.1 * R, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#c8302c';
  g.beginPath();
  g.arc(R, R, 0.045 * R, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#b9b9b9';
  g.lineWidth = 2;
  for (let i = 0; i < 20; i++) {
    const a = ((i - 0.5) / 20) * Math.PI * 2 - Math.PI / 2;
    g.beginPath();
    g.moveTo(R + Math.cos(a) * 0.1 * R, R + Math.sin(a) * 0.1 * R);
    g.lineTo(R + Math.cos(a) * 0.94 * R, R + Math.sin(a) * 0.94 * R);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
const BOARD_R = 0.225;
const CABINET = new THREE.MeshStandardMaterial({ color: '#1d1f24', roughness: 0.7 });
const DART_TIP = new THREE.MeshStandardMaterial({ color: '#c8ccd2', roughness: 0.3, metalness: 0.8 });
const FLIGHTS = [new THREE.MeshStandardMaterial({ color: '#e2403a', roughness: 0.6 }), new THREE.MeshStandardMaterial({ color: '#3a7be2', roughness: 0.6 })];

/**
 * The dartboard on the wall, and the darts in it: the two at the line take turns (`dartsAt`), each dart showing up in
 * the board the moment it lands, in a place of its own; when the turn passes they have been pulled out again.
 */
function DartBoard({ at }: { at: { x: number; y: number; z: number } }) {
  const tex = useMemo(boardTexture, []);
  const darts = useRef<THREE.Group[]>([]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    for (let slot = 0; slot < 2; slot++) {
      const here = inUse('darts', slot);
      const d = dartsAt(t, slot);
      // (Out of turn their darts stay in the board only while the other place is empty: nobody pulled them out.)
      const shown = here ? (d.mine ? d.landed : inUse('darts', 1 - slot) ? 0 : 3) : 0;
      const round = Math.floor((t - slot * (DARTS_ROUND / 2)) / DARTS_ROUND);
      for (let i = 0; i < 3; i++) {
        const g = darts.current[slot * 3 + i];
        if (!g) continue;
        g.visible = i < shown;
        if (g.visible) {
          const [x, y] = dartSpot(slot, round, i);
          g.position.set(x, y, 0.02);
        }
      }
    }
  });
  return (
    <group position={[at.x, at.y, at.z]} rotation={[0, Math.PI, 0]}>
      <mesh material={CABINET} position={[0, 0, -0.03]}>
        <boxGeometry args={[0.62, 0.62, 0.04]} />
      </mesh>
      <mesh position={[0, 0, 0.012]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[BOARD_R, BOARD_R, 0.04, 40]} />
        <meshStandardMaterial color="#1a1a1a" roughness={0.9} />
      </mesh>
      <mesh position={[0, 0, 0.033]}>
        <circleGeometry args={[BOARD_R * 0.97, 48]} />
        <meshStandardMaterial map={tex} roughness={0.85} />
      </mesh>
      {Array.from({ length: 6 }, (_v, i) => (
        <group key={i} ref={(el) => void (el && (darts.current[i] = el))} visible={false}>
          <mesh material={DART_TIP} position={[0, 0, 0.04]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.003, 0.0015, 0.08, 6]} />
          </mesh>
          <mesh material={FLIGHTS[i < 3 ? 0 : 1]} position={[0, 0, 0.1]}>
            <boxGeometry args={[0.001, 0.028, 0.045]} />
          </mesh>
          <mesh material={FLIGHTS[i < 3 ? 0 : 1]} position={[0, 0, 0.1]} rotation={[0, 0, Math.PI / 2]}>
            <boxGeometry args={[0.001, 0.028, 0.045]} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

const COOLER_BODY = new THREE.MeshStandardMaterial({ color: '#e9ecef', roughness: 0.5 });
const BOTTLE = new THREE.MeshStandardMaterial({ color: '#7cc4ff', roughness: 0.08, transparent: true, opacity: 0.45, depthWrite: false });
const BUBBLE = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.6, depthWrite: false });
const TAP = new THREE.MeshStandardMaterial({ color: '#3a6fd8', roughness: 0.4 });

/** The water cooler: a cabinet with a blue bottle upside down on it; while a cup is under the tap, bubbles go up the bottle and water runs. */
function WaterCooler({ at }: { at: { x: number; z: number } }) {
  const bubbles = useRef<THREE.Mesh[]>([]);
  const stream = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    const on = inUse('water', 1);
    const t = clock.elapsedTime;
    if (stream.current) stream.current.visible = on;
    bubbles.current.forEach((b, i) => {
      b.visible = on;
      if (!on) return;
      const k = (t * 0.7 + i / bubbles.current.length) % 1;
      b.position.set(Math.sin(i * 2.3 + t) * 0.04, 1.05 + k * 0.36, Math.cos(i * 1.7) * 0.04);
    });
  });
  return (
    // (Against the west wall, its tap toward the room: +x.)
    <group position={[at.x, 0, at.z]}>
      <mesh material={COOLER_BODY} position={[0, 0.47, 0]} castShadow>
        <boxGeometry args={[0.32, 0.94, 0.32]} />
      </mesh>
      <mesh material={CABINET} position={[0.161, 0.86, 0]}>
        <boxGeometry args={[0.004, 0.16, 0.24]} />
      </mesh>
      <mesh material={TAP} position={[0.19, 0.86, 0.05]}>
        <boxGeometry args={[0.05, 0.04, 0.03]} />
      </mesh>
      <mesh material={TAP} position={[0.19, 0.86, -0.05]}>
        <boxGeometry args={[0.05, 0.04, 0.03]} />
      </mesh>
      <mesh material={BOTTLE} position={[0, 1.18, 0]}>
        <cylinderGeometry args={[0.13, 0.13, 0.42, 24]} />
      </mesh>
      <mesh material={BOTTLE} position={[0, 0.96, 0]}>
        <cylinderGeometry args={[0.13, 0.05, 0.06, 24]} />
      </mesh>
      <mesh ref={stream} material={WATER} position={[0.2, 0.8, 0.05]} visible={false}>
        <cylinderGeometry args={[0.004, 0.004, 0.08, 6]} />
      </mesh>
      {Array.from({ length: 5 }, (_v, i) => (
        <mesh key={i} ref={(el) => void (el && (bubbles.current[i] = el))} material={BUBBLE} visible={false}>
          <sphereGeometry args={[0.012, 6, 5]} />
        </mesh>
      ))}
    </group>
  );
}

/** Water from the can into the plant's pot while somebody pours. */
function PlantWater({ at }: { at: { x: number; z: number } }) {
  const stream = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    const on = inUse('plant', 1);
    if (!stream.current) return;
    stream.current.visible = on;
    if (on) stream.current.scale.x = stream.current.scale.z = 1 + Math.sin(clock.elapsedTime * 19) * 0.15;
  });
  return (
    <mesh ref={stream} material={WATER} position={[at.x + 0.12, 0.66, at.z - 0.08]} rotation={[0.25, 0, 0.3]} visible={false}>
      <cylinderGeometry args={[0.006, 0.01, 0.42, 6]} />
    </mesh>
  );
}

/** The break room's things that move: rendered with the break room (Environment.tsx). */
export function BreakThings({ props }: { props: NonNullable<World['breakProps']> }) {
  return (
    <>
      <CoffeeBrew at={props.coffee} />
      <TapWater at={props.tap} />
      <FridgeDoor at={props.fridge} />
      <PlantWater at={props.plant} />
    </>
  );
}

/** What stands in the break room for good, seen from anywhere: the dartboard (with its darts) and the water cooler. */
export function BreakFixtures({ props }: { props: NonNullable<World['breakProps']> }) {
  return (
    <>
      <DartBoard at={props.darts} />
      <WaterCooler at={props.cooler} />
    </>
  );
}
