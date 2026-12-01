import * as THREE from "three";
import type { DreamPalette } from "../palette";
import type { RoofStyle } from "./types";

/* ==================== 几何基础 ==================== */
export function put(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material,
  x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}
export const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
export const cyl = (rt: number, rb: number, h: number, seg = 12) => new THREE.CylinderGeometry(rt, rb, h, seg);
export function beam(parent: THREE.Object3D, mat: THREE.Material,
  a: [number, number, number], b: [number, number, number], r: number): THREE.Mesh {
  const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b);
  const dir = vb.clone().sub(va), len = dir.length();
  const m = put(parent, cyl(r, r, len, 6), mat);
  m.position.copy(va.add(vb).multiplyScalar(0.5));
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return m;
}

/* ==================== 举折屋面（带翼角起翘、瓦楞顶点色） ==================== */

/**
 * 屋面高度场。rx 为脊长半宽（庑殿 0.42、歇山 0.62、悬山 0.95）；
 * L 为翼角起翘量；举折用幂曲线，檐口更陡、近脊更缓，接近《营造法式》。
 */
function roofH(x: number, z: number, a: number, b: number, H: number, L: number, rx: number, rise: number): number {
  const ax = Math.abs(x), az = Math.abs(z);
  const over = Math.max(0, ax - rx);
  const edge = rx < a * 0.9 ? b * (1 - 0.34 * over / Math.max(a - rx, 1e-3)) : b;
  const t = Math.min(1, az / Math.max(edge, 1e-3));
  const u = ax / a, v = az / b;
  return H * Math.pow(Math.max(0, 1 - t), rise) + L * Math.pow(u * v, 3.2);
}

export function roofGeo(a: number, b: number, H: number, L: number, rx: number,
  pitch: number, rise: number, mat: THREE.Material): THREE.BufferGeometry {
  const nx = Math.max(90, Math.min(210, Math.round((a * 2) / pitch * 2.6)));
  const ny = 30;
  const P: number[] = [], I: number[] = [], C: number[] = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const x = -a + (2 * a * i) / nx, z = -b + (2 * b * j) / ny;
    P.push(x, roofH(x, z, a, b, H, L, rx, rise), z);
    const s = 0.82 + 0.18 * Math.cos((x / pitch) * Math.PI * 2);
    C.push(s, s, s * 1.01);
  }
  const id = (i: number, j: number) => j * (nx + 1) + i;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const p = id(i, j), q = id(i + 1, j), r = id(i, j + 1), s = id(i + 1, j + 1);
    I.push(p, r, q, q, r, s);
  }
  // 檐板厚度
  const border: number[] = [];
  for (let i = 0; i <= nx; i++) border.push(id(i, 0));
  for (let j = 1; j <= ny; j++) border.push(id(nx, j));
  for (let i = nx - 1; i >= 0; i--) border.push(id(i, ny));
  for (let j = ny - 1; j >= 1; j--) border.push(id(0, j));
  const drop = 0.32;
  for (let k = 0; k < border.length; k++) {
    const p = border[k], q = border[(k + 1) % border.length], n = P.length / 3;
    P.push(P[p * 3], P[p * 3 + 1], P[p * 3 + 2], P[q * 3], P[q * 3 + 1], P[q * 3 + 2]);
    P.push(P[p * 3], P[p * 3 + 1] - drop, P[p * 3 + 2], P[q * 3], P[q * 3 + 1] - drop, P[q * 3 + 2]);
    C.push(...[0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.45, 0.45, 0.45, 0.45, 0.45, 0.45]);
    I.push(n, n + 2, n + 1, n + 1, n + 2, n + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(C, 3));
  g.setIndex(I);
  g.computeVertexNormals();
  return g;
}

/** 沿屋面贴合的脊线 */
function ridge(parent: THREE.Object3D, mat: THREE.Material, a: number, b: number, H: number,
  L: number, rx: number, rise: number, ya: number, sx: number, sz: number, r: number): void {
  const N = 10;
  let prev: [number, number, number] | null = null;
  for (let i = 0; i <= N; i++) {
    const x = rx + ((a - rx) * i) / N, z = (b * i) / N;
    const y = ya + roofH(x, z, a, b, H, L, rx, rise) + 0.16;
    const cur: [number, number, number] = [sx * x, y, sz * z];
    if (prev) beam(parent, mat, prev, cur, r);
    prev = cur;
  }
}

