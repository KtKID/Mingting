import * as THREE from "three";
import type { DreamPalette } from "./palette";
import { mulberry32 } from "../city3d/materials";
import { box, cyl, put, beam } from "./architecture";
import {
  buildGrandHall, buildPavilion, buildPagoda, buildGateTower, buildPaifang, buildGazebo,
} from "./architecture";

export interface World {
  root: THREE.Group;         // 静态场景（可合批）
  dynamic: THREE.Group;      // 动态对象（旗/船/居民，不合批）
  lamps: THREE.Mesh[];       // 灯火信号层（随夜色点亮）
  flags: THREE.Object3D[];   // 旗幡（风中轻摆）
  boats: THREE.Object3D[];   // 游船
  citizens: THREE.Group[];   // 居民
  height: number;
}

/** 造一座我心目中的盛世都城：中轴对称、背山面水、楼塔相望、市井繁荣。 */
export function buildWorld(P: DreamPalette): World {
  const root = new THREE.Group();
  const dynamic = new THREE.Group();
  const lamps: THREE.Mesh[] = [];
  const flags: THREE.Object3D[] = [];
  const boats: THREE.Object3D[] = [];
  const citizens: THREE.Group[] = [];
  const rnd = mulberry32(20261117);

  /* ---------- 大地与远山 ---------- */
  const ground = put(root, box(560, 1, 560), P.ground, 0, -0.6, 0);
  ground.castShadow = false;
  // 远山剪影（层叠，营造纵深）
  for (let layer = 0; layer < 3; layer++) {
    const z = -250 - layer * 26;
    const mat = layer === 0 ? P.hillNear : P.hillFar;
    for (let i = 0; i < 14; i++) {
      const x = -260 + i * 40 + rnd() * 12;
      const h = 26 + rnd() * 40 - layer * 6;
      const r = 20 + rnd() * 16;
      const hill = put(root, cyl(0, r, h, 7), mat, x, h / 2 - 1, z + rnd() * 14);
      hill.castShadow = false;
      hill.rotation.y = rnd() * Math.PI;
    }
  }

  /* ---------- 护城河（环绕）与外郭 ---------- */
  const riverY = 0.06;
  const rivers: [number, number, number, number][] = [
    [0, 92, 560, 16],   // 前河（x, z, 长, 宽）
    [0, -128, 560, 16], // 后河
    [-136, -18, 16, 236], // 左河
    [136, -18, 16, 236],  // 右河
  ];
  for (const [x, z, w, d] of rivers) {
    const water = put(root, box(w, 0.1, d), P.water, x, riverY, z);
    water.castShadow = false;
    // 岸石
    if (w > d) {
      put(root, box(w, 0.5, 1.2), P.stoneDark, x, 0.25, z - d / 2);
      put(root, box(w, 0.5, 1.2), P.stoneDark, x, 0.25, z + d / 2);
    } else {
      put(root, box(1.2, 0.5, d), P.stoneDark, x - w / 2, 0.25, z);
      put(root, box(1.2, 0.5, d), P.stoneDark, x + w / 2, 0.25, z);
    }
  }
  // 水面波光
  for (let i = 0; i < 40; i++) {
    const x = -200 + rnd() * 400, z = 92 - 5 + rnd() * 10;
    const sh = put(root, box(4 + rnd() * 8, 0.02, 0.16), P.waterLight, x, 0.13, z);
    sh.castShadow = false;
  }

  /* ---------- 宫城台地（抬高，彰显等级） ---------- */
  put(root, box(150, 2.4, 150), P.stoneDark, 0, 1.2, -30);
  put(root, box(148, 0.3, 148), P.stone, 0, 2.55, -30);
  // 宫城地面铺装：方砖格网 + 庭院草地，消除大片空白
  for (let gx = -6; gx <= 6; gx++) for (let gz = -5; gz <= 5; gz++) {
    const x = gx * 11, z = -30 + gz * 12;
    if (Math.abs(x) < 11 && z > -50 && z < 10) continue; // 御道留空
    if (rnd() > 0.62) {
      const lawn = put(root, box(9.5, 0.04, 10.5), P.lawn, x, 2.73, z);
      lawn.castShadow = false;
      // 庭院点缀树或石
      if (rnd() > 0.55) {
        const t = makeWillow(P, 0.45 + rnd() * 0.3);
        t.position.set(x + (rnd() - 0.5) * 3, 2.75, z + (rnd() - 0.5) * 3);
        root.add(t);
      }
    } else {
      const tile = put(root, box(10.4, 0.03, 11.4), rnd() > 0.5 ? P.street : P.stoneDark, x, 2.72, z);
      tile.castShadow = false;
    }
  }
  // 宫墙
  const wy = 2.7, wh = 11;
  put(root, box(150, wh, 2.4), P.vermilion, 0, wy + wh / 2, -30 + 75);
  put(root, box(150, wh, 2.4), P.vermilion, 0, wy + wh / 2, -30 - 75);
  put(root, box(2.4, wh, 150), P.vermilion, -75, wy + wh / 2, -30);
  put(root, box(2.4, wh, 150), P.vermilion, 75, wy + wh / 2, -30);
  // 宫墙瓦顶
  for (const sz of [-1, 1])
    put(root, box(152, 0.9, 4), P.jadeDark, 0, wy + wh + 0.45, -30 + sz * 75);
  for (const sx of [-1, 1])
    put(root, box(4, 0.9, 152), P.jadeDark, sx * 75, wy + wh + 0.45, -30);
  // 宫城角楼
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const corner = buildPavilion(P, { floors: 2, size: 8, scale: 0.7 });
    corner.group.position.set(sx * 75, wy + wh, -30 + sz * 75);
    root.add(corner.group);
  }

  /* ---------- 中轴线：从南到北 ---------- */
  // 1) 外城朱雀门（前）
  const gate = buildGateTower(P, { width: 34, scale: 1.1 });
  gate.group.position.set(0, 0, 92 - 12);
  root.add(gate.group);
  // 门前石桥（跨护城河）
  addBridge(root, P, 0, 92, 24, 13, 4);
  // 2) 照壁
  put(root, box(20, 8, 1.6), P.vermilion, 0, 4, 62);
  put(root, box(22, 1, 3), P.jadeDark, 0, 8.5, 62);
  put(root, box(12, 5, 0.3), P.gold, 0, 4.5, 62.9);
  // 3) 御道（石板 + 丹陛）
  put(root, box(16, 0.16, 150), P.street, 0, 2.72, 8);
  for (let i = 0; i < 40; i++)
    put(root, box(15, 0.03, 0.18), P.stoneDark, 0, 2.82, -65 + i * 3.8);
  // 御道两侧石栏
  for (const sx of [-1, 1]) {
    for (let i = 0; i <= 30; i++) {
      const z = -65 + i * 5;
      put(root, box(0.3, 1.1, 0.3), P.stone, sx * 8.5, 3.3, z);
      if (i < 30) put(root, box(0.14, 0.6, 4.7), P.stone, sx * 8.5, 3.2, z + 2.5);
    }
  }
  // 4) 牌坊（御道上）
  const arch = buildPaifang(P, { width: 18, scale: 1.05 });
  arch.group.position.set(0, 2.7, 20);
  root.add(arch.group);
  // 5) 主殿：三层须弥座 + 重檐庑殿（不设高度上限）
  const hall = buildGrandHall(P, { bays: 11, depth: 5, levels: 3, style: "wudian", doubleEave: true, scale: 1.25 });
  hall.group.position.set(0, 2.7, -30);
  root.add(hall.group);
  // 主殿月台前的铜龟、鹤（简化为石雕）
  for (const sx of [-1, 1]) {
    put(root, cyl(0.9, 1.3, 1.4, 8), P.stoneDark, sx * 10, 3.5, 8);
    put(root, new THREE.SphereGeometry(0.8, 10, 8), P.stone, sx * 10, 4.6, 8);
  }
  // 6) 后寝楼阁
  const rear = buildPavilion(P, { floors: 4, size: 18, style: "xieshan", scale: 1.15 });
  rear.group.position.set(0, 2.7, -78);
  root.add(rear.group);

  /* ---------- 两侧：钟鼓楼、宝塔、东西市 ---------- */
  // 钟鼓二楼（御道两侧，对称）
  for (const sx of [-1, 1]) {
    const t = buildPavilion(P, { floors: 3, size: 11, style: "xieshan", scale: 0.95 });
    t.group.position.set(sx * 34, 2.7, -8);
    root.add(t.group);
  }
  // 七层宝塔（城西北，制高点）
  const pagoda = buildPagoda(P, { floors: 7, size: 17, scale: 1.1 });
  pagoda.group.position.set(-52, 2.7, -62);
  root.add(pagoda.group);
  // 另一座小塔（东南，呼应）
  const pagoda2 = buildPagoda(P, { floors: 5, size: 12, scale: 0.85 });
  pagoda2.group.position.set(58, 0, 44);
  root.add(pagoda2.group);

  // 东西市：街市摊位与次一级宅院
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const z = 6 + i * 16;
      const house = buildGrandHall(P, {
        bays: 3 + (i % 2) * 2, depth: 2, levels: 1,
        style: i % 2 ? "xieshan" : "xuanshan", doubleEave: false, scale: 0.62,
      });
      house.group.position.set(sx * (44 + (i % 2) * 4), 0, z);
      house.group.rotation.y = sx > 0 ? -Math.PI / 2 : Math.PI / 2;
      root.add(house.group);
      // 宅院围墙
      put(root, box(2, 3.4, 26), P.wall, sx * (56), 1.7, z);
    }
  }
  // 横街（连通东西市）
  put(root, box(260, 0.14, 11), P.street, 0, 0.1, 22);
  put(root, box(260, 0.14, 9), P.street, 0, 0.1, -14);

  /* ---------- 曲水园林（东南） ---------- */
  addGarden(root, P, rnd, lamps, flags);

  /* ---------- 柳树、槐树（行道与河岸） ---------- */
  for (let i = -9; i <= 9; i++) {
    if (Math.abs(i) < 2) continue;
    for (const sx of [-1, 1]) {
      const t = makeWillow(P, 0.9 + rnd() * 0.3);
      t.position.set(sx * 15, 2.7, i * 8 + 4);
      root.add(t);
    }
  }
  for (let i = -7; i <= 7; i++) {
    const t = makeWillow(P, 0.8 + rnd() * 0.4);
    t.position.set(i * 18, 0, 92 - 12);
    root.add(t);
  }

  /* ---------- 灯火信号层：沿街灯笼与旗幡（密集，营造万家灯火） ---------- */
  const lanternGeo = new THREE.SphereGeometry(0.55, 10, 8);
  const addLamp = (x: number, y: number, z: number, s = 1) => {
    const lamp = put(root, lanternGeo, P.lantern, x, y, z);
    lamp.scale.setScalar(s);
    lamp.userData.lamp = true;
    lamps.push(lamp);
  };
  for (let i = -9; i <= 9; i++) {
    for (const sx of [-1, 1]) {
      addLamp(sx * 9.5, 5.4, i * 9 + 4);
      if (i % 2 === 0) addLamp(sx * 9.5, 4.2, i * 9 + 4, 0.8);
      if (i % 2 === 0) {
        const flag = makeFlag(P, sx * 12, 22, i * 9 + 4);
        dynamic.add(flag);
        flags.push(flag);
      }
    }
  }
  // 宫墙灯笼（沿墙转角与门侧）
  for (let i = -5; i <= 5; i++) {
    const z = -30 + i * 13;
    addLamp(-75.5, 9.5, z, 1.1);
    addLamp(75.5, 9.5, z, 1.1);
    const x = i * 14;
    addLamp(x, 9.5, -105.5, 1.1);
    if (Math.abs(i) > 1) addLamp(x, 9.5, 45.5, 1.1);
  }
  // 牌坊与桥头灯笼
  for (const sx of [-1, 1]) {
    addLamp(sx * 8, 8.5, 20, 1.2);
    addLamp(sx * 8, 8.5, 80, 1.2);
    addLamp(sx * 7, 5.5, 92, 1.2);
  }
  // 东西市摊位灯笼
  for (const sx of [-1, 1]) for (let i = 0; i < 6; i++)
    addLamp(sx * (39 + (i % 2) * 3), 3.4, 6 + i * 12, 0.9);
  // 建筑内所有发光窗归入信号层
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && o.userData.lamp) lamps.push(o as THREE.Mesh);
  });

  /* ---------- 游船 ---------- */
  for (let i = 0; i < 5; i++) {
    const b = makeBoat(P);
    b.position.set(-90 + i * 42, 0.2, 92 + (i % 2 ? 3 : -3));
    b.rotation.y = (rnd() - 0.5) * 0.4;
    dynamic.add(b);
    boats.push(b);
  }

  /* ---------- 居民（均匀色板、统一比例） ---------- */
  for (let i = 0; i < 48; i++) {
    const c = makeCitizen(P, rnd());
    const onStreet = rnd() > 0.35;
    c.position.set(onStreet ? (rnd() - 0.5) * 14 : (rnd() - 0.5) * 120, 2.8, -70 + rnd() * 150);
    c.userData.speed = 0.8 + rnd() * 1.4;
    c.userData.phase = rnd() * Math.PI * 2;
    c.userData.onStreet = onStreet;
    dynamic.add(c);
    citizens.push(c);
  }

  return { root, dynamic, lamps, flags, boats, citizens, height: hall.height };
}

