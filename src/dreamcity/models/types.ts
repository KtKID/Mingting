import type * as THREE from "three";

export type RoofStyle = "wudian" | "xieshan" | "xuanshan" | "juanpeng";

export interface Building {
  group: THREE.Group;
  height: number;
  width: number;
  depth: number;
}
