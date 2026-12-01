import * as THREE from "three";
import type { DreamPalette } from "../palette";
import { addRoof, box, cyl, dougongRing, put, xumizuo } from "./geometry";
import type { Building, RoofStyle } from "./types";

export interface GrandHallOptions {
  bays?: number; depth?: number; levels?: number; style?: RoofStyle; doubleEave?: boolean;
  scale?: number; seed?: number;
}

export const grandHallDefaults = {
  bays: 9, depth: 5, levels: 3, style: "wudian", doubleEave: true, scale: 1,
} satisfies GrandHallOptions;

/** 大殿：须弥座 + 柱列 + 斗拱 + 重檐庑殿。体量宏大，高度不设限。 */
export function buildGrandHall(P: DreamPalette, opts: GrandHallOptions = {}): Building {
  const {
    bays = grandHallDefaults.bays, depth = grandHallDefaults.depth, levels = grandHallDefaults.levels,
    style = grandHallDefaults.style, doubleEave = grandHallDefaults.doubleEave, scale = grandHallDefaults.scale,
  } = opts;
  const g = new THREE.Group();
  const bayW = 3.2 * scale, bayD = 2.8 * scale, colH = 5.4 * scale;
  const W = bays * bayW, D = depth * bayD;
  const platformY = xumizuo(g, P, W, D, levels, 0);
  const colY = platformY + 0.2;
  // 柱列
  const cols = bays + 1;
  for (let i = 0; i < cols; i++) {
    const x = -W / 2 + (W * i) / bays;
    for (const sz of [-1, 1]) {
      put(g, cyl(0.3 * scale, 0.34 * scale, colH, 12), P.vermilion,
        x, colY + colH / 2, sz * (D / 2 - 0.5));
      put(g, cyl(0.36 * scale, 0.36 * scale, 0.22 * scale, 10), P.stone, x, colY + 0.11, sz * (D / 2 - 0.5));
    }
  }
  // 内柱（纵向）
  for (let j = 1; j < depth; j++) for (const sx of [-1, 1])
    put(g, cyl(0.26 * scale, 0.28 * scale, colH, 10), P.vermilion,
      sx * (W / 2 - 0.6), colY + colH / 2, -D / 2 + (D * j) / depth);
  // 阑额与墙体
  const beamY = colY + colH;
  put(g, box(W + 0.6, 0.55 * scale, 0.5 * scale), P.vermilionDark, 0, beamY - 0.3, D / 2 - 0.5);
  put(g, box(W + 0.6, 0.55 * scale, 0.5 * scale), P.vermilionDark, 0, beamY - 0.3, -D / 2 + 0.5);
  put(g, box(W - 1.2, colH * 0.72, 0.24), P.wall, 0, colY + colH * 0.36, -D / 2 + 0.6);
  // 门窗（明间隔扇门 + 次间菱花窗）
  const doorW = bayW * 0.78;
  for (let i = 0; i < bays; i++) {
    const x = -W / 2 + bayW * (i + 0.5);
    const isCenter = Math.abs(i - (bays - 1) / 2) < 0.6;
    if (isCenter) {
      put(g, box(doorW, colH * 0.74, 0.16), P.door, x, colY + colH * 0.37, D / 2 - 0.42);
      for (let k = -2; k <= 2; k++)
        put(g, box(0.07, colH * 0.7, 0.08), P.gold, x + k * (doorW / 5), colY + colH * 0.37, D / 2 - 0.32);
      for (let k = 0; k < 2; k++)
        put(g, cyl(0.14 * scale, 0.14 * scale, 0.12, 10), P.gold, x + (k ? 1 : -1) * doorW * 0.3,
          colY + colH * 0.42, D / 2 - 0.28).rotation.x = Math.PI / 2;
    } else {
      put(g, box(doorW * 0.9, colH * 0.5, 0.14), P.window, x, colY + colH * 0.46, D / 2 - 0.42);
      put(g, box(doorW * 0.9, 0.1, 0.18), P.gold, x, colY + colH * 0.46, D / 2 - 0.32);
      put(g, box(0.1, colH * 0.5, 0.18), P.gold, x, colY + colH * 0.46, D / 2 - 0.32);
    }
  }
  dougongRing(g, P, W, D, beamY, 2, scale);
  let y = beamY + 1.3;
  if (doubleEave) {
    // 下檐（腰檐）
    y = addRoof(g, P, W, D, y, "xuanshan", scale * 1.02, 1) + 0.6;
    // 上层殿身
    const Wu = W - 6 * scale, Du = D - 5 * scale, uh = colH * 0.62;
    put(g, box(Wu, uh, Du), P.vermilionDark, 0, y + uh / 2, 0);
    for (let i = 0; i <= 5; i++) {
      const x = -Wu / 2 + (Wu * i) / 5;
      for (const sz of [-1, 1])
        put(g, cyl(0.2 * scale, 0.22 * scale, uh, 10), P.vermilion, x, y + uh / 2, sz * (Du / 2 - 0.4));
    }
    // 上层窗（夜景灯）
    for (let i = 0; i < 5; i++) {
      const x = -Wu / 2 + (Wu * (i + 0.5)) / 5;
      const win = put(g, box(Wu / 7, uh * 0.5, 0.12), P.glow, x, y + uh * 0.55, Du / 2 + 0.02);
      win.userData.lamp = true;
    }
    dougongRing(g, P, Wu, Du, y + uh, 1, scale * 0.8);
    y += uh + 1.0;
    y = addRoof(g, P, Wu, Du, y, style, scale, 2);
  } else {
    y = addRoof(g, P, W, D, y, style, scale, 2);
  }
  return { group: g, height: y, width: W + 5, depth: D + 5 };
}