/* ==================== 场景道具 ==================== */

/** 石拱桥：真正带拱洞与栏杆 */
function addBridge(root: THREE.Group, P: DreamPalette, x: number, z: number,
  span: number, width: number, arches: number): void {
  const deckY = 3.2;
  put(root, box(width, 1.0, span + 8), P.stoneDark, x, deckY - 0.5, z);
  put(root, box(width - 0.6, 0.25, span + 8), P.stone, x, deckY + 0.1, z);
  // 拱券（半圆）
  for (let i = 0; i < arches; i++) {
    const az = z - span / 2 + (span * (i + 0.5)) / arches;
    const r = (span / arches) * 0.42;
    const arch = new THREE.Mesh(
      new THREE.TorusGeometry(r, 0.45, 8, 20, Math.PI), P.stone);
    arch.position.set(x, deckY - 0.6 - r * 0.15, az);
    arch.rotation.y = Math.PI / 2;
    arch.rotation.z = Math.PI;
    root.add(arch);
  }
  // 望柱栏板
  const posts = Math.round((span + 8) / 3);
  for (let i = 0; i <= posts; i++) {
    const pz = z - (span + 8) / 2 + ((span + 8) * i) / posts;
    for (const sx of [-1, 1]) {
      put(root, box(0.4, 1.5, 0.4), P.stone, x + sx * (width / 2 - 0.3), deckY + 0.85, pz);
      if (i < posts) put(root, box(0.16, 0.7, (span + 8) / posts - 0.3), P.stone,
        x + sx * (width / 2 - 0.3), deckY + 0.75, pz + (span + 8) / posts / 2);
    }
  }
}

