import { after, test } from "node:test";
import assert from "node:assert/strict";
import type * as THREE from "three";
import { makeDreamPalette } from "../src/dreamcity/palette";
import type { Building } from "../src/dreamcity/models/types";
import { buildGrandHall } from "../src/dreamcity/models/grand-hall";
import { buildPavilion } from "../src/dreamcity/models/pavilion";
import { buildPagoda } from "../src/dreamcity/models/pagoda";
import { buildGateTower } from "../src/dreamcity/models/gate-tower";
import { buildPaifang } from "../src/dreamcity/models/paifang";
import { buildGazebo } from "../src/dreamcity/models/gazebo";

const palette = makeDreamPalette();
after(() => palette.dispose());

interface Metrics {
  width: number;
  height: number;
  depth: number;
  meshCount: number;
}

function dispose(building: Building): void {
  const geometries = new Set<THREE.BufferGeometry>();
  building.group.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh) geometries.add(mesh.geometry);
  });
  for (const geometry of geometries) geometry.dispose();
}

function assertValidBuilding(building: Building): Metrics {
  assert.ok(building.group.isGroup, "Building.group 必须是 THREE.Group");
  for (const key of ["width", "height", "depth"] as const) {
    assert.ok(Number.isFinite(building[key]) && building[key] > 0, `${key} 必须是有限正数`);
  }
  let meshCount = 0;
  building.group.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshCount++;
    const position = mesh.geometry.getAttribute("position");
    assert.ok(position && position.count > 0, "每个网格都必须含有效位置属性");
    for (const value of position.array) {
      assert.ok(Number.isFinite(value), "几何顶点不能包含 NaN 或 Infinity");
    }
  });
  assert.ok(meshCount > 0, "建筑至少包含一个网格");
  return { width: building.width, height: building.height, depth: building.depth, meshCount };
}

interface Case {
  name: string;
  buildDefault: () => Building;
  buildChanged: () => Building;
  assertChange: (base: Metrics, changed: Metrics) => void;
}

const cases: Case[] = [
  {
    name: "大殿",
    buildDefault: () => buildGrandHall(palette),
    buildChanged: () => buildGrandHall(palette, { bays: 5, depth: 3, levels: 1, doubleEave: false }),
    assertChange: (base, changed) => {
      assert.ok(changed.width < base.width, "bays 必须改变面阔");
      assert.ok(changed.depth < base.depth, "depth 必须改变进深");
      assert.ok(changed.height < base.height, "levels / doubleEave 必须改变高度");
      assert.ok(changed.meshCount < base.meshCount, "结构简化必须减少网格");
    },
  },
  {
    name: "楼阁",
    buildDefault: () => buildPavilion(palette),
    buildChanged: () => buildPavilion(palette, { floors: 5, size: 16 }),
    assertChange: (base, changed) => {
      assert.ok(changed.width > base.width && changed.depth > base.depth, "size 必须改变平面尺寸");
      assert.ok(changed.height > base.height, "floors 必须改变楼阁高度");
      assert.ok(changed.meshCount > base.meshCount, "增加楼层必须增加结构网格");
    },
  },
  {
    name: "宝塔",
    buildDefault: () => buildPagoda(palette),
    buildChanged: () => buildPagoda(palette, { floors: 4, size: 11 }),
    assertChange: (base, changed) => {
      assert.ok(changed.width < base.width && changed.depth < base.depth, "size 必须改变塔身尺寸");
      assert.ok(changed.height < base.height, "floors 必须改变塔高");
      assert.ok(changed.meshCount < base.meshCount, "减少塔层必须减少结构网格");
    },
  },
  {
    name: "城楼",
    buildDefault: () => buildGateTower(palette),
    buildChanged: () => buildGateTower(palette, { width: 42, scale: 1.15 }),
    assertChange: (base, changed) => {
      assert.ok(changed.width > base.width, "width 必须改变城台宽度");
      assert.ok(changed.height > base.height && changed.depth > base.depth, "scale 必须改变城台高与深");
      assert.ok(changed.meshCount > base.meshCount, "面阔增加必须增加垛口网格");
    },
  },
  {
    name: "牌坊",
    buildDefault: () => buildPaifang(palette),
    buildChanged: () => buildPaifang(palette, { width: 22, scale: 1.15 }),
    assertChange: (base, changed) => {
      assert.ok(changed.width > base.width, "width 必须改变牌坊面阔");
      assert.ok(changed.height > base.height, "scale 必须改变柱高与总高");
    },
  },
  {
    name: "亭子",
    buildDefault: () => buildGazebo(palette),
    buildChanged: () => buildGazebo(palette, { size: 9, scale: 1.2 }),
    assertChange: (base, changed) => {
      assert.ok(changed.width > base.width && changed.depth > base.depth, "size 必须改变亭子平面尺寸");
      assert.ok(changed.height > base.height, "scale 必须改变亭高");
    },
  },
];

for (const item of cases) {
  test(`${item.name}：默认参数返回有效 Building`, () => {
    const building = item.buildDefault();
    try { assertValidBuilding(building); } finally { dispose(building); }
  });

  test(`${item.name}：关键参数真实改变参数化几何`, () => {
    const base = item.buildDefault();
    const changed = item.buildChanged();
    try {
      const baseMetrics = assertValidBuilding(base);
      const changedMetrics = assertValidBuilding(changed);
      assert.notEqual(base.group, changed.group, "参数构建必须返回新 Group");
      item.assertChange(baseMetrics, changedMetrics);
    } finally {
      dispose(base);
      dispose(changed);
    }
  });
}
