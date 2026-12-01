import * as THREE from "three";
import type { DreamPalette } from "../palette";
import { addRoof, box, cyl, dougongRing, put } from "./geometry";
import type { Building, RoofStyle } from "./types";

export interface PavilionOptions {
  floors?: number; size?: number; style?: RoofStyle; seed?: number; scale?: number;
}

export const pavilionDefaults = {
  floors: 3, size: 12, style: "xieshan", scale: 1,
} satisfies PavilionOptions;

/** 楼阁：多层递进，每层收分，可登临。 */
export function buildPavilion(P: DreamPalette, opts: PavilionOptions = {}): Building {
  const {
    floors = pavilionDefaults.floors, size = pavilionDefaults.size,
    style = pavilionDefaults.style, scale = pavilionDefaults.scale,
  } = opts;
  const g = new THREE.Group();
  let y = 1.4;
  // 石台基
  put(g, box(size + 3, 1.4, size + 3), P.stoneDark, 0, 0.7, 0);
  put(g, box(size + 2, 0.3, size + 2), P.stone, 0, 1.5, 0);
  for (let f = 0; f < floors; f++) {
    const s = size * Math.pow(0.84, f);
    const fh = 4.2 * scale * Math.pow(0.94, f);
    const colH = fh * 0.66;
    // 平坐（挑台）
    if (f > 0) {
      put(g, box(s + 2.4, 0.28, s + 2.4), P.woodDark, 0, y, 0);
      const posts = Math.max(3, Math.round(s / 2.6));
      for (let i = 0; i <= posts; i++) {
        const xx = -s / 2 + (s * i) / posts;
        put(g, box(0.16, 0.5, 0.16), P.wood, xx, y + 0.4, s / 2 + 1);
        put(g, box(0.16, 0.5, 0.16), P.wood, xx, y + 0.4, -s / 2 - 1);
      }
      y += 0.3;
    }
    // 柱与墙
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      put(g, cyl(0.22 * scale, 0.25 * scale, colH, 10), P.vermilion, sx * (s / 2 - 0.3), y + colH / 2, sz * (s / 2 - 0.3));
    put(g, box(s - 0.6, colH * 0.62, 0.2), P.wall, 0, y + colH * 0.31, -s / 2 + 0.3);
    for (const sz of [-1, 1])
      put(g, box(s, 0.4, 0.42), P.vermilionDark, 0, y + colH - 0.2, sz * (s / 2 - 0.3));
    // 隔扇窗（发光信号）
    const wins = Math.max(2, Math.round(s / 3));
    for (let i = 0; i < wins; i++) {
      const x = -s / 2 + (s * (i + 0.5)) / wins;
      for (const sz of [-1, 1]) {
        const w = put(g, box(s / wins * 0.8, colH * 0.55, 0.1), P.glow, x, y + colH * 0.4, sz * (s / 2 - 0.18));
        w.userData.lamp = true;
      }
    }
    dougongRing(g, P, s, s, y + colH, 1, scale * 0.72);
    y += colH + 0.7;
    y = addRoof(g, P, s, s, y, f === floors - 1 ? style : "xuanshan", scale * 0.78, 1) + 0.5;
  }
  // 宝顶
  put(g, cyl(0.5 * scale, 0.8 * scale, 1.6 * scale, 8), P.gold, 0, y + 0.8 * scale, 0);
  put(g, new THREE.SphereGeometry(0.5 * scale, 10, 8), P.gold, 0, y + 1.9 * scale, 0);
  return { group: g, height: y + 2 * scale, width: size + 4, depth: size + 4 };
}
