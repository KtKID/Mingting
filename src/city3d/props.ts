import * as THREE from "three";
import type { ScenePalette } from "./materials";
import { mulberry32 } from "./materials";
import { box, cyl, cone, put, beam, disposeGeometries } from "./geometry";
import { MODULE } from "./building";

/** 轻量古装人物：统一头身比例，站姿，可换服色，挂提篮/挑担等道具 */
export interface Citizen {
  group: THREE.Group;
  base: THREE.Vector3;
  phase: number;
  speed: number;
  path: "road" | "bridge" | "gate";
  action: "walk" | "basket" | "carry" | "cart" | "talk";
}

const CLOTHES = [0x6b7f63, 0x8a6a4e, 0x5c6f86, 0x8d5a4c, 0x77705c, 0x4f6b6a, 0x9a8160];
const SKIN = 0xe4c4a0;

export function buildCitizen(seed: number, palette: ScenePalette): Citizen {
  const rnd = mulberry32(seed);
  const g = new THREE.Group();
  const h = MODULE.personH;                 // 统一身高，与门高成比例
  const clothMat = new THREE.MeshStandardMaterial({
    color: CLOTHES[Math.floor(rnd() * CLOTHES.length)], roughness: 0.95,
  });
  const skinMat = new THREE.MeshStandardMaterial({ color: SKIN, roughness: 0.95 });
  // 躯干（长袍）
  put(g, cyl(0.16, 0.24, h * 0.5, 7), clothMat, 0, h * 0.42, 0);
  // 头
  put(g, new THREE.SphereGeometry(0.15, 8, 7), skinMat, 0, h * 0.82, 0);
  // 发髻
  put(g, new THREE.SphereGeometry(0.09, 7, 6), new THREE.MeshStandardMaterial({ color: 0x2b2320, roughness: 1 }),
    0, h * 0.93, -0.02);
  // 手臂
  for (const s of [-1, 1])
    put(g, cyl(0.055, 0.055, h * 0.34, 6), clothMat, s * 0.24, h * 0.5, 0).rotation.z = s * 0.16;
  // 腿
  for (const s of [-1, 1])
    put(g, cyl(0.06, 0.06, h * 0.32, 6), new THREE.MeshStandardMaterial({ color: 0x3b3630, roughness: 1 }),
      s * 0.08, h * 0.16, 0);

  const action: Citizen["action"] = (["walk", "walk", "basket", "carry", "cart", "talk"] as const)[
    Math.floor(rnd() * 6)
  ];
  if (action === "basket") {
    // 提篮
    put(g, cyl(0.13, 0.1, 0.16, 8), palette.wood, 0.34, h * 0.3, 0.05);
  } else if (action === "carry") {
    // 挑担：横杆 + 两端筐
    put(g, box(1.1, 0.05, 0.05), palette.wood, 0, h * 0.62, 0);
    for (const s of [-1, 1]) put(g, cyl(0.14, 0.11, 0.2, 7), palette.wood, s * 0.5, h * 0.45, 0);
  } else if (action === "cart") {
    // 手推车
    put(g, box(0.7, 0.08, 0.5), palette.wood, 0.0, h * 0.34, 0.4);
    for (const s of [-1, 1]) put(g, cyl(0.16, 0.16, 0.08, 10), palette.stoneDark, s * 0.3, 0.18, 0.5).rotation.z = Math.PI / 2;
  }

  const path: Citizen["path"] = (["road", "road", "bridge", "gate"] as const)[Math.floor(rnd() * 4)];
  return {
    group: g,
    base: new THREE.Vector3(),
    phase: rnd() * Math.PI * 2,
    speed: 0.35 + rnd() * 0.5,
    path,
    action,
  };
}

