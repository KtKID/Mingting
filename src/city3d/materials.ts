import * as THREE from "three";

/** 确定性伪随机：同一 seed 每次加载得到相同色差与装饰 */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 在基色上叠一点确定性色差，幅度控制在 ±6%，避免花哨 */
function jitter(hex: number, rnd: () => number, amt = 0.06): number {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(
    hsl.h,
    THREE.MathUtils.clamp(hsl.s + (rnd() - 0.5) * amt, 0, 1),
    THREE.MathUtils.clamp(hsl.l + (rnd() - 0.5) * amt, 0, 1),
  );
  return c.getHex();
}

export interface Palette {
  stone: THREE.MeshStandardMaterial;
  stoneDark: THREE.MeshStandardMaterial;
  wall: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  woodDark: THREE.MeshStandardMaterial;
  door: THREE.MeshStandardMaterial;
  window: THREE.MeshStandardMaterial;
  dougong: THREE.MeshStandardMaterial;
  dougongDark: THREE.MeshStandardMaterial;
  roof: THREE.MeshStandardMaterial;
  ridge: THREE.MeshStandardMaterial;
  ridgeGold: THREE.MeshStandardMaterial;
  /** 信号通道：窗灯，独立于风格材质，切风格时不丢失 */
  glow: THREE.MeshStandardMaterial;
  lantern: THREE.MeshStandardMaterial;
  foliage: THREE.MeshStandardMaterial;
  dispose(): void;
}

const mat = (color: number, rough = 0.9, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0, ...extra });

/**
 * 建筑语义材质表。seed 相同则色差一致；风格切换只需替换本表，
 * 而 glow / lantern 作为信号通道保留。
 */
export function makePalette(seed: number): Palette {
  const rnd = mulberry32(seed);
  const list: THREE.MeshStandardMaterial[] = [];
  const add = (m: THREE.MeshStandardMaterial) => (list.push(m), m);

  const palette: Palette = {
    stone: add(mat(jitter(0xc9c2b2, rnd))),
    stoneDark: add(mat(jitter(0xa79c8a, rnd))),
    wall: add(mat(jitter(0xe9dfc9, rnd))),
    wood: add(mat(jitter(0x9d5334, rnd, 0.05))),
    woodDark: add(mat(jitter(0x6f3826, rnd, 0.05))),
    door: add(mat(jitter(0x533527, rnd))),
    window: add(mat(jitter(0x6d4a2e, rnd))),
    dougong: add(mat(jitter(0x8c5334, rnd, 0.05))),
    dougongDark: add(mat(jitter(0x5f3823, rnd, 0.05))),
    // 瓦用顶点色做明暗瓦楞，材质本身偏深灰
    roof: add(mat(0x44484e, 0.82, {
      vertexColors: true,
      side: THREE.DoubleSide,
    })),
    ridge: add(mat(0x30343a, 0.8)),
    ridgeGold: add(mat(0xb99a52, 0.55, { metalness: 0.25 })),
    glow: add(mat(0x7a5436, 0.85, { emissive: 0xffb34a, emissiveIntensity: 0 })),
    lantern: add(mat(0xc0391f, 0.7, { emissive: 0xff4a1e, emissiveIntensity: 0.15 })),
    foliage: add(mat(0x5e7a58, 1)),
    dispose() {
      for (const m of list) m.dispose();
    },
  };
  return palette;
}

/** 全局场景材质（地面、街道、水、植被、人物），不随建筑 seed 变化 */
export interface ScenePalette {
  ground: THREE.MeshStandardMaterial;
  street: THREE.MeshStandardMaterial;
  plaza: THREE.MeshStandardMaterial;
  water: THREE.MeshStandardMaterial;
  bank: THREE.MeshStandardMaterial;
  foliage: THREE.MeshStandardMaterial;
  foliageLight: THREE.MeshStandardMaterial;
  bark: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  woodDark: THREE.MeshStandardMaterial;
  stone: THREE.MeshStandardMaterial;
  stoneDark: THREE.MeshStandardMaterial;
  wall: THREE.MeshStandardMaterial;
  roof: THREE.MeshStandardMaterial;
  red: THREE.MeshStandardMaterial;
  glow: THREE.MeshStandardMaterial;
  dispose(): void;
}

export function makeScenePalette(): ScenePalette {
  const list: THREE.MeshStandardMaterial[] = [];
  const add = (m: THREE.MeshStandardMaterial) => (list.push(m), m);
  const p: ScenePalette = {
    ground: add(mat(0xb9c4a2, 1)),
    street: add(mat(0xa9a599, 1)),
    plaza: add(mat(0xbfb9a8, 1)),
    water: add(mat(0x4d7f80, 0.35, { metalness: 0.15, transparent: true, opacity: 0.92 })),
    bank: add(mat(0x9c9685, 1)),
    foliage: add(mat(0x5c7a5a, 1)),
    foliageLight: add(mat(0x86a071, 1)),
    bark: add(mat(0x6d5138, 1)),
    wood: add(mat(0x8f5233, 0.92)),
    woodDark: add(mat(0x5c3524, 0.95)),
    stone: add(mat(0xc7c0ae, 1)),
    stoneDark: add(mat(0x9f9582, 1)),
    wall: add(mat(0xe4dbc6, 1)),
    roof: add(mat(0x44484d, 0.85, { side: THREE.DoubleSide })),
    red: add(mat(0xaa3d29, 0.8)),
    glow: add(mat(0x7a5436, 0.85, { emissive: 0xffb34a, emissiveIntensity: 0 })),
    dispose() {
      for (const m of list) m.dispose();
    },
  };
  return p;
}
