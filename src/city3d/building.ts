import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Palette } from "./materials";
import { mulberry32 } from "./materials";
import { box, cyl, cone, put, beam, roofGeo, ridgeLine, disposeGeometries } from "./geometry";

export type RoofType = "yingshan" | "xuanshan" | "xieshan" | "wudian";

export interface BuildHallParams {
  bays: number;          // 正面开间数，3/5/7/9；正面柱列 = bays + 1
  depth: number;         // 纵向模数，1–4
  tiers: number;         // 斗拱叠层，0–3
  roof: RoofType;        // 屋顶形制
  seed: number;          // 稳定色差与装饰
  courtyardCount?: number; // 院落进数，独立于单栋进深
  dbl?: boolean;         // 重檐
}

export interface HallResult {
  group: THREE.Group;
  parts: {
    platform: THREE.Group;
    walls: THREE.Group;
    columns: THREE.Group;
    beams: THREE.Group;
    dougong: THREE.Group;
    roof: THREE.Group;
    courtyard: THREE.Group;
  };
  width: number;
  depthSize: number;
  triangles: number;
  params: BuildHallParams;
}

// 统一模数：所有建筑共用，保证人物尺度、门高一致
export const MODULE = { bayW: 3.1, bayD: 2.5, colH: 3.5, wallH: 2.15, personH: 1.75 };

const ROOF_CFG: Record<RoofType, { n: string; ox: number; rx: number }> = {
  yingshan: { n: "硬山", ox: 0.25, rx: 0.97 },  // 山墙封住，出檐小
  xuanshan: { n: "悬山", ox: 1.0, rx: 0.97 },   // 屋面悬出山墙
  xieshan: { n: "歇山", ox: 0, rx: 0.66 },      // 正脊居中，四坡转角
  wudian: { n: "庑殿", ox: 0, rx: 0.5 },        // 正脊最短，四坡
};

/**
 * 参数化古建生成器。各参数都真实改变几何：
 * - bays 增加柱列/梁架/门窗模块；正面柱列 = bays + 1
 * - depth 增加后向柱梁与屋面，向后延展
 * - tiers 增加檐下承托构件与出檐层次
 * - courtyardCount 独立控制院落进数（围墙、院门、厢房、庭院）
 * 台基、柱、梁、墙、门窗、斗拱、屋顶分别成组，便于换材质/切 LOD/施工动画。
 */
