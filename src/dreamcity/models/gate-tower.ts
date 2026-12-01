import * as THREE from "three";
import type { DreamPalette } from "../palette";
import { addRoof, box, cyl, dougongRing, put } from "./geometry";
import type { Building } from "./types";

export interface GateTowerOptions { width?: number; scale?: number; seed?: number }

export const gateTowerDefaults = { width: 30, scale: 1 } satisfies GateTowerOptions;

/** 城门楼：高城台 + 重檐歇山顶，气势庄严。 */
export function buildGateTower(P: DreamPalette, opts: GateTowerOptions = {}): Building {
  const { width = gateTowerDefaults.width, scale = gateTowerDefaults.scale } = opts;
  const g = new THREE.Group();
  const h = 9 * scale, d = 12 * scale;
  // 城台
  put(g, box(width, h, d), P.stoneDark, 0, h / 2, 0);
  put(g, box(width + 1.4, 0.6, d + 1.4), P.stone, 0, h + 0.3, 0);
  // 垛口
  const merlons = Math.round(width / 2.4);
  for (let i = 0; i < merlons; i++) {
    const x = -width / 2 + (width * (i + 0.5)) / merlons;
    for (const sz of [-1, 1]) put(g, box(1.2, 1.3, 1.0), P.stone, x, h + 1.25, sz * (d / 2 - 0.4));
  }
  // 拱门洞
  const arch = put(g, new THREE.CylinderGeometry(3.2, 3.2, d + 0.4, 16, 1, false, 0, Math.PI), P.door,
    0, 0, 0);
  arch.rotation.z = Math.PI / 2;
  arch.rotation.y = Math.PI / 2;
  put(g, box(6.4, 3.2, d + 0.5), P.door, 0, 1.6, 0);
  put(g, box(7.2, 0.4, d + 0.7), P.stone, 0, 6.6, 0);
  // 门钉
  for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++)
    put(g, new THREE.SphereGeometry(0.16, 8, 6), P.gold,
      -2.4 + i * 1.2, 1.0 + j * 1.1, d / 2 + 0.3);
  // 城楼（两层）
  let y = h + 0.6;
  const w2 = width * 0.66, d2 = d * 0.72;
  put(g, box(w2, 0.4, d2), P.woodDark, 0, y + 0.2, 0);
  y += 0.4;
  for (let f = 0; f < 2; f++) {
    const s = f === 0 ? 1 : 0.8;
    const fh = 4.2 * scale;
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      put(g, cyl(0.22, 0.25, fh, 10), P.vermilion, sx * (w2 * s / 2 - 0.4), y + fh / 2, sz * (d2 * s / 2 - 0.4));
    const wins = 5;
    for (let i = 0; i < wins; i++) {
      const x = -w2 * s / 2 + (w2 * s * (i + 0.5)) / wins;
      const w = put(g, box(w2 * s / wins * 0.8, fh * 0.5, 0.12), P.glow, x, y + fh * 0.5, d2 * s / 2);
      w.userData.lamp = true;
    }
    dougongRing(g, P, w2 * s, d2 * s, y + fh, 1, scale * 0.7);
    y += fh + 0.5;
    y = addRoof(g, P, w2 * s, d2 * s, y, "xieshan", scale * (f === 0 ? 0.8 : 0.68), 1) + 0.4;
  }
  return { group: g, height: y, width: width + 2, depth: d + 3 };
}
