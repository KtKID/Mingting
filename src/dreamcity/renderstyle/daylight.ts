import * as THREE from "three";
import { PHASE_COLORS, STYLE, clamp, lerp, phase3, smoothstep } from "./config";

/**
 * 云影场 + 日光状态。移植自 crimson-loong 05_glsl.js 的 Daylight，砍掉了 storm / tear /
 * dusk line / lightning 等剧情事件，只保留「漂移的积云阴影 + 随昼夜移动的太阳」这条纯风格线。
 *
 * 产出：
 *  - tex：一张循环平铺的云影图（R=直射通透度, G=云缘散射, B=预留, A=255）
 *  - U：注入到所有材质的 uniform（rsCloudTex / rsA / rsB / rsC / rsSunDir / rsSunCol / rsSkyFill）
 *  - apply(phase, elapsed)：按昼夜相位与经过时间刷新全部状态
 */
export class Daylight {
  readonly U: Record<string, THREE.IUniform>;
  private tex: THREE.DataTexture;
  private tmpDir = new THREE.Vector3();
  private tmpCol = new THREE.Color();
  private skyFill = new THREE.Color();

  // 烘焙参数（128² 足够：云影本就柔和，省内存与加载时间）
  private readonly N = 128;

  constructor() {
    const N = this.N;
    const px = new Uint8Array(N * N * 4);
    // 可平铺的 value noise：用周期索引，保证左右上下无缝
    const hash = (x: number, y: number, s: number) => {
      let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177);
      n = Math.imul(n ^ (n >>> 13), 1274126177);
      return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
    };
    const vnoise = (u: number, v: number, f: number, s: number) => {
      const x = u * f, y = v * f, xi = Math.floor(x), yi = Math.floor(y);
      let fx = x - xi, fy = y - yi;
      fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
      const x0 = ((xi % f) + f) % f, x1 = (x0 + 1) % f, y0 = ((yi % f) + f) % f, y1 = (y0 + 1) % f;
      return lerp(lerp(hash(x0, y0, s), hash(x1, y0, s), fx), lerp(hash(x0, y1, s), hash(x1, y1, s), fx), fy);
    };

    // 抖动网格上的柔和云团：大团 + 小团叠加，沿一个风向略微拉长
    type Blob = { u: number; v: number; r: number; e: number };
    const blobs: Blob[] = [];
    const R = (s: number) => hash(s, s * 7 + 1, 91);
    for (const [cells, density, rmin, rmax] of [
      [5, 0.16, 0.10, 0.19],
      [11, 0.34, 0.045, 0.085],
    ] as const) {
      const cell = 1 / cells;
      for (let cj = 0; cj < cells; cj++) for (let ci = 0; ci < cells; ci++) {
        if (R(ci * 131 + cj * 17 + cells * 997) < density) continue;
        const jx = (hash(ci, cj, 11) - 0.5) * 0.6;
        const jy = (hash(ci, cj, 12) - 0.5) * 0.6;
        blobs.push({
          u: (ci + 0.5 + jx) * cell,
          v: (cj + 0.5 + jy) * cell,
          r: lerp(rmin, rmax, hash(ci, cj, 13)),
          e: lerp(1.0, 1.5, hash(ci, cj, 14)),
        });
      }
    }
    // 主风向：与 STYLE.cloudDrift 同向，云团沿风向拉长
    const wd = STYLE.cloudDrift.clone().normalize();