export function buildHall(params: BuildHallParams, palette: Palette): HallResult {
  const { bays, depth, tiers, roof, seed, courtyardCount = 0, dbl = false } = params;
  const cfg = ROOF_CFG[roof];
  const rnd = mulberry32(seed ^ 0x9e3779b9);
  const { bayW, bayD, colH, wallH } = MODULE;
  const W = bays * bayW;
  const D = depth * bayD;
  const plat = 0.55 + Math.min(bays, 9) * 0.06;   // 台基随规模联动抬高
  const y0 = plat;

  const group = new THREE.Group();
  const parts = {
    platform: new THREE.Group(),
    walls: new THREE.Group(),
    columns: new THREE.Group(),
    beams: new THREE.Group(),
    dougong: new THREE.Group(),
    roof: new THREE.Group(),
    courtyard: new THREE.Group(),
  };
  for (const g of Object.values(parts)) group.add(g);

  /* ---- 台基与踏道 ---- */
  put(parts.platform, box(W + 2.4, 0.38, D + 2.4), palette.stoneDark, 0, 0.19, 0);
  put(parts.platform, box(W + 1.5, 0.3, D + 1.5), palette.stone, 0, 0.53, 0);
  put(parts.platform, box(W + 1.0, 0.14, D + 1.0), palette.stone, 0, y0 - 0.07, 0);
  const steps = Math.max(2, Math.round(plat * 3) + 2);
  for (let i = 0; i < steps; i++) {
    const top = ((i + 1) * y0) / steps;
    const z = D / 2 + 0.55 + (steps - i) * 0.5;
    put(parts.platform, box(3.0, top, 0.5), palette.stoneDark, 0, top / 2, z);
  }

  /* ---- 墙与门窗：明间门、次间窗，窗是信号层 ---- */
  const wallY = y0 + 0.16;
  put(parts.walls, box(W, wallH, 0.18), palette.wall, 0, wallY + wallH / 2, -D / 2);
  for (const s of [-1, 1])
    put(parts.walls, box(0.18, wallH, D), palette.wall, (s * W) / 2, wallY + wallH / 2, 0);
  const mid = Math.floor(bays / 2);
  const doorH = colH - 1.0;
  for (let i = 0; i < bays; i++) {
    const x = -W / 2 + (i + 0.5) * bayW;
    if (i === mid) {
      put(parts.walls, box(bayW - 0.55, doorH, 0.14), palette.door, x, y0 + 0.16 + doorH / 2, D / 2);
      for (let k = 1; k < 4; k++)
        put(parts.walls, box(0.05, doorH, 0.16), palette.woodDark,
          x - bayW / 2 + (k * bayW) / 4, y0 + 0.16 + doorH / 2, D / 2 + 0.08);
      // 门钉/铺首（稳定装饰）
      if (seed % 3 === 0) {
        for (const s of [-1, 1])
          put(parts.walls, cyl(0.07, 0.07, 0.06, 8), palette.ridgeGold,
            x + s * 0.5, y0 + 1.1, D / 2 + 0.1).rotation.x = Math.PI / 2;
      }
    } else {
      put(parts.walls, box(bayW - 0.9, doorH - 0.7, 0.12), palette.glow,
        x, y0 + 0.16 + (doorH - 0.7) / 2 + 0.25, D / 2);
      for (let k = 1; k < 3; k++)
        put(parts.walls, box(0.04, doorH - 0.7, 0.14), palette.woodDark,
          x - bayW / 2 + (k * bayW) / 3, y0 + 0.16 + (doorH - 0.7) / 2 + 0.25, D / 2 + 0.07);
    }
  }

  /* ---- 柱网：正面柱列 = bays + 1，外圈布柱 ---- */
  const colGeo = cyl(0.16, 0.19, colH, 10);
  const baseGeo = cyl(0.26, 0.3, 0.16, 10);
  const beamY = y0 + 0.16 + colH;
  for (let i = 0; i <= bays; i++) {
    for (let j = 0; j <= depth; j++) {
      if (i > 0 && i < bays && j > 0 && j < depth) continue; // 只布外圈
      const x = -W / 2 + i * bayW;
      const z = -D / 2 + j * bayD;
      put(parts.columns, baseGeo, palette.stoneDark, x, y0 + 0.08, z);
      put(parts.columns, colGeo, palette.wood, x, y0 + 0.16 + colH / 2, z);
    }
  }

  /* ---- 阑额（梁架）---- */
  for (const s of [-1, 1]) {
    put(parts.beams, box(W + 0.3, 0.28, 0.28), palette.wood, 0, beamY - 0.1, (s * D) / 2);
    put(parts.beams, box(0.28, 0.28, D + 0.3), palette.wood, (s * W) / 2, beamY - 0.1, 0);
  }
  // 明间上方横枋
  put(parts.beams, box(bayW + 0.2, 0.22, 0.26), palette.woodDark, 0, beamY + 0.1, D / 2);

  /* ---- 斗拱：每柱头一攒，tiers 层逐层出跳 ---- */
  for (let k = 0; k < tiers; k++) {
    for (let i = 0; i <= bays; i++) {
      for (let j = 0; j <= depth; j++) {
        if (i > 0 && i < bays && j > 0 && j < depth) continue;
        const x = -W / 2 + i * bayW;
        const z = -D / 2 + j * bayD;
        const ox = i === 0 ? -1 : i === bays ? 1 : 0;
        const oz = j === 0 ? -1 : j === depth ? 1 : 0;
        const s = 0.72 + k * 0.34;
        const y = beamY + 0.16 + k * 0.27;
        put(parts.dougong, box(s, 0.16, s), palette.dougongDark, x, y, z);
        if (ox) put(parts.dougong, box(0.18, 0.14, s * 1.5), palette.dougong,
          x + ox * (0.14 + k * 0.18), y + 0.13, z);
        if (oz) put(parts.dougong, box(s * 1.5, 0.14, 0.18), palette.dougong,
          x, y + 0.13, z + oz * (0.14 + k * 0.18));
      }
    }
  }

  /* ---- 屋顶 ---- */
  const rxOf = (t: RoofType) => (t === "wudian" ? 0.5 : t === "xieshan" ? 0.66 : 0.97);
  let ya = beamY + 0.46 + tiers * 0.3;
  let a: number, b: number, ridgeHalf: number, H: number, L: number, rx: number;
  const oh = 1.15 + tiers * 0.22;
  if (dbl) {
    // 腰檐：环绕上层殿身的一圈短脊四坡
    const la = W / 2 + 1.1, lb = D / 2 + 1.1, lrx = la * 0.28, lH = 1.05, lL = 0.32;
    put(parts.roof, roofGeo(la, lb, lH, lL, lrx, 0.62, 0.36), palette.roof, 0, ya, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      ridgeLine(parts.roof, palette.ridge, la, lb, lH, lL, lrx, ya, sx, sz);
    const uh = 2.3, Wu = W - 2.8, Du = D - 2.8;
    put(parts.roof, box(Wu, uh, Du), palette.wall, 0, ya + uh / 2, 0);
    put(parts.roof, box(Wu + 0.2, 0.22, Du + 0.2), palette.wood, 0, ya + uh - 0.1, 0);
    put(parts.roof, box(Wu * 0.5, uh * 0.38, 0.12), palette.glow, 0, ya + uh * 0.52, Du / 2 + 0.06);
    a = Wu / 2 + oh + 0.2; b = Du / 2 + oh; ya += uh + 0.15;
  } else {
    a = W / 2 + (roof === "yingshan" || roof === "xuanshan" ? cfg.ox : oh) + 0.25;
    b = D / 2 + oh;
  }
  ridgeHalf = rxOf(roof);
  rx = a * ridgeHalf;
  H = b * 0.58;
  L = Math.min(a, b) * 0.12;
  put(parts.roof, roofGeo(a, b, H, L, rx, 0.62, 0.34), palette.roof, 0, ya, 0);
  // 正脊与收敛的鸱尾
  const ridgeLen = rx * 2;
  put(parts.roof, box(ridgeLen, 0.26, 0.3), palette.ridge, 0, ya + H + 0.11, 0);
  for (const s of [-1, 1]) {
    const x = s * (ridgeLen / 2 - 0.05);
    put(parts.roof, box(0.3, 0.42, 0.3), palette.ridge, x, ya + H + 0.34, 0).rotation.z = s * 0.28;
  }
  // 戗脊与垂脊
  if (roof !== "yingshan" && roof !== "xuanshan") {
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      ridgeLine(parts.roof, palette.ridge, a, b, H, L, rx, ya, sx, sz);
  } else {
    // 硬山/悬山：山墙面的垂脊
    for (const sx of [-1, 1]) {
      put(parts.roof, box(0.14, 0.14, b + oh * 0.5), palette.ridge,
        sx * (a - 0.15), ya + H * 0.78, 0).rotation.x = 0;
    }
  }
  // 朱红灯笼（装饰）——seed 决定是否悬挂与数量
  const lanternCount = seed % 2 === 0 ? 2 : 0;
  for (let i = 0; i < lanternCount; i++) {
    const s = i === 0 ? -1 : 1;
    const lx = s * (W / 2 - 0.5);
    const lan = put(parts.roof, new THREE.SphereGeometry(0.26, 10, 8), palette.lantern,
      lx, beamY - 0.5, D / 2 + 0.55);
    lan.scale.y = 1.3;
    // 挂绳
    put(parts.roof, box(0.03, 0.35, 0.03), palette.woodDark, lx, beamY - 0.18, D / 2 + 0.55, false);
  }

  /* ---- 院落：独立参数，围墙 + 院门 + 厢房 + 庭院地面 ---- */
  const front = D / 2 + 0.55 + steps * 0.5;
  for (let c = 0; c < courtyardCount; c++) {
    const cz = front + 1.4 + c * (bayD * 2 + 1.6);
    const cw = W + 2.2;
    const cd = bayD * 2 + 1.2;
    put(parts.courtyard, box(cw, 0.12, cd), palette.stone, 0, 0.06, cz, false);
    // 两侧院墙
    for (const s of [-1, 1]) {
      put(parts.courtyard, box(0.22, 1.9, cd), palette.wall, (s * cw) / 2, 0.95, cz);
      put(parts.courtyard, box(0.34, 0.16, cd + 0.2), palette.roof, (s * cw) / 2, 1.95, cz);
    }
    // 院门墙（南侧，留门洞）
    const gateW = 2.6;
    for (const s of [-1, 1]) {
      const seg = (cw - gateW) / 2;
      put(parts.courtyard, box(seg, 1.9, 0.22), palette.wall,
        s * (gateW / 2 + seg / 2), 0.95, cz + cd / 2);
    }
    // 门楼
    put(parts.courtyard, box(gateW + 0.6, 2.5, 0.3), palette.wood, 0, 1.25, cz + cd / 2);
    put(parts.courtyard, box(gateW + 0.6, 0.16, 0.34), palette.woodDark, 0, 2.5, cz + cd / 2);
    // 小门楼屋顶
    put(parts.courtyard, roofGeo(gateW / 2 + 0.8, 0.9, 0.55, 0.12, 0.9, 0.5, 0.2),
      palette.roof, 0, 2.6, cz + cd / 2);
    // 院内东西厢房（低矮）
    if (bays >= 5) {
      for (const s of [-1, 1]) {
        const wx = s * (cw / 2 - 2.2);
        put(parts.courtyard, box(3.4, 1.8, cd * 0.5), palette.wall, wx, 0.9, cz - cd * 0.15);
        put(parts.courtyard, roofGeo(2.1, cd * 0.28 + 0.5, 0.85, 0.1, 2.0, 0.55, 0.22),
          palette.roof, wx, 1.8, cz - cd * 0.15);
      }
    }
    // 庭院树（稳定位置）
    if (rnd() > 0.4) {
      const tx = (rnd() - 0.5) * W * 0.4;
      put(parts.courtyard, cyl(0.12, 0.16, 1.4, 6), palette.woodDark, tx, 0.7, cz - cd * 0.28);
      put(parts.courtyard, cone(0.85, 1.8, 7), palette.foliage, tx, 2.0, cz - cd * 0.28);
    }
  }

  // 面数统计
  let triangles = 0;
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) triangles += (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3;
  });

  return {
    group,
    parts,
    width: W,
    depthSize: D + (courtyardCount > 0 ? courtyardCount * (bayD * 2 + 1.6) : 0),
    triangles: Math.round(triangles),
    params,
  };
}

