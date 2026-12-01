import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** 通用体块工具：所有建筑与道具都由基础几何拼接，硬边微缩模型质感 */
export function put(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  shadow = true,
): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

export const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
export const cyl = (rt: number, rb: number, h: number, seg = 10) =>
  new THREE.CylinderGeometry(rt, rb, h, seg);
export const cone = (r: number, h: number, seg = 7) => new THREE.ConeGeometry(r, h, seg);

/** 两点之间的梁，用于戗脊等斜构件 */
export function beam(
  parent: THREE.Object3D,
  mat: THREE.Material,
  p1: [number, number, number],
  p2: [number, number, number],
  thickness: number,
): THREE.Mesh {
  const a = new THREE.Vector3(...p1);
  const b = new THREE.Vector3(...p2);
  const dir = b.clone().sub(a);
  const len = dir.length();
  const mesh = put(parent, box(thickness, len, thickness), mat, 0, 0, 0);
  mesh.position.copy(a.add(b).multiplyScalar(0.5));
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

/**
 * 屋面高度场：举折曲面 + 四角飞檐 + 瓦楞微起伏。
 * rx 是正脊半长占 a 的比例（硬山接近全长、庑殿最短），
 * 屋面网格与戗脊共用本函数，保证脊线贴合曲面、不悬空。
 */
export function roofHeight(
  x: number,
  z: number,
  a: number,
  b: number,
  H: number,
  L: number,
  rx: number,
  pitch: number,
): number {
  const ax = Math.abs(x);
  const az = Math.abs(z);
  const u = ax / a;
  const v = az / b;
  const dx = Math.max(0, ax - rx) / Math.max(a - rx, 1e-3);
  // 切比雪夫距离：越过正脊端点后四坡成棱，形成歇山/庑殿的转角
  const t = Math.min(1, Math.max(v, dx));
  const sag = H * Math.pow(Math.max(0, 1 - t), 1.5); // 近脊陡、近檐缓
  const fly = L * Math.pow(u * v, 3.2);              // 只在四角起翘
  const tile = 0.045 * Math.cos((x / pitch) * Math.PI * 2) * Math.max(0, 1 - t);
  return sag + fly + tile;
}

/** 生成带瓦楞明暗顶点色的屋面几何 */
export function roofGeo(
  a: number,
  b: number,
  H: number,
  L: number,
  rx: number,
  pitch: number,
  edgeDrop: number,
): THREE.BufferGeometry {
  const nx = Math.max(80, Math.min(200, Math.round((a * 2) / pitch * 2.4)));
  const ny = 26;
  const P: number[] = [];
  const I: number[] = [];
  const C: number[] = [];
  const h = (x: number, z: number) => roofHeight(x, z, a, b, H, L, rx, pitch);
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const x = -a + (2 * a * i) / nx;
      const z = -b + (2 * b * j) / ny;
      P.push(x, h(x, z), z);
      const shade = 0.88 + 0.12 * Math.cos((x / pitch) * Math.PI * 2);
      C.push(shade, shade, shade);
    }
  }
  const id = (i: number, j: number) => j * (nx + 1) + i;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const p = id(i, j), q = id(i + 1, j), r = id(i, j + 1), s = id(i + 1, j + 1);
      I.push(p, r, q, q, r, s);
    }
  }
  // 檐口裙边：沿边界向下挤出，形成檐板厚度
  const border: number[] = [];
  for (let i = 0; i <= nx; i++) border.push(id(i, 0));
  for (let j = 1; j <= ny; j++) border.push(id(nx, j));
  for (let i = nx - 1; i >= 0; i--) border.push(id(i, ny));
  for (let j = ny - 1; j >= 1; j--) border.push(id(0, j));
  for (let k = 0; k < border.length; k++) {
    const p = border[k], q = border[(k + 1) % border.length], n = P.length / 3;
    P.push(P[p * 3], P[p * 3 + 1], P[p * 3 + 2]);
    P.push(P[q * 3], P[q * 3 + 1], P[q * 3 + 2]);
    P.push(P[p * 3], P[p * 3 + 1] - edgeDrop, P[p * 3 + 2]);
    P.push(P[q * 3], P[q * 3 + 1] - edgeDrop, P[q * 3 + 2]);
    C.push(0.72, 0.72, 0.72, 0.72, 0.72, 0.72, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5);
    I.push(n, n + 2, n + 1, n + 1, n + 2, n + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(C, 3));
  g.setIndex(I);
  g.computeVertexNormals();
  return g;
}

/** 戗脊：从正脊端点沿对角线逐段贴合高度场，避免直线悬空 */
export function ridgeLine(
  parent: THREE.Object3D,
  mat: THREE.Material,
  a: number,
  b: number,
  H: number,
  L: number,
  rx: number,
  ya: number,
  sx: number,
  sz: number,
): void {
  const N = 8;
  const step = (a - rx) / N;
  let prev: [number, number, number] | null = null;
  for (let i = 0; i <= N; i++) {
    const x = rx + step * i;
    const z = b * (i / N);
    const y = ya + roofHeight(x, z, a, b, H, L, rx, 0.62) + 0.09;
    const cur: [number, number, number] = [sx * x, y, sz * z];
    if (prev) beam(parent, mat, prev, cur, 0.15);
    prev = cur;
  }
}

/**
 * 把一个静态 Group 下所有普通网格按材质合批（保留 InstancedMesh 不动）。
 * 用于街道、树木、摊位、城墙等共享同一套场景材质的环境物。
 */
export function batchStatic(root: THREE.Group): void {
  // 关键：先刷新整棵树的 matrixWorld，否则子节点的父链变换是陈旧的，
  // 合批会把带 position/rotation 的 Group 下的几何压到原点。
  root.updateMatrixWorld(true);
  const buckets = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[] }>();
  const collect = (node: THREE.Object3D) => {
    for (const child of [...node.children]) {
      const mesh = child as THREE.Mesh;
      if ((mesh as THREE.InstancedMesh).isInstancedMesh) continue;
      if (mesh.isMesh) {
        const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        mesh.updateMatrixWorld(true);
        const geo = mesh.geometry.clone();
        // 烘焙相对 root 的世界变换
        const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
        geo.applyMatrix4(inv.multiply(mesh.matrixWorld));
        // 统一属性：删 uv、补 color，保证可合并
        geo.deleteAttribute("uv");
        geo.deleteAttribute("uv1");
        geo.deleteAttribute("uv2");
        if (!geo.getAttribute("color")) {
          const n = geo.getAttribute("position").count;
          geo.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(n * 3).fill(1), 3));
        }
        mesh.geometry.dispose();
        node.remove(mesh);
        const key = mat.uuid;
        let b = buckets.get(key);
        if (!b) { b = { mat, geos: [] }; buckets.set(key, b); }
        b.geos.push(geo);
      } else if (child.children.length) {
        collect(child);
      }
    }
  };
  collect(root);
  // 清理空 Group
  for (const child of [...root.children])
    if (!(child as THREE.Mesh).isMesh && child.children.length === 0) root.remove(child);
  for (const b of buckets.values()) {
    const merged = mergeGeometries(b.geos, false);
    for (const g of b.geos) g.dispose();
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, b.mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
  }
}

/** 递归释放几何体（材质由调色板统一释放） */
export function disposeGeometries(root: THREE.Object3D): void {
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
  });
}