/** 鸱吻：屋脊两端的兽形构件（简化为翘尾块） */
function chiwen(parent: THREE.Object3D, P: DreamPalette, x: number, y: number, s: number, scale = 1): void {
  const g = new THREE.Group();
  put(g, box(0.5 * scale, 0.85 * scale, 0.42 * scale), P.ridge, 0, 0.42 * scale, 0);
  const tail = put(g, cyl(0.06 * scale, 0.26 * scale, 0.8 * scale, 6), P.ridge, s * 0.16 * scale, 1.02 * scale, 0);
  tail.rotation.z = -s * 0.5;
  const fin = put(g, box(0.14 * scale, 0.44 * scale, 0.5 * scale), P.ridge, -s * 0.3 * scale, 0.72 * scale, 0);
  fin.rotation.z = s * 0.35;
  put(g, box(0.1 * scale, 0.1 * scale, 0.46 * scale), P.gold, 0, 0.2 * scale, 0);
  g.position.set(x, y, 0);
  parent.add(g);
}

/** 斗拱一跳：坐斗 + 拱 + 升，逐层出跳 */
export function dougongTier(parent: THREE.Object3D, P: DreamPalette, x: number, y: number, z: number,
  layer: number, scale: number): void {
  const s = scale;
  put(parent, box(0.62 * s, 0.28 * s, 0.62 * s), P.bracket, x, y, z);           // 坐斗
  const out = (0.9 + layer * 0.55) * s;
  put(parent, box(out * 2, 0.16 * s, 0.22 * s), layer % 2 ? P.bracketBlue : P.bracket,
    x, y + 0.24 * s, z);                                                          // 横拱
  put(parent, box(0.2 * s, 0.16 * s, out * 1.55), P.bracket, x, y + 0.24 * s, z); // 华拱
  for (const dx of [-1, 1]) put(parent, box(0.2 * s, 0.16 * s, 0.2 * s), P.gold,
    x + dx * out, y + 0.38 * s, z);                                               // 升
}

/** 一圈斗拱（沿檐下布置） */
export function dougongRing(parent: THREE.Object3D, P: DreamPalette, W: number, D: number,
  y: number, tiersN: number, scale: number): void {
  const nx = Math.max(3, Math.round(W / (2.6 * scale)));
  const nz = Math.max(2, Math.round(D / (2.6 * scale)));
  for (let l = 0; l < tiersN; l++) {
    const yy = y + l * 0.46 * scale;
    const inset = l * 0.18 * scale;
    for (let i = 0; i <= nx; i++) {
      const x = -W / 2 + (W * i) / nx;
      dougongTier(parent, P, x, yy, D / 2 - inset, l, scale * 0.92);
      dougongTier(parent, P, x, yy, -D / 2 + inset, l, scale * 0.92);
    }
    for (let i = 1; i < nz; i++) {
      const z = -D / 2 + (D * i) / nz;
      dougongTier(parent, P, W / 2 - inset, yy, z, l, scale * 0.82);
      dougongTier(parent, P, -W / 2 + inset, yy, z, l, scale * 0.82);
    }
  }
}