export function disposeHall(hall: HallResult): void {
  disposeGeometries(hall.group);
}

/**
 * 合批：在每个部件组内部按「材质 + 是否有顶点色」分桶，把同桶的静态体块
 * 合并为单个网格。保留 7 个部件组（换材质/施工动画仍可用），但把绘制调用
 * 从上百次降到个位数。世界变换在合并时烘焙进顶点，结果几何置于组原点。
 */
export function batchHall(hall: HallResult): void {
  const buckets = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[] }>();
  for (const part of Object.values(hall.parts)) {
    const children = [...part.children];
    for (const child of children) {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) continue;
      const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      const hasColor = !!mesh.geometry.getAttribute("color");
      part.remove(mesh);
      mesh.updateMatrix();
      const geo = mesh.geometry.clone();
      geo.applyMatrix4(mesh.matrix);
      mesh.geometry.dispose();
      // 属性不齐不能合并：统一删掉 uv（材质不用贴图），补齐 color
      geo.deleteAttribute("uv");
      geo.deleteAttribute("uv1");
      geo.deleteAttribute("uv2");
      if (!hasColor && geo.getAttribute("color")) geo.deleteAttribute("color");
      if (hasColor && !geo.getAttribute("color")) {
        const n = geo.getAttribute("position").count;
        geo.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(n * 3).fill(1), 3));
      }
      const key = `${part.uuid}|${mat.uuid}|${hasColor ? "c" : "n"}`;
      let bucket = buckets.get(key);
      if (!bucket) { bucket = { mat, geos: [] }; buckets.set(key, bucket); }
      bucket.geos.push(geo);
    }
  }
  for (const [key, bucket] of buckets) {
    const merged = mergeGeometries(bucket.geos, false);
    for (const g of bucket.geos) g.dispose();
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, bucket.mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // key 前缀即部件组 uuid，放回对应组
    const partUuid = key.split("|")[0];
    const part = Object.values(hall.parts).find((g) => g.uuid === partUuid);
    if (part) part.add(mesh);
  }
}

export const roofName = (r: RoofType) => ROOF_CFG[r].n;
