import * as THREE from "three";
import { Daylight } from "./daylight";
import { StyleSky } from "./sky";
import { Post } from "./post";
import { installChunks } from "./glsl";
import { PHASE_COLORS, STYLE, phase3 } from "./config";

export interface RenderStyleOptions {
  /** 初始是否启用电影风格；false 时走 three 原生渲染路径（用于新旧对比） */
  enabled?: boolean;
  /** 渲染分辨率倍率（1 = canvas 像素 * pixelRatio）；低配可设 0.75 */
  resolutionScale?: number;
  /** MSAA 采样数（0/2/4） */
  samples?: number;
}

/**
 * 电影级渲染风格门面。与都城模型完全解耦：
 *  - 大气/云影通过全局 ShaderChunk 注入，作用于所有材质；
 *  - 天空是独立跟随相机的解析天空球；
 *  - 后处理是一条独立管线，接管 renderer 的最终输出。
 *
 * 使用：
 *   const style = new RenderStyle();
 *   style.init(renderer, scene);           // 安装注入并替换天空
 *   style.setSize(w, h);
 *   style.setDayPhase(p);
 *   style.render(scene, camera, elapsed, focus); // 替代 renderer.render(...)，focus=场景中心
 *
 * 开关：setEnabled(false) 走 three 原生路径，shader 内的 rsStyleOn=0 让雾/光回退，
 * 天空切回原渐变球，无需重编译。
 */
export class RenderStyle {
  readonly daylight = new Daylight();
  readonly sky = new StyleSky();
  readonly post = new Post(this.daylight);

  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private legacySky: THREE.Object3D | null = null;
  private installed = false;
  private enabled: boolean;
  private resolutionScale: number;
  private samples: number;
  private w = 1;
  private h = 1;
  private phase = 0.12;
  private elapsed = 0;
  private sunCol = new THREE.Color();
  private tmpCol = new THREE.Color();

  constructor(opts: RenderStyleOptions = {}) {
    this.enabled = opts.enabled ?? true;
    this.resolutionScale = opts.resolutionScale ?? 1;
    this.samples = opts.samples ?? 4;
  }

  /** 安装全局注入；把原天空球换成风格天空球（原球保留但隐藏，供关闭时回退） */
  init(renderer: THREE.WebGLRenderer, scene: THREE.Scene, legacySky?: THREE.Object3D): void {
    if (this.installed) return;
    this.installed = true;
    this.renderer = renderer;
    this.scene = scene;
    this.legacySky = legacySky ?? null;

    installChunks(THREE, STYLE.cloudTileMeters);
    // 所有材质共享风格 uniform（含开关 rsStyleOn）
    const feed = this.daylight.feed.bind(this.daylight);
    THREE.Material.prototype.onBeforeCompile = function (shader: THREE.WebGLProgramParametersWithUniforms) {
      feed(shader.uniforms as unknown as Record<string, THREE.IUniform>);
    };

    scene.add(this.sky.mesh);
    if (this.legacySky) this.legacySky.visible = false;
    this.post.init(renderer);

    // 风格层自行做 ACES + gamma，renderer 保持线性输出，避免双重转换
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.applyPhaseInternal(this.phase);
  }

  setSize(cssW: number, cssH: number, pixelRatio: number): void {
    this.w = Math.max(2, Math.floor(cssW * pixelRatio * this.resolutionScale));
    this.h = Math.max(2, Math.floor(cssH * pixelRatio * this.resolutionScale));
    this.post.size(this.w, this.h, this.samples);
  }

  /** phase: 0=正午 0.5=黄昏 1=深夜 */
  setDayPhase(p: number): void {
    this.phase = THREE.MathUtils.clamp(p, 0, 1);
    this.applyPhaseInternal(this.phase);
  }

  private applyPhaseInternal(p: number): void {
    this.sky.apply(p);
    this.daylight.apply(p, this.elapsed);
    // 夜晚降低 bloom / 神光，让灯火成为主角
    phase3(PHASE_COLORS.sunColDay, PHASE_COLORS.sunColDusk, PHASE_COLORS.sunColNight, p, this.tmpCol);
    this.sunCol.copy(this.tmpCol);
    const night = THREE.MathUtils.smoothstep(p, 0.62, 0.95);
    this.post.opts.god = STYLE.god * (1 - night * 0.85);
    this.post.opts.shaft = STYLE.shaft * (1 - night * 0.9);
    this.post.opts.exposure = p <= 0.5
      ? STYLE.exposure
      : THREE.MathUtils.lerp(STYLE.exposure, PHASE_COLORS.expoNight, (p - 0.5) * 2);
  }

  setIsEnabled(on: boolean): void {
    this.enabled = on;
    (this.daylight.U.rsStyleOn.value as number) = on ? 1 : 0;
    if (!this.installed) return;
    this.sky.mesh.visible = on;
    if (this.legacySky) this.legacySky.visible = !on;
    // 关闭时恢复 renderer 自身的色调映射（原生路径由 three 处理）
    this.renderer.toneMapping = on ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = on ? 1 : 1.15;
    this.renderer.outputColorSpace = on ? THREE.LinearSRGBColorSpace : THREE.SRGBColorSpace;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  /** 主场景绘制统计（风格开启时从后处理管线取，关闭时从 renderer 取） */
  getDrawStats(): { calls: number; triangles: number } {
    if (this.enabled && this.installed) {
      return { calls: this.post.lastDrawCalls, triangles: this.post.lastTriangles };
    }
    const info = this.renderer.info.render;
    return { calls: info.calls, triangles: info.triangles };
  }

  /**
   * 渲染一帧。enabled=true 走完整风格管线；否则退回 three 原生渲染。
   * focus: 场景中心（相机看向的目标），作为大气透视的距离参考点，与相机站位解耦。
   */
  render(scene: THREE.Scene, camera: THREE.Camera, elapsed: number, focus?: THREE.Vector3): void {
    this.elapsed = elapsed;
    if (focus) (this.daylight.U.rsFogOrigin.value as THREE.Vector3).copy(focus);
    this.sky.follow(camera);
    if (!this.enabled || !this.installed) {
      this.renderer.setRenderTarget(null);
      this.renderer.render(scene, camera);
      return;
    }
    // 云影持续漂移（只需刷新时间与云影偏移，相位相关状态已在 setDayPhase 时算好）
    this.daylight.apply(this.phase, elapsed);
    this.post.render(scene, camera, elapsed, this.sunCol);
  }

  dispose(): void {
    this.sky.dispose();
    this.daylight.dispose();
    this.post.dispose();
    if (this.installed && this.scene) this.scene.remove(this.sky.mesh);
  }
}