    const inside = (q: Blob, u: number, v: number) => {
      let du = u - q.u, dv = v - q.v;
      du -= Math.round(du); dv -= Math.round(dv);
      if (Math.abs(du) > 0.35 || Math.abs(dv) > 0.35) return -1e3;
      const al = (du * wd.x + dv * wd.y) / q.e; // 顺风向
      const ac = -du * wd.y + dv * wd.x;         // 横风向
      return q.r - Math.hypot(al, ac);
    };

    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const u = (i + 0.5) / N, v = (j + 0.5) / N;
      let m = -1e3;
      for (const q of blobs) m = Math.max(m, inside(q, u, v));
      // m>0 在云内。ragged 扰动边缘，避免出现完美圆形
      const rag = (0.55 * vnoise(u, v, 16, 1) + 0.30 * vnoise(u, v, 33, 2) + 0.15 * vnoise(u, v, 64, 3) - 0.5) * 0.06;
      const edge = m + rag;
      const cover = 1 - smoothstep(-0.012, 0.012, edge); // 1=有云, 0=晴
      const rimRough = vnoise(u, v, 8, 7);
      const k = (j * N + i) * 4;
      px[k] = Math.round((1 - cover) * 255);              // R: 直射通透度
      px[k + 1] = Math.round(smoothstep(0.0, 0.03, edge) * (1 - smoothstep(0.03, 0.08, edge)) * rimRough * 255); // G: 云缘散射
      px[k + 2] = 0;
      px[k + 3] = 255;
    }

    this.tex = new THREE.DataTexture(px, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.tex.wrapS = this.tex.wrapT = THREE.RepeatWrapping;
    this.tex.minFilter = this.tex.magFilter = THREE.LinearFilter;
    this.tex.generateMipmaps = false;
    this.tex.needsUpdate = true;

    this.U = {
      rsCloudTex: { value: this.tex },
      rsA: { value: new THREE.Vector4() }, // offU, offV, cloud, dusk
      rsB: { value: new THREE.Vector4() }, // 1/fogHeight, fogMist, fogAir, 0
      rsC: { value: new THREE.Vector4() }, // sunTint-1, flash
      rsSunDir: { value: new THREE.Vector3() },
      rsSunCol: { value: new THREE.Color() },
      rsSkyFill: { value: new THREE.Color() },
      rsFogOrigin: { value: new THREE.Vector3() }, // 雾距离参考点（场景中心），由 render 每帧写入
      rsStyleOn: { value: 1 }, // 1=电影风格 0=回退到 three 原生雾/光照
    };
  }

  /** 把所有 uniform 挂到某个材质的 shader.uniforms 上（onBeforeCompile 里调用） */
  feed(u: Record<string, THREE.IUniform>): void {
    for (const k in this.U) u[k] = this.U[k];
  }

  /**
   * phase: 0=正午 0.5=黄昏 1=深夜；elapsed: 经过秒数（驱动云影漂移）
   */
  apply(phase: number, elapsed: number): void {
    const p = clamp(phase, 0, 1);
    const A = this.U.rsA.value as THREE.Vector4;
    const B = this.U.rsB.value as THREE.Vector4;
    const C = this.U.rsC.value as THREE.Vector4;

    // 云影漂移：UV = -drift * t / tileMeters
    A.x = -STYLE.cloudDrift.x * elapsed / STYLE.cloudTileMeters;
    A.y = -STYLE.cloudDrift.y * elapsed / STYLE.cloudTileMeters;
    // 夜里没有直射阳光，云影随之消失
    A.z = STYLE.cloud * (1 - smoothstep(0.72, 0.96, p));
    A.w = smoothstep(0.22, 0.62, p);

    B.set(1 / STYLE.fogHeight, STYLE.fogMist, STYLE.fogAir, 0);

    // 太阳方向 / 颜色随昼夜插值
    phase3(PHASE_COLORS.sunDirDay, PHASE_COLORS.sunDirDusk, PHASE_COLORS.sunDirNight, p, this.tmpDir).normalize();
    phase3(PHASE_COLORS.sunColDay, PHASE_COLORS.sunColDusk, PHASE_COLORS.sunColNight, p, this.tmpCol);
    (this.U.rsSunDir.value as THREE.Vector3).copy(this.tmpDir);
    (this.U.rsSunCol.value as THREE.Color).copy(this.tmpCol);
    // sunTint 相对基准色的偏移（供 rsSunK 里 vec3(1)+rsC.rgb 使用）
    C.set(this.tmpCol.r / STYLE.sunColor.r - 1, this.tmpCol.g / STYLE.sunColor.g - 1, this.tmpCol.b / STYLE.sunColor.b - 1, 0);

    // 雾散射天空色：白天亮蓝，入夜转深蓝
    phase3(PHASE_COLORS.skyFillDay, PHASE_COLORS.skyFillDay, PHASE_COLORS.skyFillNight, p, this.skyFill);
    (this.U.rsSkyFill.value as THREE.Color).copy(this.skyFill);
  }

  dispose(): void {
    this.tex.dispose();
  }
}