/** 园林：曲水、太湖石、荷池、亭榭、竹林 */
function addGarden(root: THREE.Group, P: DreamPalette, rnd: () => number,
  lamps: THREE.Mesh[], flags: THREE.Object3D[]): void {
  const cx = 78, cz = 44;
  // 池塘（不规则叠加）
  for (let i = 0; i < 5; i++) {
    const r = 14 + rnd() * 8;
    const w = put(root, cyl(r * 0.6, r, 0.12, 12), P.water, cx + (rnd() - 0.5) * 20, 0.12, cz + (rnd() - 0.5) * 16);
    w.castShadow = false;
  }
  // 太湖石假山
  for (let i = 0; i < 14; i++) {
    const h = 2 + rnd() * 5;
    const rock = put(root, cyl(0.3 + rnd(), 1.2 + rnd() * 1.5, h, 6), P.stoneDark,
      cx + (rnd() - 0.5) * 48, h / 2, cz + (rnd() - 0.5) * 44);
    rock.rotation.set(rnd() * 0.3, rnd() * 3, rnd() * 0.3);
  }
  // 荷花
  for (let i = 0; i < 30; i++) {
    const x = cx + (rnd() - 0.5) * 44, z = cz + (rnd() - 0.5) * 36;
    const leaf = put(root, cyl(0.8 + rnd() * 0.5, 0.8 + rnd() * 0.5, 0.06, 8), P.willow, x, 0.2, z);
    leaf.castShadow = false;
    if (rnd() > 0.5) put(root, new THREE.SphereGeometry(0.35, 8, 6), P.lotus, x, 0.5, z);
  }
  // 亭榭
  const gazebo = buildGazebo(P, { size: 7 });
  gazebo.group.position.set(cx + 12, 0, cz - 16);
  root.add(gazebo.group);
  // 竹林
  for (let i = 0; i < 26; i++) {
    const x = cx + 34 + (rnd() - 0.5) * 14, z = cz + (rnd() - 0.5) * 46;
    const h = 6 + rnd() * 5;
    put(root, cyl(0.12, 0.16, h, 6), P.bamboo, x, h / 2, z);
    for (let k = 0; k < 3; k++)
      put(root, cyl(0.03, 0.12, 1.8, 5), P.bamboo, x + (rnd() - 0.5) * 1.4, h * (0.6 + k * 0.14), z + (rnd() - 0.5) * 1.4)
        .rotation.z = (rnd() - 0.5) * 0.8;
  }
  // 曲桥
  for (let i = 0; i < 8; i++) {
    const z = cz - 6 + i * 2.4;
    const x = cx + Math.sin(i * 0.6) * 6;
    put(root, box(3.2, 0.3, 2.6), P.stone, x, 0.5, z);
  }
}