/** 柳树：垂枝用几段细圆柱近似，风格与建筑一致 */
export function buildWillow(seed: number, palette: ScenePalette): THREE.Group {
  const rnd = mulberry32(seed);
  const g = new THREE.Group();
  put(g, cyl(0.16, 0.28, 2.6, 7), palette.bark, 0, 1.3, 0);
  // 树冠团块
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + rnd();
    const r = 0.9 + rnd() * 0.5;
    put(g, new THREE.SphereGeometry(r, 8, 6), i % 2 ? palette.foliage : palette.foliageLight,
      Math.cos(a) * 0.7, 3.0 + rnd() * 0.4, Math.sin(a) * 0.7);
  }
  // 垂枝
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const r = 1.3 + rnd() * 0.4;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    beam(g, palette.foliage, [x * 0.5, 3.2, z * 0.5], [x, 1.1 + rnd() * 0.6, z], 0.045);
  }
  return g;
}

/** 松树/院树 */
export function buildTree(seed: number, palette: ScenePalette): THREE.Group {
  const rnd = mulberry32(seed);
  const g = new THREE.Group();
  put(g, cyl(0.12, 0.2, 1.5, 6), palette.bark, 0, 0.75, 0);
  for (let i = 0; i < 3; i++) {
    put(g, cone(1.0 - i * 0.22, 1.5, 7), palette.foliage, 0, 1.6 + i * 0.75, 0);
  }
  return g;
}

/** 石拱桥：跨河，带栏杆 */
export function buildBridge(len: number, width: number, palette: ScenePalette): THREE.Group {
  const g = new THREE.Group();
  const R = len / 2;
  // 拱券：沿 X 轴排布楔形石，形成半圆拱
  const segs = 16;
  for (let i = 0; i < segs; i++) {
    const a0 = Math.PI * (i / segs);
    const a1 = Math.PI * ((i + 1) / segs);
    const x = -Math.cos((a0 + a1) / 2) * R;
    const y = Math.sin((a0 + a1) / 2) * R * 0.55;
    const stone = put(g, box(len / segs + 0.05, 0.32, width), palette.stoneDark, x, y + 0.3, 0);
    stone.rotation.z = -(a1 - a0) * 0.5;
  }
  // 桥面
  const deck = put(g, box(len, 0.3, width), palette.stone, 0, R * 0.55 + 0.55, 0);
  deck.castShadow = true;
  // 栏杆
  for (const s of [-1, 1]) {
    for (let i = 0; i <= 8; i++) {
      const x = -len / 2 + (len * i) / 8;
      put(g, box(0.12, 0.55, 0.12), palette.stone, x, R * 0.55 + 0.9, s * (width / 2 - 0.1));
    }
    put(g, box(len, 0.1, 0.14), palette.stoneDark, 0, R * 0.55 + 1.15, s * (width / 2 - 0.1));
  }
  return g;
}

/** 摊位：木架 + 布篷 */
export function buildStall(seed: number, palette: ScenePalette): THREE.Group {
  const g = new THREE.Group();
  const rnd = mulberry32(seed);
  const cloth = new THREE.MeshStandardMaterial({
    color: [0x9c4f3a, 0x6d7a56, 0x8a7547][Math.floor(rnd() * 3)], roughness: 1, side: THREE.DoubleSide,
  });
  for (const sx of [-1, 1]) for (const sz of [-1, 1])
    put(g, box(0.08, 1.7, 0.08), palette.wood, sx * 0.85, 0.85, sz * 0.55);
  put(g, box(1.9, 0.1, 1.3), palette.wood, 0, 0.8, 0);
  // 篷顶（斜面）
  const roof = put(g, box(2.2, 0.06, 1.6), cloth, 0, 1.75, 0);
  roof.rotation.z = 0.12;
  // 货物
  for (let i = 0; i < 4; i++)
    put(g, new THREE.SphereGeometry(0.12, 7, 6), palette.foliageLight, -0.6 + i * 0.4, 0.98, 0);
  return g;
}

