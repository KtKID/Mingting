import * as THREE from "three";
import type { DreamPalette } from "../palette";
import { box, cyl, dougongTier, put, roofGeo } from "./geometry";
import type { Building } from "./types";

export interface PaifangOptions { width?: number; scale?: number }

export const paifangDefaults = { width: 16, scale: 1 } satisfies PaifangOptions;

/** 牌坊：三间四柱，冲天柱式，彩画斗拱。 */
export function buildPaifang(P: DreamPalette, opts: PaifangOptions = {}): Building {
  const { width = paifangDefaults.width, scale = paifangDefaults.scale } = opts;
  const g = new THREE.Group();
  const h = 7 * scale;
  for (let i = 0; i < 4; i++) {
    const x = -width / 2 + (width * i) / 3;
    put(g, box(0.7 * scale, h, 0.7 * scale), P.vermilion, x, h / 2, 0);
    put(g, box(1.1 * scale, 0.8 * scale, 1.1 * scale), P.stone, x, 0.4, 0);
    // 冲天柱头
    put(g, cyl(0.3 * scale, 0.36 * scale, 0.7 * scale, 8), P.gold, x, h + 0.35 * scale, 0);
  }
  // 额枋（上下两道）
  for (const yy of [h * 0.62, h * 0.86]) {
    put(g, box(width + 1.4, 0.55 * scale, 0.7 * scale), P.vermilionDark, 0, yy, 0);
    put(g, box(width + 1.0, 0.14 * scale, 0.8 * scale), P.gold, 0, yy + 0.34 * scale, 0);
    // 彩画
    for (let i = 0; i < 9; i++) {
      const x = -width / 2 + (width * (i + 0.5)) / 9;
      put(g, box(0.8 * scale, 0.3 * scale, 0.08), i % 2 ? P.bracket : P.bracketBlue, x, yy, 0.4);
    }
  }
  // 小屋顶（三楼）
  for (let i = 0; i < 3; i++) {
    const x = -width / 2 + (width * (i + 0.5)) / 3;
    const ws = i === 1 ? 6.5 : 5.2;
    dougongTier(g, P, x, h * 0.9, 0, 0, scale);
    put(g, roofGeo(ws / 2, 1.7, 1.7, 0.7, ws / 2 * 0.9, 0.6, 1.5, P.jadeDark), P.jadeDark, x, h + 0.9 * scale, 0);
  }
  return { group: g, height: h + 3 * scale, width: width + 2, depth: 4 };
}