function makeWillow(P: DreamPalette, scale: number): THREE.Group {
  const g = new THREE.Group();
  const h = 5 * scale;
  put(g, cyl(0.18 * scale, 0.3 * scale, h, 7), P.trunk, 0, h / 2, 0);
  // 下垂枝条
  const rnd = mulberry32(Math.floor(h * 1000));
  for (let i = 0; i < 9; i++) {
    const th = (i / 9) * Math.PI * 2;
    const r = 1.7 * scale;
    const x = Math.cos(th) * r, z = Math.sin(th) * r;
    beam(g, P.willow, [0, h, 0], [x, h + 0.4 * scale, z], 0.1 * scale);
    for (let k = 0; k < 3; k++) {
      const droop = (1.4 + rnd() * 1.6) * scale;
      beam(g, P.willow, [x, h + 0.4 * scale, z],
        [x + Math.cos(th) * 0.5 * scale, h + 0.4 * scale - droop, z + Math.sin(th) * 0.5 * scale], 0.06 * scale);
    }
  }
  const crown = put(g, new THREE.SphereGeometry(2.2 * scale, 9, 7), P.willow, 0, h + 0.3 * scale, 0);
  crown.scale.y = 0.62;
  return g;
}

function makeFlag(P: DreamPalette, x: number, y: number, z: number): THREE.Group {
  const g = new THREE.Group();
  put(g, cyl(0.08, 0.1, 7, 6), P.woodDark, 0, 3.5, 0);
  const cloth = put(g, box(1.8, 2.6, 0.06), P.flag, 0.9, 5.2, 0);
  cloth.material = P.flag;
  g.position.set(x, y, z);
  g.userData.cloth = cloth;
  return g;
}

function makeBoat(P: DreamPalette): THREE.Group {
  const g = new THREE.Group();
  const hull = put(g, cyl(0.9, 1.4, 5, 8), P.woodDark, 0, 0.5, 0);
  hull.rotation.x = Math.PI / 2;
  hull.scale.set(1, 1, 0.5);
  put(g, box(1.4, 1.0, 2.4), P.wood, 0, 1.2, 0);
  const lamp = put(g, new THREE.SphereGeometry(0.3, 8, 6), P.lantern, 0, 2.0, 0);
  lamp.userData.lamp = true;
  return g;
}

function makeCitizen(P: DreamPalette, r: number): THREE.Group {
  const g = new THREE.Group();
  const robe = P.robe[Math.floor(r * P.robe.length) % P.robe.length];
  put(g, cyl(0.28, 0.42, 1.0, 8), robe, 0, 0.5, 0);            // 身
  put(g, new THREE.SphereGeometry(0.2, 8, 6), P.skin, 0, 1.22, 0); // 头
  put(g, cyl(0.26, 0.26, 0.16, 8), P.woodDark, 0, 1.4, 0);      // 发髻
  return g;
}
