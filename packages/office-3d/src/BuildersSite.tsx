/**
 * The Builders' room as a workshop of the office (docs/plans/BUILDERS.md; the owner, 2026-12-17): the Builder alone at
 * its desk, the crew's bench under the work board, a workbench of electronics with a pegboard of tools, steel racks of
 * boxes, parts and computers, crates and cartons, a cart of computers, a cable reel, a toolbox, computers waiting to be
 * set up, a ladder, hard hats. Where each stands is `builders-site.ts`; here is how it looks. The work board shows what
 * the Builder is doing — in an owner's window; everyone else sees the plan of the office on it.
 */
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Desk } from '@orchestrator/contracts';
import type { MemberRoom } from './member-rooms.ts';
import type { World } from './world.ts';
import type { BuildersBoardView, Quality } from './types.ts';
import { DESK_TOP } from './models/workplace.ts';
import { ON_SURFACE } from './surface.ts';
import { siteFrame, siteLayout, type SiteThing } from './builders-site.ts';

// ───────────────────────────── textures ─────────────────────────────

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

function canvasTex(w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Corrugated cardboard: tan, its fibres, a little darker toward the edges. */
function cardboard(ctx: CanvasRenderingContext2D, w: number, h: number, seed: number, tone = '#b88a56') {
  const r = rng(seed);
  ctx.fillStyle = tone;
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = `rgba(${90 + r() * 60},${60 + r() * 40},${30 + r() * 20},${0.05 + r() * 0.08})`;
    ctx.fillRect(r() * w, r() * h, 1 + r() * 3, 1);
  }
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.75);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(60,35,10,0.28)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

