import * as THREE from "three";

/** 理想都城调色板：青瓦、朱墙、金饰、碧水。全部哑光偏质感，克制但层次丰富。 */
const mat = (color: number, rough = 0.85, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0, ...extra });

export interface DreamPalette {
  // 建筑
  jade: THREE.MeshStandardMaterial;       // 琉璃瓦（青碧）
  jadeDark: THREE.MeshStandardMaterial;
  roofGray: THREE.MeshStandardMaterial;   // 灰瓦
  ridge: THREE.MeshStandardMaterial;      // 脊兽/正脊
  gold: THREE.MeshStandardMaterial;       // 鎏金
  vermilion: THREE.MeshStandardMaterial;  // 朱红墙柱
  vermilionDark: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  woodDark: THREE.MeshStandardMaterial;
  wall: THREE.MeshStandardMaterial;       // 粉白墙
  stone: THREE.MeshStandardMaterial;      // 汉白玉/石
  stoneDark: THREE.MeshStandardMaterial;
  bracket: THREE.MeshStandardMaterial;    // 斗拱彩画
  bracketBlue: THREE.MeshStandardMaterial;
  door: THREE.MeshStandardMaterial;
  window: THREE.MeshStandardMaterial;
  glow: THREE.MeshStandardMaterial;       // 窗灯（信号层）
  lantern: THREE.MeshStandardMaterial;
  // 环境
  ground: THREE.MeshStandardMaterial;
  lawn: THREE.MeshStandardMaterial;
  street: THREE.MeshStandardMaterial;
  water: THREE.MeshStandardMaterial;
  waterLight: THREE.MeshStandardMaterial;
  willow: THREE.MeshStandardMaterial;
  pine: THREE.MeshStandardMaterial;
  bamboo: THREE.MeshStandardMaterial;
  trunk: THREE.MeshStandardMaterial;
  lotus: THREE.MeshStandardMaterial;
  hillFar: THREE.MeshStandardMaterial;
  hillNear: THREE.MeshStandardMaterial;
  flag: THREE.MeshStandardMaterial;
  skin: THREE.MeshStandardMaterial;
  robe: THREE.MeshStandardMaterial[];
  dispose(): void;
}

export function makeDreamPalette(): DreamPalette {
  const list: THREE.MeshStandardMaterial[] = [];
  const add = (m: THREE.MeshStandardMaterial) => (list.push(m), m);
  const p: DreamPalette = {
    jade: add(mat(0x4a6b68, 0.55, { vertexColors: true, side: THREE.DoubleSide })),
    jadeDark: add(mat(0x33504f, 0.6, { side: THREE.DoubleSide })),
    roofGray: add(mat(0x4a4e54, 0.72, { vertexColors: true, side: THREE.DoubleSide })),
    ridge: add(mat(0x2c3538, 0.62)),
    gold: add(mat(0xc9a44c, 0.38, { metalness: 0.45 })),
    vermilion: add(mat(0xa83228, 0.7)),
    vermilionDark: add(mat(0x7d241d, 0.72)),
    wood: add(mat(0x8a5230, 0.78)),
    woodDark: add(mat(0x5b3520, 0.8)),
    wall: add(mat(0xefe4cc, 0.92)),
    stone: add(mat(0xd9d2c0, 0.82)),
    stoneDark: add(mat(0xa89e8b, 0.88)),
    bracket: add(mat(0x3f6f63, 0.7)),      // 青绿彩画
    bracketBlue: add(mat(0x3a5878, 0.7)),  // 青蓝彩画
    door: add(mat(0x6d2b22, 0.68)),
    window: add(mat(0x4a3524, 0.8)),
    glow: add(mat(0x8a663c, 0.7, { emissive: 0xffb457, emissiveIntensity: 0 })),
    lantern: add(mat(0xc8402c, 0.6, { emissive: 0xff5a26, emissiveIntensity: 0.35 })),
    ground: add(mat(0x9fae8b, 1)),
    lawn: add(mat(0x7f9c6b, 1)),
    street: add(mat(0xbdb6a4, 1)),
    water: add(mat(0x4a8387, 0.25, { metalness: 0.2, transparent: true, opacity: 0.9 })),
    waterLight: add(mat(0x86b7b2, 0.4, { transparent: true, opacity: 0.4, depthWrite: false })),
    willow: add(mat(0x6f9459, 1)),
    pine: add(mat(0x3f6247, 1)),
    bamboo: add(mat(0x5f8a4a, 1)),
    trunk: add(mat(0x5c4029, 1)),
    lotus: add(mat(0xcf7f8e, 0.8)),
    hillFar: add(mat(0x8fa6a6, 1, { fog: true })),
    hillNear: add(mat(0x5f7d70, 1)),
    flag: add(mat(0xb8472f, 0.85, { side: THREE.DoubleSide })),
    skin: add(mat(0xd8b48c, 1)),
    robe: [
      add(mat(0x7a4a86, 0.95)), add(mat(0x4a6f8c, 0.95)), add(mat(0x9c6a3a, 0.95)),
      add(mat(0x6f8a5a, 0.95)), add(mat(0xa85050, 0.95)), add(mat(0x5a5f74, 0.95)),
    ],
    dispose() { for (const m of list) m.dispose(); },
  };
  return p;
}
