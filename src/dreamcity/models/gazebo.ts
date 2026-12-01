import * as THREE from "three";
import type { DreamPalette } from "../palette";
import { cyl, dougongRing, put } from "./geometry";
import type { Building } from "./types";

export interface GazeboOptions { size?: number; scale?: number }

export const gazeboDefaults = { size: 6, scale: 1 } satisfies GazeboOptions;

/** 攒尖亭：园林中的点景。 */
export function buildGazebo(P: DreamPalette, opts: GazeboOptions = {}): Building {
  const { size = gazeboDefaults.size, scale = gazeboDefaults.scale } = opts;
  const g = new THREE.Group();
  put(g, cyl(size / 2 + 0.8, size / 2 + 1, 0.6, 8), P.stone, 0, 0.3, 0);
  const colH = 3.4 * scale;
  for (let i = 0; i < 8; i++) {
    const th = (i / 8) * Math.PI * 2;
    put(g, cyl(0.14, 0.16, colH, 8), P.vermilion, Math.cos(th) * size / 2, colH / 2 + 0.6, Math.sin(th) * size / 2);
  }
  put(g, cyl(size / 2 + 0.5, size / 2 + 0.5, 0.3, 8), P.woodDark, 0, colH + 0.6, 0);
  dougongRing(g, P, size, size, colH + 0.8, 1, 0.5);
  const y = colH + 1.0;
  put(g, cyl(size / 2 + 1.2, size / 2 + 0.4, 2.0 * scale, 8), P.jade, 0, y + 1.0, 0);
  for (let i = 0; i < 8; i++) {
    const th = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const tip = put(g, cyl(0.02, 0.1, 0.5, 5), P.gold, Math.cos(th) * (size / 2 + 1), y + 0.35, Math.sin(th) * (size / 2 + 1));
    tip.rotation.z = Math.cos(th) * 0.4;
    tip.rotation.x = -Math.sin(th) * 0.4;
  }
  put(g, cyl(0.15, 0.45, 1.2, 8), P.gold, 0, y + 2.5, 0);
  put(g, new THREE.SphereGeometry(0.32, 10, 8), P.gold, 0, y + 3.2, 0);
  return { group: g, height: y + 3.5, width: size + 3, depth: size + 3 };
}
