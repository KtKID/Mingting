import * as THREE from "three";
import type { DreamPalette } from "../palette";
import { box, cyl, dougongRing, put } from "./geometry";
import type { Building } from "./types";

export interface PagodaOptions { floors?: number; size?: number; scale?: number; seed?: number }

export const pagodaDefaults = { floors: 7, size: 15, scale: 1 } satisfies PagodaOptions;

/** 七层八角宝塔：真正的纵向地标。 */
export function buildPagoda(P: DreamPalette, opts: PagodaOptions = {}): Building {
  const {
    floors = pagodaDefaults.floors, size = pagodaDefaults.size, scale = pagodaDefaults.scale,
  } = opts;
  const g = new THREE.Group();
  const R = size / 2;
  // 基座
  put(g, cyl(R + 2.2, R + 2.6, 2.4, 8), P.stoneDark, 0, 1.2, 0);
  put(g, cyl(R + 1.6, R + 1.8, 1.0, 8), P.stone, 0, 2.9, 0);
  let y = 3.4;
  for (let f = 0; f < floors; f++) {
    const k = Math.pow(0.9, f);
    const r = R * k, fh = 5.6 * scale * Math.pow(0.95, f);
    const bodyH = fh * 0.62;
    // 塔身（八角）
    put(g, cyl(r * 0.82, r * 0.86, bodyH, 8), P.vermilion, 0, y + bodyH / 2, 0);
    // 八角柱
    for (let i = 0; i < 8; i++) {
      const th = (i / 8) * Math.PI * 2;
      put(g, cyl(0.18 * scale, 0.2 * scale, bodyH, 8), P.vermilionDark,
        Math.cos(th) * r * 0.82, y + bodyH / 2, Math.sin(th) * r * 0.82);
    }
    // 每层窗（灯）
    for (let i = 0; i < 8; i++) {
      const th = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const w = put(g, box(1.5 * scale, bodyH * 0.5, 0.12), P.glow,
        Math.cos(th) * r * 0.83, y + bodyH * 0.5, Math.sin(th) * r * 0.83);
      w.rotation.y = -th + Math.PI / 2;
      w.userData.lamp = true;
    }
    // 平坐与斗拱
    put(g, cyl(r + 0.5, r + 0.3, 0.32, 8), P.woodDark, 0, y + bodyH + 0.16, 0);
    dougongRing(g, P, r * 1.6, r * 1.6, y + bodyH + 0.4, 1, scale * 0.6);
    y += bodyH + 0.7;
    // 八角攒尖檐（用低矮锥体近似 + 顶点上翘）
    const eaveR = r + 1.7 * scale;
    put(g, cyl(eaveR * 0.35, eaveR, 1.5 * scale, 8), P.jade, 0, y + 0.75 * scale, 0);
    put(g, cyl(eaveR, eaveR, 0.22, 8), P.ridge, 0, y + 0.1, 0);
    for (let i = 0; i < 8; i++) {
      const th = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const tip = put(g, cyl(0.02, 0.13, 0.6, 5), P.gold,
        Math.cos(th) * (eaveR - 0.2), y + 0.45 * scale, Math.sin(th) * (eaveR - 0.2));
      tip.rotation.z = Math.cos(th) * 0.4;
      tip.rotation.x = -Math.sin(th) * 0.4;
    }
    y += 1.6 * scale + 0.4;
  }
  // 塔刹
  put(g, cyl(0.7 * scale, 1.1 * scale, 2.2 * scale, 8), P.gold, 0, y + 1.1 * scale, 0);
  for (let i = 0; i < 5; i++)
    put(g, new THREE.TorusGeometry(0.7 * scale - i * 0.09, 0.08 * scale, 6, 12), P.gold,
      0, y + 2.4 * scale + i * 0.42 * scale, 0).rotation.x = Math.PI / 2;
  put(g, new THREE.SphereGeometry(0.42 * scale, 10, 8), P.gold, 0, y + 4.7 * scale, 0);
  put(g, cyl(0.01, 0.16 * scale, 2.2 * scale, 6), P.gold, 0, y + 5.9 * scale, 0);
  return { group: g, height: y + 7 * scale, width: size + 5, depth: size + 5 };
}