/** 须弥座：多层叠涩 + 束腰 + 勾栏望柱，可指定层数 */
export function xumizuo(parent: THREE.Object3D, P: DreamPalette, W: number, D: number,
  levels: number, yBase: number): number {
  let y = yBase;
  for (let k = 0; k < levels; k++) {
    const shrink = k * 0.9;
    const w = W + 3.2 - shrink * 2, d = D + 3.2 - shrink * 2;
    put(parent, box(w, 0.5, d), P.stone, 0, y + 0.25, 0);              // 下枋
    put(parent, box(w - 0.5, 0.34, d - 0.5), P.stoneDark, 0, y + 0.67, 0); // 下枭
    put(parent, box(w - 1.1, 0.72, d - 1.1), P.stone, 0, y + 1.2, 0);   // 束腰
    for (let i = 0; i < Math.round(w / 2); i++) {
      const xx = -w / 2 + 1 + (i * (w - 2)) / Math.max(1, Math.round(w / 2) - 1);
      put(parent, box(0.42, 0.42, 0.22), P.stoneDark, xx, y + 1.2, d / 2 - 0.55);
    }
    put(parent, box(w - 0.5, 0.3, d - 0.5), P.stoneDark, 0, y + 1.71, 0);
    put(parent, box(w - 0.1, 0.28, d - 0.1), P.stone, 0, y + 2.0, 0);   // 上枋
    // 勾栏望柱
    const railY = y + 2.14;
    const posts = Math.max(4, Math.round(w / 3.4));
    for (let i = 0; i <= posts; i++) {
      const xx = -w / 2 + (w * i) / posts;
      put(parent, box(0.22, 0.85, 0.22), P.stone, xx, railY + 0.42, d / 2 - 0.3);
      put(parent, box(0.22, 0.85, 0.22), P.stone, xx, railY + 0.42, -d / 2 + 0.3);
      if (i < posts) {
        const xm = xx + w / posts / 2;
        put(parent, box(w / posts - 0.3, 0.5, 0.14), P.stone, xm, railY + 0.42, d / 2 - 0.3);
        put(parent, box(w / posts - 0.3, 0.5, 0.14), P.stone, xm, railY + 0.42, -d / 2 + 0.3);
      }
    }
    y += 2.3;
  }
  // 踏道（御路石阶）
  const steps = levels * 9;
  const totalRise = y - yBase;
  for (let i = 0; i < steps; i++) {
    const top = ((i + 1) * totalRise) / steps;
    const z = D / 2 + 2.4 + (steps - i) * 0.62;
    put(parent, box(5.2, top, 0.62), P.stone, 0, top / 2, z);
  }
  // 御路丹陛石
  put(parent, box(2.6, 0.06, steps * 0.62), P.stoneDark, 0, totalRise + 0.03, D / 2 + 2.4 + (steps * 0.62) / 2);
  return y;
}

/** 一个屋顶（含正脊、戗脊、鸱吻、檐角） */
export function addRoof(parent: THREE.Object3D, P: DreamPalette, W: number, D: number, y: number,
  style: RoofStyle, scale: number, tiers: number): number {
  const rxRatio = style === "wudian" ? 0.42 : style === "xieshan" ? 0.62 : 0.96;
  const a = W / 2 + 2.2 * scale, b = D / 2 + 2.2 * scale;
  const H = b * (0.52 + tiers * 0.02);
  const L = Math.min(a, b) * 0.2;
  const rx = a * rxRatio;
  const rise = 1.5;
  const mat = scale > 1.1 ? P.jade : P.roofGray;
  put(parent, roofGeo(a, b, H, L, rx, 0.62, rise, mat), mat, 0, y, 0);
  // 正脊
  const ridgeLen = rx * 2 + 0.6;
  put(parent, box(ridgeLen, 0.4, 0.5), P.ridge, 0, y + H + 0.2, 0);
  put(parent, box(ridgeLen, 0.12, 0.66), P.gold, 0, y + H + 0.44, 0);
  for (const s of [-1, 1]) chiwen(parent, P, s * (ridgeLen / 2 - 0.1), y + H + 0.35, s, scale);
  // 戗脊 / 垂脊
  if (style === "wudian" || style === "xieshan") {
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      ridge(parent, P.ridge, a, b, H, L, rx, rise, y, sx, sz, 0.16 * scale);
  }
  // 檐角套兽
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const cx = sx * (a - 0.3), cz = sz * (b - 0.3);
    const cy = y + roofH(a - 0.3, b - 0.3, a, b, H, L, rx, rise);
    const horn = put(parent, cyl(0.02, 0.2, 0.7, 5), P.gold, cx, cy + 0.28, cz);
    horn.rotation.z = sx * 0.55;
  }
  return y + H;
}