/** 小木船 */
export function buildBoat(seed: number, palette: ScenePalette): THREE.Group {
  const g = new THREE.Group();
  put(g, box(2.4, 0.28, 0.9), palette.wood, 0, 0.2, 0);
  put(g, box(1.9, 0.12, 0.75), palette.woodDark, 0, 0.38, 0);
  // 船篷
  put(g, new THREE.CylinderGeometry(0.45, 0.45, 1.0, 10, 1, false, 0, Math.PI), palette.stone,
    -0.3, 0.44, 0).rotation.z = Math.PI / 2;
  // 桨
  put(g, box(1.6, 0.05, 0.05), palette.wood, 0.3, 0.55, 0.5).rotation.y = 0.4;
  return g;
}

/** 城墙：带垛口与城门 */
export function buildWall(len: number, palette: ScenePalette): THREE.Group {
  const g = new THREE.Group();
  put(g, box(len, 3.0, 1.4), palette.stoneDark, 0, 1.5, 0);
  put(g, box(len + 0.2, 0.3, 1.7), palette.stone, 0, 3.15, 0);
  const n = Math.floor(len / 1.6);
  for (let i = 0; i <= n; i++) {
    const x = -len / 2 + (len * i) / n;
    put(g, box(0.9, 0.7, 1.7), palette.stone, x, 3.6, 0);
  }
  return g;
}

/** 城门楼（公共厅堂/军机阁的简化）：城台 + 楼身 + 屋顶 */
export function buildGateTower(palette: ScenePalette, roofMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  put(g, box(10, 3.2, 5), palette.stoneDark, 0, 1.6, 0);
  // 门洞（用深色面片示意）
  put(g, box(2.6, 2.6, 0.1), new THREE.MeshStandardMaterial({ color: 0x2a2622, roughness: 1 }), 0, 1.3, 2.55, false);
  put(g, box(8.5, 2.8, 4), palette.wall, 0, 4.6, 0);
  for (const s of [-1, 1]) put(g, cyl(0.18, 0.18, 2.8, 8), palette.wood, s * 3.6, 4.6, 2.1);
  // 平座栏杆
  for (const s of [-1, 1]) put(g, box(9, 0.12, 0.12), palette.wood, 0, 3.35, s * 2.55);
  // 屋顶（用简化庑殿轮廓）
  const a = 5.6, b = 3.2, H = 1.9;
  const seg = 20;
  const P: number[] = [], I: number[] = [];
  for (let j = 0; j <= seg; j++) for (let i = 0; i <= seg; i++) {
    const x = -a + (2 * a * i) / seg, z = -b + (2 * b * j) / seg;
    const t = Math.min(1, Math.max(Math.abs(z) / b, Math.max(0, Math.abs(x) - a * 0.5) / (a * 0.5)));
    P.push(x, H * Math.pow(1 - t, 1.4) + 0.12 * Math.pow((Math.abs(x) / a) * (Math.abs(z) / b), 3), z);
  }
  const id = (i: number, j: number) => j * (seg + 1) + i;
  for (let j = 0; j < seg; j++) for (let i = 0; i < seg; i++) {
    const p = id(i, j), q = id(i + 1, j), r = id(i, j + 1), s = id(i + 1, j + 1);
    I.push(p, r, q, q, r, s);
  }
  const rg = new THREE.BufferGeometry();
  rg.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  rg.setIndex(I);
  rg.computeVertexNormals();
  put(g, rg, roofMat, 0, 6.0, 0);
  put(g, box(a, 0.22, 0.26), roofMat, 0, 6.0 + H + 0.06, 0);
  return g;
}

/** 灯笼串（实例化用；返回单个灯笼几何与材质由调用方合批） */
export function lanternGeo(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(0.24, 8, 7);
  g.scale(1, 1.25, 1);
  return g;
}

export function disposeProps(root: THREE.Object3D): void {
  disposeGeometries(root);
  root.traverse((o) => {
    const m = (o as THREE.Mesh).material;
    if (Array.isArray(m)) m.forEach((x) => x.dispose());
    else if (m) m.dispose();
  });
}