/** Pine planks with their grain, for crates. */
function planks(ctx: CanvasRenderingContext2D, w: number, h: number, seed: number) {
  const r = rng(seed);
  const n = 4;
  for (let i = 0; i < n; i++) {
    const y0 = (i * h) / n;
    const shade = 200 + Math.floor(r() * 30);
    ctx.fillStyle = `rgb(${shade},${Math.floor(shade * 0.78)},${Math.floor(shade * 0.5)})`;
    ctx.fillRect(0, y0, w, h / n);
    ctx.strokeStyle = 'rgba(110,70,30,0.35)';
    ctx.lineWidth = 1;
    for (let k = 0; k < 7; k++) {
      ctx.beginPath();
      const y = y0 + r() * (h / n);
      ctx.moveTo(0, y);
      for (let x = 0; x <= w; x += 16) ctx.lineTo(x, y + Math.sin(x * 0.03 + k) * 2 + r() * 1.5);
      ctx.stroke();
    }
    // A knot now and then.
    if (r() < 0.5) {
      ctx.fillStyle = 'rgba(100,60,25,0.5)';
      ctx.beginPath();
      ctx.ellipse(r() * w, y0 + (h / n) * 0.5, 6, 3.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(70,40,15,0.55)';
    ctx.fillRect(0, y0 + h / n - 2, w, 2);
  }
}

function stencil(ctx: CanvasRenderingContext2D, w: number, h: number, text: string, color = 'rgba(30,30,30,0.78)') {
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${Math.round(h * 0.2)}px "Arial Black", Impact, sans-serif`;
  ctx.fillText(text, w / 2, h / 2);
}

function useTextures() {
  const t = useMemo(() => {
    const boxes = [0, 1, 2, 3].map((i) =>
      canvasTex(256, 256, (ctx, w, h) => {
        cardboard(ctx, w, h, 11 + i, i === 3 ? '#a87b4a' : '#b88a56');
        // A shipping label on some, "this way up" arrows on others.
        if (i === 1 || i === 2) {
          ctx.fillStyle = '#f4f2ea';
          ctx.fillRect(w * 0.12, h * 0.55, w * 0.42, h * 0.28);
          ctx.fillStyle = '#333';
          for (let k = 0; k < 4; k++) ctx.fillRect(w * 0.15, h * (0.6 + k * 0.055), w * (0.2 + (k % 2) * 0.12), 3);
          ctx.fillRect(w * 0.4, h * 0.6, w * 0.1, h * 0.1);
        }
        if (i === 0 || i === 2) {
          ctx.strokeStyle = 'rgba(30,30,30,0.7)';
          ctx.lineWidth = 6;
          for (const x of [0.7, 0.84]) {
            ctx.beginPath();
            ctx.moveTo(w * x, h * 0.42);
            ctx.lineTo(w * x, h * 0.2);
            ctx.moveTo(w * x - 12, h * 0.28);
            ctx.lineTo(w * x, h * 0.18);
            ctx.lineTo(w * x + 12, h * 0.28);
            ctx.stroke();
          }
        }
      }),
    );
    const crate = canvasTex(256, 256, (ctx, w, h) => planks(ctx, w, h, 5));
    const crateParts = canvasTex(256, 256, (ctx, w, h) => {
      planks(ctx, w, h, 7);
      stencil(ctx, w, h, 'PARTS');
    });
    const crateFragile = canvasTex(256, 256, (ctx, w, h) => {
      planks(ctx, w, h, 9);
      stencil(ctx, w, h, 'FRAGILE', 'rgba(170,30,25,0.8)');
    });
    const peg = canvasTex(512, 256, (ctx, w, h) => {
      ctx.fillStyle = '#b58a5e';
      ctx.fillRect(0, 0, w, h);
      const r = rng(3);
      for (let i = 0; i < 1500; i++) {
        ctx.fillStyle = `rgba(120,80,45,${r() * 0.1})`;
        ctx.fillRect(r() * w, r() * h, 2, 2);
      }
      ctx.fillStyle = 'rgba(40,25,10,0.75)';
      for (let x = 8; x < w; x += 16) for (let y = 8; y < h; y += 16) {
        ctx.beginPath();
        ctx.arc(x, y, 2.3, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    // The oscilloscope's screen: a grid and a trace.
    const scope = canvasTex(256, 180, (ctx, w, h) => {
      ctx.fillStyle = '#04140c';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(80,200,140,0.25)';
      ctx.lineWidth = 1;
      for (let x = 0; x <= w; x += w / 10) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = 0; y <= h; y += h / 8) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      ctx.strokeStyle = '#7dffb8';
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 2) {
        const y = h / 2 + Math.sin(x * 0.09) * h * 0.22 + (Math.floor(x / 40) % 2 ? -h * 0.08 : h * 0.08) * 0.6;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    });
    // A small screen of code.
    const code = canvasTex(256, 160, (ctx, w, h) => {
      ctx.fillStyle = '#0d1420';
      ctx.fillRect(0, 0, w, h);
      const r = rng(21);
      const cols = ['#7aa2f7', '#9ece6a', '#e0af68', '#bb9af7', '#c0caf5'];
      for (let y = 10; y < h - 6; y += 11) {
        let x = 8 + Math.floor(r() * 3) * 12;
        while (x < w - 20 && r() < 0.85) {
          const len = 12 + r() * 40;
          ctx.fillStyle = cols[Math.floor(r() * cols.length)]!;
          ctx.fillRect(x, y, len, 4);
          x += len + 6;
        }
      }
    });
    // A circuit board: green, traces, pads.
    const pcb = canvasTex(256, 160, (ctx, w, h) => {
      ctx.fillStyle = '#1f6b3a';
      ctx.fillRect(0, 0, w, h);
      const r = rng(8);
      ctx.strokeStyle = 'rgba(210,190,110,0.75)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 40; i++) {
        ctx.beginPath();
        let x = r() * w;
        let y = r() * h;
        ctx.moveTo(x, y);
        for (let k = 0; k < 3; k++) {
          if (r() < 0.5) x = r() * w;
          else y = r() * h;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.fillStyle = '#d9c070';
      for (let i = 0; i < 60; i++) ctx.fillRect(r() * w, r() * h, 4, 4);
    });
    return { boxes, crate, crateParts, crateFragile, peg, scope, code, pcb };
  }, []);
  useEffect(
    () => () => {
      for (const v of Object.values(t)) for (const x of Array.isArray(v) ? v : [v]) x.dispose();
    },
    [t],
  );
  return t;
}

type Tex = ReturnType<typeof useTextures>;

function useMaterials(tex: Tex) {
  const m = useMemo(
    () => ({
      steel: new THREE.MeshStandardMaterial({ color: '#a7b0ba', roughness: 0.38, metalness: 0.8 }),
      galv: new THREE.MeshStandardMaterial({ color: '#c3c8cd', roughness: 0.5, metalness: 0.65 }),
      darkSteel: new THREE.MeshStandardMaterial({ color: '#2e333b', roughness: 0.5, metalness: 0.55 }),
      blackPlastic: new THREE.MeshStandardMaterial({ color: '#16191e', roughness: 0.45, metalness: 0.1 }),
      greyPlastic: new THREE.MeshStandardMaterial({ color: '#8d939b', roughness: 0.5, metalness: 0.1 }),
      wood: new THREE.MeshStandardMaterial({ color: '#c99a62', roughness: 0.72 }),
      butcher: new THREE.MeshStandardMaterial({ color: '#d2a46c', roughness: 0.55 }),
      orange: new THREE.MeshStandardMaterial({ color: '#ff6a13', roughness: 0.5 }),
      white: new THREE.MeshStandardMaterial({ color: '#f2f2ee', roughness: 0.45 }),
      red: new THREE.MeshStandardMaterial({ color: '#c8262a', roughness: 0.35, metalness: 0.35 }),
      yellow: new THREE.MeshStandardMaterial({ color: '#f5b800', roughness: 0.35 }),
      blue: new THREE.MeshStandardMaterial({ color: '#2f6fd6', roughness: 0.45 }),
      binBlue: new THREE.MeshStandardMaterial({ color: '#2a63b8', roughness: 0.5 }),
      binRed: new THREE.MeshStandardMaterial({ color: '#c33b32', roughness: 0.5 }),
      cable: new THREE.MeshStandardMaterial({ color: '#ef6c1a', roughness: 0.6 }),
      cableBlack: new THREE.MeshStandardMaterial({ color: '#202226', roughness: 0.6 }),
      tape: new THREE.MeshStandardMaterial({ color: '#d8c79f', roughness: 0.35 }),
      chip: new THREE.MeshStandardMaterial({ color: '#141414', roughness: 0.4 }),
      ledBlue: new THREE.MeshStandardMaterial({ color: '#4aa3ff', emissive: '#3a8cff', emissiveIntensity: 2.2 }),
      ledGreen: new THREE.MeshStandardMaterial({ color: '#5dff9d', emissive: '#30e070', emissiveIntensity: 2 }),
      lampGlow: new THREE.MeshStandardMaterial({ color: '#fff6da', emissive: '#ffe9a8', emissiveIntensity: 2.4 }),
      glass: new THREE.MeshStandardMaterial({ color: '#33465e', roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.45 }),
      boxes: tex.boxes.map((map) => new THREE.MeshStandardMaterial({ map, roughness: 0.92 })),
      crate: new THREE.MeshStandardMaterial({ map: tex.crate, roughness: 0.8 }),
      crateParts: new THREE.MeshStandardMaterial({ map: tex.crateParts, roughness: 0.8 }),
      crateFragile: new THREE.MeshStandardMaterial({ map: tex.crateFragile, roughness: 0.8 }),
      batten: new THREE.MeshStandardMaterial({ color: '#a8743c', roughness: 0.8 }),
      peg: new THREE.MeshStandardMaterial({ map: tex.peg, roughness: 0.85 }),
      scope: new THREE.MeshBasicMaterial({ map: tex.scope, toneMapped: false }),
      code: new THREE.MeshBasicMaterial({ map: tex.code, toneMapped: false }),
      pcb: new THREE.MeshStandardMaterial({ map: tex.pcb, roughness: 0.5 }),
      enamel: new THREE.MeshStandardMaterial({ color: '#2f4a3c', roughness: 0.35, metalness: 0.4, side: THREE.DoubleSide }),
      bulb: new THREE.MeshStandardMaterial({ color: '#fff3d0', emissive: '#ffd98a', emissiveIntensity: 3 }),
      chestRed: new THREE.MeshStandardMaterial({ color: '#b8202a', roughness: 0.3, metalness: 0.45 }),
    }),
    [tex],
  );
  useEffect(
    () => () => {
      for (const v of Object.values(m)) for (const x of Array.isArray(v) ? v : [v]) x.dispose();
    },
    [m],
  );
  return m;
}

type Mats = ReturnType<typeof useMaterials>;

/** Shared shapes: a rounded box of unit size (scaled per use), a unit box, a unit cylinder. */
const ROUNDED = new RoundedBoxGeometry(1, 1, 1, 2, 0.06);
const BOX = new THREE.BoxGeometry(1, 1, 1);
const CYL = new THREE.CylinderGeometry(1, 1, 1, 18);

function B({ s, p, mat, r, round = false, shadow = true }: { s: [number, number, number]; p: [number, number, number]; mat: THREE.Material | THREE.Material[]; r?: [number, number, number]; round?: boolean; shadow?: boolean }) {
  return <mesh geometry={round ? ROUNDED : BOX} material={mat} position={p} rotation={r} scale={s} castShadow={shadow} receiveShadow />;
}

function C({ rad, h, p, mat, r, shadow = true }: { rad: number; h: number; p: [number, number, number]; mat: THREE.Material; r?: [number, number, number]; shadow?: boolean }) {
  return <mesh geometry={CYL} material={mat} position={p} rotation={r} scale={[rad, h, rad]} castShadow={shadow} />;
}

/** A cardboard carton with a strip of tape over the top and down the front. */
function Carton({ s, p, m, n, r = 0 }: { s: [number, number, number]; p: [number, number, number]; m: Mats; n: number; r?: number }) {
  return (
    <group position={p} rotation={[0, r, 0]}>
      <B s={s} p={[0, s[1] / 2, 0]} mat={m.boxes[n % m.boxes.length]!} round />
      <B s={[s[0] * 0.16, 0.004, s[2] * 1.01]} p={[0, s[1] + 0.001, 0]} mat={m.tape} shadow={false} />
      <B s={[s[0] * 0.16, s[1] * 0.25, 0.004]} p={[0, s[1] * 0.875, s[2] / 2 + 0.002]} mat={m.tape} shadow={false} />
    </group>
  );
}

/** A wooden crate: planked sides with battens round the edges. */
function Crate({ s, p, m, face, r = 0 }: { s: [number, number, number]; p: [number, number, number]; m: Mats; face: THREE.Material; r?: number }) {
  const [w, h, d] = s;
  const bt = 0.035;
  return (
    <group position={p} rotation={[0, r, 0]}>
      <mesh geometry={BOX} material={[m.crate, m.crate, m.crate, m.crate, face, m.crate]} position={[0, h / 2, 0]} scale={s} castShadow receiveShadow />
      {[-1, 1].flatMap((sx) =>
        [-1, 1].map((sz) => <B key={`${sx}${sz}`} s={[bt, h + 0.01, bt]} p={[sx * (w / 2 - bt / 2 + 0.006), h / 2, sz * (d / 2 - bt / 2 + 0.006)]} mat={m.batten} shadow={false} />),
      )}
      {[0.02, h - 0.02].flatMap((y) => [
        <B key={`f${y}`} s={[w + 0.012, bt, bt]} p={[0, y, d / 2 + 0.006 - bt / 2]} mat={m.batten} shadow={false} />,
        <B key={`b${y}`} s={[w + 0.012, bt, bt]} p={[0, y, -d / 2 - 0.006 + bt / 2]} mat={m.batten} shadow={false} />,
      ])}
    </group>
  );
}

/** A PC tower: a black case, a glass side with a glow inside, a strip of light down the front. */
function Tower({ p, m, r = 0, n = 0 }: { p: [number, number, number]; m: Mats; r?: number; n?: number }) {
  return (
    <group position={p} rotation={[0, r, 0]}>
      <B s={[0.21, 0.46, 0.44]} p={[0, 0.25, 0]} mat={m.blackPlastic} round />
      <B s={[0.006, 0.36, 0.34]} p={[0.106, 0.27, -0.01]} mat={m.glass} shadow={false} />
      <B s={[0.004, 0.3, 0.012]} p={[0.06, 0.27, 0.222]} mat={n % 2 ? m.ledGreen : m.ledBlue} shadow={false} />
      <C rad={0.05} h={0.004} p={[0.1, 0.3, 0.05]} r={[0, 0, Math.PI / 2]} mat={n % 2 ? m.ledGreen : m.ledBlue} shadow={false} />
      {[-1, 1].flatMap((sx) => [-1, 1].map((sz) => <B key={`${sx}${sz}`} s={[0.03, 0.02, 0.04]} p={[sx * 0.08, 0.01, sz * 0.18]} mat={m.darkSteel} shadow={false} />))}
    </group>
  );
}

/** A hard hat lying about: the shell, its ridge, the brim, the harness inside. */
function Hat({ m, mat }: { m: Mats; mat: THREE.Material }) {
  return (
    <group>
      <mesh position={[0, 0.005, 0]} material={mat} castShadow scale={[0.13, 0.12, 0.14]}>
        <sphereGeometry args={[1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />
      </mesh>
      <mesh position={[0, 0.005, 0.02]} material={mat} scale={[0.155, 0.012, 0.17]}>
        <cylinderGeometry args={[1, 1, 1, 28]} />
      </mesh>
      <mesh position={[0, 0.12, 0]} rotation={[Math.PI / 2, 0, 0]} material={mat}>
        <capsuleGeometry args={[0.014, 0.17, 4, 8]} />
      </mesh>
      <mesh position={[0, 0.02, 0]} material={m.blackPlastic} scale={[0.115, 0.012, 0.125]}>
        <cylinderGeometry args={[1, 1, 1, 20, 1, true]} />
      </mesh>
    </group>
  );
}

function Thing({ t, m }: { t: SiteThing; m: Mats }) {
  switch (t.kind) {
    case 'bench': {
      // A low bench of slats on steel frames: its seat at the crew's sitting height (0.6 of a chair's).
      const H = 0.306;
      const frames = [-t.w / 2 + 0.18, 0, t.w / 2 - 0.18];
      return (
        <group>
          {[-0.14, 0, 0.14].map((z) => (
            <B key={z} s={[t.w, 0.035, 0.12]} p={[0, H - 0.018, z]} mat={m.wood} round />
          ))}
          {frames.map((x) => (
            <group key={x} position={[x, 0, 0]}>
              {[-0.17, 0.17].map((z) => (
                <B key={z} s={[0.04, H - 0.035, 0.04]} p={[0, (H - 0.035) / 2, z]} mat={m.darkSteel} />
              ))}
              <B s={[0.04, 0.04, 0.4]} p={[0, H - 0.055, 0]} mat={m.darkSteel} />
              <B s={[0.03, 0.03, 0.36]} p={[0, 0.08, 0]} mat={m.darkSteel} shadow={false} />
            </group>
          ))}
        </group>
      );
    }
    case 'workbench': {
      const H = 0.9;
      return (
        <group>
          {/* The frame and the thick wooden top. */}
          {[-1, 1].flatMap((sx) =>
            [-1, 1].map((sz) => <B key={`${sx}${sz}`} s={[0.05, H - 0.06, 0.05]} p={[sx * (t.w / 2 - 0.06), (H - 0.06) / 2, sz * (t.d / 2 - 0.06)]} mat={m.darkSteel} />),
          )}
          <B s={[t.w, 0.06, t.d]} p={[0, H - 0.03, 0]} mat={m.butcher} round />
          <B s={[t.w - 0.1, 0.025, t.d - 0.1]} p={[0, 0.2, 0]} mat={m.darkSteel} />
          {/* On the shelf below: parts bins and a carton. */}
          {[-0.7, -0.4, -0.1].map((x, i) => (
            <group key={x} position={[x, 0.215, 0.05]}>
              <B s={[0.26, 0.14, 0.34]} p={[0, 0.07, 0]} mat={i % 2 ? m.binRed : m.binBlue} round />
            </group>
          ))}
          <Carton s={[0.5, 0.36, 0.42]} p={[0.55, 0.215, 0]} m={m} n={1} r={0.08} />
          {/* On top: circuit boards with their chips, a soldering station, an oscilloscope, a meter, a screen, a lamp. */}
          {([[-0.85, 0.12, 0.2], [-0.62, 0.02, -0.15], [-0.78, -0.18, 0.55]] as const).map(([x, z, r], i) => (
            <group key={i} position={[x, H + 0.004, z]} rotation={[0, r, 0]}>
              <B s={[0.2, 0.006, 0.13]} p={[0, 0.003, 0]} mat={m.pcb} shadow={false} />
              {([[-0.05, -0.02], [0.03, 0.03], [0.06, -0.03]] as const).map(([cx, cz], k) => (
                <B key={k} s={[0.035, 0.01, 0.035]} p={[cx, 0.011, cz]} mat={m.chip} shadow={false} />
              ))}
            </group>
          ))}
          <group position={[-0.32, H, -0.12]}>
            <B s={[0.18, 0.1, 0.14]} p={[0, 0.05, 0]} mat={m.blue} round />
            <C rad={0.022} h={0.012} p={[0, 0.06, 0.072]} r={[Math.PI / 2, 0, 0]} mat={m.red} shadow={false} />
            <B s={[0.05, 0.02, 0.012]} p={[0.05, 0.075, 0.071]} mat={m.ledGreen} shadow={false} />
            {/* The iron in its coiled holder. */}
            <C rad={0.025} h={0.09} p={[0.15, 0.08, 0]} r={[0, 0, 0.5]} mat={m.steel} />
            <C rad={0.01} h={0.18} p={[0.17, 0.12, 0]} r={[0, 0, 0.8]} mat={m.blackPlastic} />
          </group>
          <group position={[0.18, H, -0.18]}>
            <B s={[0.38, 0.22, 0.26]} p={[0, 0.11, 0]} mat={m.greyPlastic} round />
            <mesh geometry={BOX} material={m.scope} position={[-0.05, 0.12, 0.131]} scale={[0.22, 0.15, 0.002]} />
            {[0, 1, 2].map((k) => (
              <C key={k} rad={0.014} h={0.012} p={[0.12, 0.17 - k * 0.05, 0.135]} r={[Math.PI / 2, 0, 0]} mat={m.chip} shadow={false} />
            ))}
            {/* Its probe lead to the boards. */}
            <C rad={0.004} h={0.6} p={[-0.35, 0.03, 0.2]} r={[0, 0, Math.PI / 2.2]} mat={m.cableBlack} shadow={false} />
          </group>
          <group position={[-0.05, H, 0.2]} rotation={[0, 0.3, 0]}>
            <B s={[0.085, 0.035, 0.16]} p={[0, 0.018, 0]} mat={m.yellow} round />
            <B s={[0.06, 0.002, 0.04]} p={[0, 0.037, 0.04]} mat={m.code} shadow={false} />
          </group>
          <group position={[0.75, H, -0.15]}>
            <B s={[0.16, 0.012, 0.12]} p={[0, 0.006, 0]} mat={m.darkSteel} />
            <B s={[0.03, 0.22, 0.02]} p={[0, 0.12, -0.02]} mat={m.darkSteel} />
            <B s={[0.5, 0.3, 0.025]} p={[0, 0.36, 0]} mat={m.blackPlastic} round />
            <mesh geometry={BOX} material={m.code} position={[0, 0.36, 0.0135]} scale={[0.46, 0.26, 0.002]} />
          </group>
          <group position={[0.45, H, 0.22]}>
            <C rad={0.06} h={0.02} p={[0, 0.01, 0]} mat={m.darkSteel} />
            <C rad={0.012} h={0.36} p={[0.06, 0.18, 0]} r={[0, 0, -0.35]} mat={m.darkSteel} />
            <C rad={0.012} h={0.3} p={[-0.02, 0.42, 0]} r={[0, 0, 1.0]} mat={m.darkSteel} />
            <mesh position={[-0.15, 0.46, 0]} rotation={[0, 0, 0.9]} material={m.darkSteel}>
              <coneGeometry args={[0.07, 0.11, 18, 1, true]} />
            </mesh>
            <C rad={0.05} h={0.005} p={[-0.17, 0.43, 0]} r={[0, 0, 0.9]} mat={m.lampGlow} shadow={false} />
          </group>
          {/* A reel of solder and a coil of wire. */}
          <C rad={0.04} h={0.035} p={[-0.2, H + 0.018, 0.25]} mat={m.galv} />
          <mesh position={[0.95, H + 0.02, 0.18]} rotation={[Math.PI / 2, 0, 0]} material={m.binRed}>
            <torusGeometry args={[0.07, 0.016, 8, 24]} />
          </mesh>
        </group>
      );
    }
    case 'pegboard': {
      const tool = (k: number) => (k % 2 ? m.red : m.yellow);
      return (
        <group position={[0, 1.52, 0]}>
          <B s={[t.w, 1.05, 0.02]} p={[0, 0, -0.01]} mat={m.peg} shadow={false} />
          <B s={[t.w + 0.04, 0.04, 0.04]} p={[0, 0.54, 0]} mat={m.darkSteel} shadow={false} />
          {/* Hammer, wrenches, screwdrivers, pliers, a saw, a tape measure, a coil of cable — each on its hooks. */}
          <group position={[-0.78, 0.05, 0.03]}>
            <B s={[0.03, 0.3, 0.025]} p={[0, -0.05, 0]} mat={m.wood} />
            <B s={[0.13, 0.04, 0.035]} p={[0, 0.11, 0]} mat={m.darkSteel} />
          </group>
          {[0, 1, 2].map((k) => (
            <group key={`w${k}`} position={[-0.55 + k * 0.08, 0.02, 0.025]}>
              <B s={[0.022, 0.2 + k * 0.05, 0.008]} p={[0, 0, 0]} mat={m.steel} />
              <mesh position={[0, 0.11 + k * 0.025, 0]} material={m.steel}>
                <torusGeometry args={[0.022, 0.008, 6, 12]} />
              </mesh>
            </group>
          ))}
          {[0, 1, 2, 3].map((k) => (
            <group key={`s${k}`} position={[-0.22 + k * 0.07, 0.02, 0.03]}>
              <C rad={0.016} h={0.1} p={[0, 0.06, 0]} mat={tool(k)} />
              <C rad={0.004} h={0.14} p={[0, -0.06, 0]} mat={m.steel} shadow={false} />
            </group>
          ))}
          <group position={[0.15, 0.02, 0.03]}>
            <B s={[0.022, 0.2, 0.01]} p={[-0.02, -0.02, 0]} r={[0, 0, 0.15]} mat={m.red} />
            <B s={[0.022, 0.2, 0.01]} p={[0.02, -0.02, 0]} r={[0, 0, -0.15]} mat={m.red} />
          </group>
          <group position={[0.5, -0.05, 0.025]}>
            <B s={[0.48, 0.14, 0.006]} p={[0, 0, 0]} mat={m.steel} />
            <B s={[0.1, 0.12, 0.03]} p={[0.28, 0.02, 0]} mat={m.red} round />
          </group>
          <C rad={0.045} h={0.035} p={[0.85, 0.15, 0.03]} r={[Math.PI / 2, 0, 0]} mat={m.yellow} />
          <mesh position={[0.85, -0.22, 0.03]} material={m.cable}>
            <torusGeometry args={[0.09, 0.014, 8, 26]} />
          </mesh>
        </group>
      );
    }
    case 'rack': {
      const H = 2.0;
      const levels = [0.08, 0.58, 1.08, 1.58, 1.98];
      const fill = (level: number) => {
        // What stands on each shelf: cartons, bins, boxes of computer parts, drives, a coil of cable — different per rack.
        const k = (level + t.n * 2) % 4;
        if (k === 0) return [<Carton key="a" s={[0.4, 0.32, 0.4]} p={[-0.34, 0, 0]} m={m} n={level} r={0.05} />, <Carton key="b" s={[0.5, 0.36, 0.42]} p={[0.25, 0, 0]} m={m} n={level + 1} r={-0.04} />];
        if (k === 1)
          // Two rows of small stacking bins, their open fronts dark.
          return [0, 1].flatMap((row) =>
            [-0.44, -0.22, 0, 0.22, 0.44].map((x, i) => (
              <group key={`${row}${x}`} position={[x, row * 0.13, 0.02]}>
                <B s={[0.19, 0.12, 0.34]} p={[0, 0.06, 0]} mat={(i + row) % 4 === 1 ? m.binRed : m.binBlue} round />
                <B s={[0.15, 0.05, 0.005]} p={[0, 0.085, 0.171]} mat={m.chip} shadow={false} />
              </group>
            )),
          );
        if (k === 2)
          return [
            ...[-0.38, -0.12].map((x, i) => (
              <group key={x} position={[x, 0, 0]}>
                <B s={[0.22, 0.3, 0.36]} p={[0, 0.15, 0]} mat={m.blackPlastic} round />
                <B s={[0.22, 0.04, 0.005]} p={[0, 0.22, 0.181]} mat={i ? m.ledGreen : m.red} shadow={false} />
              </group>
            )),
            <group key="d" position={[0.28, 0, 0]}>
              {[0, 1, 2, 3].map((j) => (
                <B key={j} s={[0.15, 0.03, 0.2]} p={[0, 0.016 + j * 0.032, 0]} mat={m.galv} />
              ))}
            </group>,
          ];
        return [
          // An extension cord coiled up: loops of orange cable, its plug hanging over the edge.
          ...[0, 1, 2].map((j) => (
            <mesh key={`c${j}`} position={[-0.3 + j * 0.012, 0.018 + j * 0.022, j * 0.01]} rotation={[Math.PI / 2, 0, j * 0.4]} material={m.cable}>
              <torusGeometry args={[0.14 - j * 0.006, 0.012, 6, 28]} />
            </mesh>
          )),
          <B key="plug" s={[0.04, 0.06, 0.03]} p={[-0.3, -0.03, 0.2]} mat={m.blackPlastic} shadow={false} />,
          <Carton key="e" s={[0.46, 0.3, 0.4]} p={[0.25, 0, 0]} m={m} n={level + 2} />,
        ];
      };
      return (
        <group>
          {[-1, 1].flatMap((sx) => [-1, 1].map((sz) => <B key={`${sx}${sz}`} s={[0.035, H, 0.035]} p={[sx * (t.w / 2 - 0.02), H / 2, sz * (t.d / 2 - 0.02)]} mat={m.galv} />))}
          {levels.map((y, i) => (
            <group key={y}>
              <B s={[t.w, 0.025, t.d]} p={[0, y, 0]} mat={m.galv} />
              {i < levels.length - 1 && <group position={[0, y + 0.013, 0]}>{fill(i)}</group>}
            </group>
          ))}
        </group>
      );
    }
    case 'pallet':
      // A wooden pallet with cartons of computers and parts stacked on it, a strap round the stack.
      return (
        <group>
          {[-0.5, 0, 0.5].map((x) => (
            <B key={`r${x}`} s={[0.1, 0.09, t.d]} p={[x, 0.045, 0]} mat={m.wood} shadow={false} />
          ))}
          {[-0.42, -0.21, 0, 0.21, 0.42].map((z) => (
            <B key={`s${z}`} s={[t.w, 0.025, 0.14]} p={[0, 0.102, z]} mat={m.wood} />
          ))}
          <Carton s={[0.56, 0.42, 0.46]} p={[-0.29, 0.115, -0.24]} m={m} n={0} />
          <Carton s={[0.56, 0.42, 0.46]} p={[0.29, 0.115, -0.24]} m={m} n={2} />
          <Carton s={[0.56, 0.42, 0.46]} p={[-0.29, 0.115, 0.24]} m={m} n={1} />
          <Carton s={[0.56, 0.42, 0.46]} p={[0.29, 0.115, 0.24]} m={m} n={3} />
          <Carton s={[0.6, 0.34, 0.5]} p={[-0.22, 0.535, 0.0]} m={m} n={2} r={0.06} />
          <Carton s={[0.42, 0.3, 0.38]} p={[0.32, 0.535, 0.05]} m={m} n={0} r={-0.1} />
          {/* A flat monitor box leaning on the stack. */}
          <B s={[0.7, 0.48, 0.1]} p={[0.05, 0.36, 0.53]} r={[-0.18, 0, 0]} mat={m.boxes[3]!} round />
          <B s={[1.13, 0.02, 0.006]} p={[0, 0.4, 0.465]} mat={m.blackPlastic} shadow={false} />
        </group>
      );
    case 'crates':
      return (
        <group>
          <Crate s={[0.62, 0.55, 0.62]} p={[-0.2, 0, 0.05]} m={m} face={m.crateParts} />
          <Crate s={[0.5, 0.45, 0.5]} p={[0.3, 0, -0.1]} m={m} face={m.crateFragile} r={0.12} />
          <Crate s={[0.48, 0.38, 0.48]} p={[-0.18, 0.55, 0.02]} m={m} face={m.crate} r={-0.1} />
          <group position={[-0.15, 0.93, 0.05]}>
            <Hat m={m} mat={m.white} />
          </group>
        </group>
      );
    case 'cartons':
      return (
        <group>
          <Carton s={[0.5, 0.4, 0.44]} p={[-0.27, 0, 0.05]} m={m} n={0} r={0.04} />
          <Carton s={[0.48, 0.38, 0.42]} p={[0.27, 0, -0.03]} m={m} n={2} r={-0.06} />
          <Carton s={[0.46, 0.34, 0.4]} p={[0.0, 0.4, 0.0]} m={m} n={1} r={0.1} />
          <Carton s={[0.36, 0.26, 0.3]} p={[0.05, 0.74, 0.02]} m={m} n={3} r={-0.15} />
        </group>
      );
    case 'cart':
      return (
        <group>
          {[0.18, 0.72].map((y) => (
            <B key={y} s={[t.w, 0.03, t.d]} p={[0, y, 0]} mat={m.darkSteel} />
          ))}
          {[-1, 1].flatMap((sx) => [-1, 1].map((sz) => <B key={`${sx}${sz}`} s={[0.03, 0.62, 0.03]} p={[sx * (t.w / 2 - 0.02), 0.43, sz * (t.d / 2 - 0.02)]} mat={m.darkSteel} />))}
          {[-1, 1].flatMap((sx) => [-1, 1].map((sz) => <C key={`w${sx}${sz}`} rad={0.045} h={0.03} p={[sx * (t.w / 2 - 0.05), 0.05, sz * (t.d / 2 - 0.05)]} r={[0, 0, Math.PI / 2]} mat={m.blackPlastic} />))}
          {/* The push handle: two uprights rising from the frame's corner posts, the bar across their tops. (It used to
              hang in the air beside the cart: its stubs did not reach the posts, which end at the top shelf.) */}
          {[-1, 1].map((sz) => (
            <B key={sz} s={[0.03, 0.26, 0.03]} p={[t.w / 2 - 0.02, 0.85, sz * (t.d / 2 - 0.02)]} mat={m.darkSteel} />
          ))}
          <C rad={0.016} h={t.d + 0.02} p={[t.w / 2 - 0.02, 0.98, 0]} r={[Math.PI / 2, 0, 0]} mat={m.steel} />
          <Tower p={[-0.25, 0.735, 0]} m={m} r={Math.PI / 2} n={0} />
          <Tower p={[0.2, 0.195, 0]} m={m} r={Math.PI / 2} n={1} />
          {/* A laptop, open, on the top shelf. */}
          <group position={[0.22, 0.735, 0.02]} rotation={[0, -0.3, 0]}>
            <B s={[0.34, 0.018, 0.24]} p={[0, 0.009, 0]} mat={m.greyPlastic} />
            <group position={[0, 0.018, -0.12]} rotation={[-0.35, 0, 0]}>
              <B s={[0.34, 0.22, 0.012]} p={[0, 0.11, 0]} mat={m.greyPlastic} />
              <mesh geometry={BOX} material={m.code} position={[0, 0.11, 0.0065]} scale={[0.3, 0.19, 0.001]} />
            </group>
          </group>
        </group>
      );
    case 'reel':
      return (
        <group position={[0, 0.3, 0]}>
          {[-0.17, 0.17].map((x) => (
            <C key={x} rad={0.3} h={0.04} p={[x, 0, 0]} r={[0, 0, Math.PI / 2]} mat={m.wood} />
          ))}
          <C rad={0.2} h={0.3} p={[0, 0, 0]} r={[0, 0, Math.PI / 2]} mat={m.cable} />
          <C rad={0.05} h={0.42} p={[0, 0, 0]} r={[0, 0, Math.PI / 2]} mat={m.darkSteel} shadow={false} />
        </group>
      );
    case 'toolbox': {
      // A rolling tool chest: a cabinet of drawers on castors, a top box with its lid, a handle along the side.
      const W = t.w;
      const D = t.d;
      const drawers = [0.2, 0.33, 0.44, 0.55, 0.66];
      return (
        <group>
          {[-1, 1].flatMap((sx) => [-1, 1].map((sz) => <C key={`w${sx}${sz}`} rad={0.035} h={0.03} p={[sx * (W / 2 - 0.06), 0.04, sz * (D / 2 - 0.06)]} r={[0, 0, Math.PI / 2]} mat={m.blackPlastic} shadow={false} />))}
          <B s={[W, 0.68, D]} p={[0, 0.42, 0]} mat={m.chestRed} round />
          {drawers.map((y) => (
            <group key={y}>
              <B s={[W - 0.06, 0.004, 0.004]} p={[0, y + 0.06, D / 2 + 0.002]} mat={m.darkSteel} shadow={false} />
              <B s={[W * 0.6, 0.016, 0.02]} p={[0, y + 0.015, D / 2 + 0.01]} mat={m.steel} shadow={false} />
            </group>
          ))}
          <B s={[W, 0.03, D]} p={[0, 0.775, 0]} mat={m.darkSteel} />
          <B s={[W - 0.02, 0.26, D - 0.06]} p={[0, 0.92, -0.02]} mat={m.chestRed} round />
          {[0.84, 0.92].map((y) => (
            <B key={y} s={[W * 0.55, 0.014, 0.02]} p={[0, y, D / 2 - 0.04]} mat={m.steel} shadow={false} />
          ))}
          <C rad={0.012} h={D - 0.06} p={[W / 2 + 0.04, 0.72, 0]} r={[Math.PI / 2, 0, 0]} mat={m.steel} shadow={false} />
          {/* On top: a drill and a tape measure. */}
          <group position={[-0.1, 1.05, 0]} rotation={[0, 0.5, 0]}>
            <B s={[0.05, 0.11, 0.05]} p={[0, 0.055, 0]} mat={m.yellow} round />
            <C rad={0.03} h={0.16} p={[0, 0.12, 0.06]} r={[Math.PI / 2, 0, 0]} mat={m.yellow} />
          </group>
          <C rad={0.04} h={0.035} p={[0.15, 1.068, 0.02]} mat={m.yellow} />
        </group>
      );
    }
    case 'tower':
      return <Tower p={[0, 0, 0]} m={m} n={t.n} />;
    case 'cones':
      return (
        <group>
          {[-0.12, 0.14].map((x, i) => (
            <group key={x} position={[x, 0, i ? 0.1 : -0.05]}>
              <B s={[0.3, 0.035, 0.3]} p={[0, 0.018, 0]} mat={m.blackPlastic} />
              <mesh position={[0, 0.26, 0]} material={m.orange} castShadow>
                <coneGeometry args={[0.13, 0.45, 20]} />
              </mesh>
              <C rad={0.078} h={0.07} p={[0, 0.27, 0]} mat={m.white} shadow={false} />
            </group>
          ))}
        </group>
      );
    case 'ladder': {
      // A step ladder standing open: two aluminium legs, treads on the front one, a tray at the top. (Not one leaning on
      // the wall: that stood over the walls when they are cut down for the view from above.)
      const H = 1.45;
      const spread = 0.28;
      return (
        <group>
          {[-1, 1].map((side) => (
            <group key={side} position={[0, 0, side * spread * 0.5]} rotation={[side * -0.19, 0, 0]}>
              {[-0.21, 0.21].map((x) => (
                <B key={x} s={[0.035, H, 0.06]} p={[x, H / 2, 0]} mat={m.galv} />
              ))}
              {side > 0 &&
                Array.from({ length: 4 }, (_x, i) => <B key={i} s={[0.42, 0.025, 0.1]} p={[0, 0.3 + i * 0.32, 0]} mat={m.galv} shadow={false} />)}
              {side < 0 && <B s={[0.42, 0.025, 0.03]} p={[0, 0.5, 0]} mat={m.galv} shadow={false} />}
            </group>
          ))}
          <B s={[0.5, 0.05, 0.3]} p={[0, H - 0.02, 0]} mat={m.orange} round />
          <C rad={0.03} h={0.1} p={[0.12, H + 0.05, 0]} mat={m.yellow} />
        </group>
      );
    }
    case 'hats':
      return (
        <group>
          <Crate s={[0.5, 0.42, 0.45]} p={[0, 0, 0]} m={m} face={m.crate} />
          <group position={[-0.08, 0.42, 0.02]}>
            <Hat m={m} mat={m.yellow} />
          </group>
          <group position={[0.12, 0.42, -0.05]} rotation={[0, 0.8, 0]}>
            <Hat m={m} mat={m.white} />
          </group>
          <group position={[0.02, 0.53, 0]} rotation={[0.1, 2, 0.08]}>
            <Hat m={m} mat={m.orange} />
          </group>
        </group>
      );
  }
}

// ───────────────────────────── the work board ─────────────────────────────

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, lines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let line = '';
  let used = 0;
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width <= width) {
      line = next;
      used++;
      continue;
    }
    if (out.length === lines - 1) break;
    if (line) out.push(line);
    line = w;
    used++;
  }
  if (line && out.length < lines) out.push(line);
  if (used < words.length || (out.length && ctx.measureText(out[out.length - 1]!).width > width)) {
    let last = out[out.length - 1] ?? '';
    while (last && ctx.measureText(`${last}…`).width > width) last = last.slice(0, -1);
    out[out.length - 1] = `${last}…`;
  }
  return out;
}

const SANS = 'Inter, "Helvetica Neue", Arial, sans-serif';
const MONO = 'ui-monospace, Menlo, monospace';

/** The board: what the Builder is doing (owners), or the plan of the office (everyone else). */
function useBoard(world: World, view: BuildersBoardView | null, w: number, h: number): THREE.Texture {
  const rooms = world.base.rooms;
  const desks = world.base.layout.desks;
  const planKey = JSON.stringify([rooms.map((r) => [r.x, r.z, r.w, r.d]), desks.length]);
  const viewKey = JSON.stringify(view);
  const tex = useMemo(() => {
    const px = 1600;
    return canvasTex(px, Math.round((px * h) / w), (ctx, W, H) => {
      // A dark board, the plan of the office behind everything.
      ctx.fillStyle = '#0f1d33';
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(120,170,255,0.07)';
      ctx.lineWidth = 1;
      for (let x = 0; x < W; x += 24) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, H);
        ctx.stroke();
      }
      for (let y = 0; y < H; y += 24) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }
      const b = world.base.bounds;
      const plan = view ? { x: W * 0.72, y: H * 0.7, w: W * 0.25, h: H * 0.26 } : { x: W * 0.05, y: H * 0.22, w: W * 0.58, h: H * 0.7 };
      const s = Math.min(plan.w / (b.maxX - b.minX), plan.h / (b.maxZ - b.minZ));
      const X = (x: number) => plan.x + (x - b.minX) * s;
      const Z = (z: number) => plan.y + (z - b.minZ) * s;
      ctx.strokeStyle = view ? 'rgba(160,200,255,0.5)' : 'rgba(190,215,255,0.9)';
      ctx.lineWidth = view ? 2 : 3;
      ctx.strokeRect(X(b.minX), Z(b.minZ), (b.maxX - b.minX) * s, (b.maxZ - b.minZ) * s);
      ctx.lineWidth = view ? 1.2 : 2;
      for (const r of rooms) if (!r.open || r.kind === 'open') ctx.strokeRect(X(r.x), Z(r.z), r.w * s, r.d * s);
      for (const d of desks) {
        ctx.save();
        ctx.translate(X(d.x), Z(d.z));
        ctx.rotate(-d.rot);
        ctx.strokeRect(-0.85 * s, -0.42 * s, 1.7 * s, 0.85 * s);
        ctx.restore();
      }
      // The header: yellow, a hazard edge, the room's word.
      ctx.fillStyle = '#f5b800';
      ctx.fillRect(0, 0, W, H * 0.13);
      ctx.fillStyle = '#121212';
      for (let x = -60; x < W; x += 60) {
        ctx.beginPath();
        ctx.moveTo(x, H * 0.13);
        ctx.lineTo(x + 30, H * 0.13);
        ctx.lineTo(x + 30 + H * 0.025, H * 0.155);
        ctx.lineTo(x + H * 0.025, H * 0.155);
        ctx.closePath();
        ctx.fill();
      }
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.font = `900 ${Math.round(H * 0.075)}px ${SANS}`;
      ctx.fillText(view ? 'NOW BUILDING' : 'BUILDERS · AT WORK', W * 0.03, H * 0.068);
      if (!view) {
        ctx.fillStyle = 'rgba(220,232,255,0.9)';
        ctx.font = `700 ${Math.round(H * 0.055)}px ${MONO}`;
        ctx.fillText('THE OFFICE · PLAN', W * 0.68, H * 0.3);
        ctx.font = `500 ${Math.round(H * 0.045)}px ${MONO}`;
        ['ROOMS ' + rooms.length, 'DESKS ' + desks.length, 'SCALE 1:100', 'REV. — IN PROGRESS'].forEach((l, i) => ctx.fillText(l, W * 0.68, H * (0.42 + i * 0.09)));
        return;
      }
      ctx.textAlign = 'right';
      ctx.font = `800 ${Math.round(H * 0.055)}px ${SANS}`;
      ctx.fillText(view.builder.toUpperCase(), W * 0.97, H * 0.068);
      ctx.textAlign = 'left';
      const left = W * 0.04;
      const col = W * 0.57;
      // Their state, a dot for whether their session runs.
      ctx.fillStyle = view.live ? '#7dffb8' : '#ff9b7a';
      ctx.beginPath();
      ctx.arc(left + H * 0.022, H * 0.255, H * 0.02, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 ${Math.round(H * 0.085)}px ${SANS}`;
      ctx.fillText(wrap(ctx, view.doing, col - left - H * 0.07, 1)[0] ?? '', left + H * 0.07, H * 0.255);
      // The task, when they have one in hand; then what they are at, in its own words.
      let y = H * 0.38;
      if (view.task) {
        ctx.fillStyle = '#f5b800';
        ctx.font = `700 ${Math.round(H * 0.048)}px ${MONO}`;
        ctx.fillText(view.task.key, left, y);
        y += H * 0.08;
        ctx.fillStyle = '#e8efff';
        ctx.font = `700 ${Math.round(H * 0.064)}px ${SANS}`;
        for (const l of wrap(ctx, view.task.title, col - left, 2)) {
          ctx.fillText(l, left, y);
          y += H * 0.08;
        }
        if (view.task.percent != null) {
          ctx.fillStyle = 'rgba(255,255,255,0.14)';
          ctx.fillRect(left, y - H * 0.01, col - left, H * 0.034);
          ctx.fillStyle = '#f5b800';
          ctx.fillRect(left, y - H * 0.01, ((col - left) * Math.max(0, Math.min(100, view.task.percent))) / 100, H * 0.034);
          y += H * 0.08;
        }
      }
      if (view.detail) {
        ctx.fillStyle = 'rgba(205,220,245,0.92)';
        ctx.font = `600 ${Math.round(H * 0.065)}px ${MONO}`;
        for (const l of wrap(ctx, view.detail, col - left, view.task ? 2 : 4)) {
          ctx.fillText(l, left, y);
          y += H * 0.085;
        }
      }
      // The crew out, and what each was sent to do.
      const cx = W * 0.63;
      ctx.fillStyle = '#f5b800';
      ctx.font = `800 ${Math.round(H * 0.065)}px ${SANS}`;
      ctx.fillText(view.crew.length ? `CREW OUT · ${view.crew.length}` : 'CREW ON THE BENCH', cx, H * 0.255);
      ctx.font = `600 ${Math.round(H * 0.056)}px ${SANS}`;
      view.crew.slice(0, 3).forEach((c, i) => {
        const yy = H * (0.36 + i * 0.085);
        ctx.fillStyle = '#f5b800';
        ctx.beginPath();
        ctx.arc(cx + H * 0.014, yy + H * 0.008, H * 0.014, Math.PI, 0);
        ctx.fill();
        ctx.fillStyle = '#e8efff';
        ctx.fillText(wrap(ctx, c, W * 0.32, 1)[0] ?? '', cx + H * 0.045, yy);
      });
      if (view.crew.length > 3) {
        ctx.fillStyle = 'rgba(200,215,240,0.8)';
        ctx.fillText(`and ${view.crew.length - 3} more`, cx + H * 0.045, H * (0.36 + 3 * 0.085));
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planKey, viewKey, w, h]);
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

/** A drawing on the Builder's desk: a sheet of blueprint paper with lines on it. */
function useSheet(): THREE.Texture {
  const tex = useMemo(
    () =>
      canvasTex(256, 180, (ctx) => {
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
      }),
    [],
  );
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

/**
 * The room lined with sheets of strand board to the height of a sheet, on the three walls that are not the door's, a
 * steel skirting at the floor, a steel angle along the top — a workshop's walls, not an office's white. Drawn with the
 * walls (`Environment.tsx`), so that it is cut down with them when the camera looks in from above.
 */
/** Where the lining stands off a wall: half the wall's thickness and a little. */
const LINING_OFF = 0.075;
const LINING_H = 2.44;

export function BuildersLining({ room }: { room: MemberRoom }) {
  const mats = useMemo(() => {
    // Oriented strand board: small flakes of wood in every direction on a sheet 1.22 m by 2.44 m, its edge and screws.
    const osb = canvasTex(512, 1024, (ctx, w, h) => {
      ctx.fillStyle = '#cfaa72';
      ctx.fillRect(0, 0, w, h);
      const r = rng(33);
      for (let i = 0; i < 9000; i++) {
        const tone = r();
        ctx.fillStyle = tone < 0.3 ? 'rgba(170,125,72,0.35)' : tone < 0.6 ? 'rgba(222,190,135,0.4)' : tone < 0.9 ? 'rgba(190,148,92,0.35)' : 'rgba(135,95,55,0.3)';
        ctx.save();
        ctx.translate(r() * w, r() * h);
        ctx.rotate(r() * Math.PI);
        ctx.fillRect(-3 - r() * 5, -1 - r() * 1.5, 6 + r() * 10, 2 + r() * 3);
        ctx.restore();
      }
      ctx.strokeStyle = 'rgba(80,52,25,0.45)';
      ctx.lineWidth = 3;
      ctx.strokeRect(1, 1, w - 2, h - 2);
      ctx.fillStyle = 'rgba(70,70,70,0.6)';
      for (let y = 40; y < h; y += 120) for (const x of [10, w - 10, w / 2]) ctx.fillRect(x - 2.5, y - 2.5, 5, 5);
    });
    return {
      osb,
      sheet: new THREE.MeshStandardMaterial({ map: osb, roughness: 0.85 }),
      skirt: new THREE.MeshStandardMaterial({ color: '#2e333b', roughness: 0.5, metalness: 0.55 }),
      angle: new THREE.MeshStandardMaterial({ color: '#c3c8cd', roughness: 0.5, metalness: 0.65 }),
    };
  }, []);
  useEffect(
    () => () => {
      mats.osb.dispose();
      mats.sheet.dispose();
      mats.skirt.dispose();
      mats.angle.dispose();
    },
    [mats],
  );
  if (room.locked) return null;
  const f = siteFrame(room);
  const runs: Array<{ a0: number; v0: number; a1: number; v1: number; inA: number; inV: number }> = [
    { a0: 0, v0: 0.05, a1: 0, v1: f.depth, inA: 1, inV: 0 },
    { a0: f.along, v0: 0.05, a1: f.along, v1: f.depth, inA: -1, inV: 0 },
    { a0: 0, v0: f.depth, a1: f.along, v1: f.depth, inA: 0, inV: -1 },
  ];
  return (
    <group>
      {runs.map((r, k) => {
        const len = Math.hypot(r.a1 - r.a0, r.v1 - r.v0);
        const sheets = Math.max(1, Math.round(len / 1.22));
        const sw = len / sheets;
        const [ax, az] = f.at(r.a0 + r.inA * LINING_OFF, r.v0 + r.inV * LINING_OFF);
        const [bx, bz] = f.at(r.a1 + r.inA * LINING_OFF, r.v1 + r.inV * LINING_OFF);
        // Along the wall is the group's x.
        const rot = Math.atan2(-(bz - az), bx - ax);
        return (
          <group key={k} position={[(ax + bx) / 2, 0, (az + bz) / 2]} rotation={[0, rot, 0]}>
            {Array.from({ length: sheets }, (_x, i) => (
              <mesh key={i} geometry={BOX} material={mats.sheet} position={[-len / 2 + sw * (i + 0.5), 0.1 + LINING_H / 2, 0]} scale={[sw - 0.006, LINING_H, 0.012]} receiveShadow />
            ))}
            <mesh geometry={BOX} material={mats.skirt} position={[0, 0.05, 0]} scale={[len, 0.1, 0.03]} />
            <mesh geometry={BOX} material={mats.angle} position={[0, 0.1 + LINING_H + 0.02, 0]} scale={[len, 0.04, 0.05]} />
          </group>
        );
      })}
    </group>
  );
}

/** A workshop lamp hanging on its cord: a green enamel shade, the bulb glowing under it. */
function Lamp({ x, z, m, drop = 0.75 }: { x: number; z: number; m: Mats; drop?: number }) {
  const y = 3 - drop;
  return (
    <group position={[x, 0, z]}>
      <C rad={0.006} h={drop} p={[0, 3 - drop / 2, 0]} mat={m.cableBlack} shadow={false} />
      <C rad={0.03} h={0.06} p={[0, y + 0.02, 0]} mat={m.darkSteel} shadow={false} />
      <mesh position={[0, y - 0.08, 0]} material={m.enamel}>
        <coneGeometry args={[0.24, 0.16, 24, 1, true]} />
      </mesh>
      <mesh position={[0, y - 0.13, 0]} material={m.bulb}>
        <sphereGeometry args={[0.055, 14, 10]} />
      </mesh>
    </group>
  );
}

export function BuildersSite({ room, world, board, quality, cutaway = false }: { room: MemberRoom; world: World; board: BuildersBoardView | null; quality: Quality; cutaway?: boolean }) {
  const tex = useTextures();
  const m = useMaterials(tex);
  const sheet = useSheet();
  const site = useMemo(() => siteLayout(room), [room.x, room.z, room.w, room.d, room.side]); // eslint-disable-line react-hooks/exhaustive-deps
  const boardTex = useBoard(world, room.closed ? null : board, site.board.w, site.board.h);
  const desks = useMemo(() => world.layout.desks.filter((d: Desk) => room.desks.includes(d.id)), [world.layout.desks, room.desks]);
  if (room.locked) return null;
  const b = site.board;
  return (
    <group>
      {/* The lamps hang from the ceiling: not when the walls are cut away and the ceiling is not drawn. */}
      {!cutaway && site.lamps.map(([x, z], i) => <Lamp key={`lamp${i}`} x={x} z={z} m={m} />)}
      {!cutaway && desks.map((d) => <Lamp key={`dl${d.id}`} x={d.x} z={d.z} m={m} drop={0.85} />)}
      {site.things.map((t, i) => (cutaway && t.kind === 'pegboard' ? null :
        <group key={`${t.kind}${i}`} position={[t.x, 0, t.z]} rotation={[0, t.rot, 0]}>
          <Thing t={t} m={m} />
        </group>
      ))}
      {/* The work board on the wall above the crew's bench. */}
      <group position={[b.x, b.y, b.z]} rotation={[0, b.rot, 0]}>
        <mesh position={[0, 0, 0.012]} castShadow={quality !== 'low'}>
          <boxGeometry args={[b.w + 0.1, b.h + 0.1, 0.04]} />
          <meshStandardMaterial color="#1b1f26" roughness={0.4} metalness={0.4} />
        </mesh>
        <mesh position={[0, 0, 0.033]}>
          <planeGeometry args={[b.w, b.h]} />
          <meshBasicMaterial map={boardTex} toneMapped={false} />
        </mesh>
      </group>
      {/* A drawing on the Builder's desk, on its mat, by the keyboard. */}
      {desks.map((d) => (
        <group key={d.id} position={[d.x, 0, d.z]} rotation={[0, d.rot, 0]}>
          <mesh position={[0.26, DESK_TOP + 0.0075, -0.19]} rotation={[-Math.PI / 2, 0, 0.14]}>
            <planeGeometry args={[0.44, 0.3]} />
            <meshStandardMaterial map={sheet} roughness={0.8} {...ON_SURFACE} />
          </mesh>
        </group>
      ))}
    </group>
  );
}
