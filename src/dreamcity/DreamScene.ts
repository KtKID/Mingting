import * as THREE from "three";
import { batchStatic } from "../city3d/geometry";
import { makeDreamPalette, type DreamPalette } from "./palette";
import { buildWorld, type World } from "./world";
import { RenderStyle } from "./renderstyle";

export interface DreamMetrics {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
}

export interface DreamCallbacks {
  onMetrics?: (m: DreamMetrics) => void;
  onTime?: (t: number) => void;
}

/** 渲染风格档位：cinematic=电影级风格（默认），native=three 原生平涂（用于对比） */
export type RenderStyleMode = "cinematic" | "native";

/** 电影机位：全部为 orthographic，正交俯视微缩感 + 低角度 */
interface Shot {
  name: string;
  theta: number;   // 水平角
  phi: number;     // 天顶角（越小越平视）
  dist: number;    // 视野半径
  target: [number, number, number];
}

const SHOTS: Shot[] = [
  { name: "都城全景", theta: 0.72, phi: 0.92, dist: 150, target: [0, 6, -10] },
  { name: "中轴御道", theta: 0.0, phi: 1.24, dist: 78, target: [0, 12, -18] },
  { name: "大殿仰观", theta: 0.45, phi: 1.36, dist: 52, target: [0, 16, -28] },
  { name: "塔影园林", theta: 1.9, phi: 1.05, dist: 70, target: [20, 8, 10] },
  { name: "朱雀门", theta: 3.14, phi: 1.3, dist: 54, target: [0, 8, 80] },
];

export class DreamScene {
  readonly camera: THREE.OrthographicCamera;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private palette: DreamPalette;
  private world: World;
  private sun!: THREE.DirectionalLight;
  private hemi!: THREE.HemisphereLight;
  private ambient!: THREE.AmbientLight;
  private skyMesh!: THREE.Mesh;
  private style!: RenderStyle;
  private cb: DreamCallbacks;
  private canvas: HTMLCanvasElement;
  private clock = new THREE.Clock();
  private raf = 0;
  private started = false;
  private disposed = false;

  // 相机状态（平滑插值）
  private orbit = { theta: SHOTS[0].theta, phi: SHOTS[0].phi, dist: SHOTS[0].dist, target: new THREE.Vector3(...SHOTS[0].target) };
  private goal = { theta: SHOTS[0].theta, phi: SHOTS[0].phi, dist: SHOTS[0].dist, target: new THREE.Vector3(...SHOTS[0].target) };
  private shotIndex = 0;
  private cruising = false;
  private cruiseTimer = 0;

  // 昼夜 0=正午 1=深夜
  private dayPhase = 0.12;
  private goalDayPhase = 0.12;
  private lampOn = 0;

  // 帧统计
  private frames = 0;
  private acc = 0;
  private elapsed = 0;

  private onVisibility = () => { if (document.hidden) this.pause(); else this.start(); };
  private resize = () => this.doResize();

  constructor(canvas: HTMLCanvasElement, cb: DreamCallbacks = {}) {
    this.canvas = canvas;
    this.cb = cb;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false,
      powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.palette = makeDreamPalette();
    this.world = buildWorld(this.palette);
    // 静态几何合批：大幅降低绘制调用（动态对象在 world.dynamic 不参与）
    batchStatic(this.world.root);
    this.scene.add(this.world.root, this.world.dynamic);

    // 正交相机：near 保持正常小正值即可。缩放不靠移动相机（那会让相机插进场景被 near 裁切），
    // 而靠收窄视野（见 update 里 left/right/top/bottom），相机恒定站在场景外，永远不会内裁切。
    // far=2000 > 天空球半径 900。透视相机 near=0 会破坏深度缓冲，正交虽可用 0 但无必要。
    this.camera = new THREE.OrthographicCamera(-150, 150, 150, -150, 1, 2000);
    this.setupSky();
    this.setupLights();
    // 电影级渲染风格：全局大气注入 + 解析天空 + 后处理。传原天空球供关闭时回退。
    this.style = new RenderStyle({ enabled: true });
    this.style.init(this.renderer, this.scene, this.skyMesh);
    this.bindInput();
    this.applyDayPhase(this.dayPhase);
    this.doResize();
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("resize", this.resize);
  }

  /* ---------- 天空：垂直渐变的巨大球壳 ---------- */
  private setupSky(): void {
    const geo = new THREE.SphereGeometry(900, 24, 16);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        top: { value: new THREE.Color(0x2c4a6e) },
        mid: { value: new THREE.Color(0xc8b79a) },
        bot: { value: new THREE.Color(0xe8d9bd) },
      },
      vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `
        uniform vec3 top; uniform vec3 mid; uniform vec3 bot; varying vec3 vP;
        void main(){
          float h = normalize(vP).y;
          vec3 c = h > 0.0 ? mix(mid, top, pow(h, 0.65)) : mix(mid, bot, pow(-h, 0.8));
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    this.skyMesh = new THREE.Mesh(geo, mat);
    this.skyMesh.frustumCulled = false;
    this.scene.add(this.skyMesh);
    this.scene.fog = new THREE.Fog(0xd9cbb0, 320, 780);
  }

  private setupLights(): void {
    this.hemi = new THREE.HemisphereLight(0xdfe8f2, 0x8a8065, 0.85);
    this.scene.add(this.hemi);
    this.ambient = new THREE.AmbientLight(0xffe9cc, 0.18);
    this.scene.add(this.ambient);
    this.sun = new THREE.DirectionalLight(0xffe0b0, 2.1);
    this.sun.position.set(-150, 130, 90);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const c = this.sun.shadow.camera;
    c.left = -230; c.right = 230; c.top = 230; c.bottom = -230; c.near = 1; c.far = 600;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.6;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);
    // 冷色补光（与暖阳对比）
    const fill = new THREE.DirectionalLight(0x9db8d8, 0.35);
    fill.position.set(120, 60, -80);
    this.scene.add(fill);
  }

  /** 昼夜与灯火联动 */
  private applyDayPhase(p: number): void {
    const u = this.skyMesh.material as THREE.ShaderMaterial;
    // 黄昏色 → 夜色
    const topDay = new THREE.Color(0x3f6a9a), topNight = new THREE.Color(0x0a1430);
    const midDay = new THREE.Color(0xead9b8), midNight = new THREE.Color(0x2a2f52);
    const botDay = new THREE.Color(0xf0e2c6), botNight = new THREE.Color(0x1a2038);
    (u.uniforms.top.value as THREE.Color).copy(topDay).lerp(topNight, p);
    (u.uniforms.mid.value as THREE.Color).copy(midDay).lerp(midNight, p);
    (u.uniforms.bot.value as THREE.Color).copy(botDay).lerp(botNight, p);
    (this.scene.fog as THREE.Fog).color.copy(botDay).lerp(botNight, p);
    // 太阳：落下 + 变红变暗
    this.sun.position.set(-150 + p * 90, 130 - p * 116, 90 - p * 30);
    this.sun.intensity = 2.1 * Math.pow(1 - p, 1.5);
    (this.sun.color as THREE.Color).setHex(0xffe0b0).lerp(new THREE.Color(0xff8a4a), p * 0.7);
    this.hemi.intensity = 0.85 * (1 - p * 0.92);
    this.ambient.intensity = 0.18 * (1 - p * 0.55);
    this.renderer.toneMappingExposure = 1.15 - p * 0.34;
    // 灯火：黄昏后渐次点亮（灯笼与窗灯共享材质，直接设材质避免重复）
    const lamps = Math.max(0, Math.min(1, (p - 0.28) / 0.46));
    this.lampOn = lamps;
    this.palette.lantern.emissiveIntensity = 0.35 + lamps * 2.4;
    this.palette.glow.emissiveIntensity = lamps * 2.2;
    // 夜色下灯火本身作为小光源感：提亮 emissive 色
    this.palette.lantern.emissive.setHex(lamps > 0.5 ? 0xff7a32 : 0xff5a26);
    // 风格层接管天空/雾/太阳色与后处理强度（原生路径的上面这些更新保留，供关闭风格时回退）
    this.style?.setDayPhase(p);
    this.cb.onTime?.(p);
  }

  /* ---------- 交互 ---------- */
  private drag: { x: number; y: number; btn: number } | null = null;
  private pinch = 0;
  private bindInput(): void {
    const c = this.canvas;
    c.addEventListener("contextmenu", (e) => e.preventDefault());
    c.addEventListener("pointerdown", (e) => {
      this.drag = { x: e.clientX, y: e.clientY, btn: e.button };
      c.setPointerCapture(e.pointerId);
      this.cruising = false;
    });
    c.addEventListener("pointermove", (e) => {
      if (!this.drag) return;
      const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
      this.drag.x = e.clientX; this.drag.y = e.clientY;
      const pan = this.drag.btn === 2 || e.shiftKey;
      if (pan) {
        const scale = this.goal.dist * 0.0022;
        const right = new THREE.Vector3().setFromSphericalCoords(1, Math.PI / 2, this.goal.theta);
        this.goal.target.x -= (right.x * dx + right.z * dx * 0) * scale;
        this.goal.target.z -= (right.z * dx - right.x * dx * 0) * scale;
        this.goal.target.z -= dy * scale;
      } else {
        this.goal.theta -= dx * 0.005;
        this.goal.phi = THREE.MathUtils.clamp(this.goal.phi - dy * 0.004, 0.28, 1.52);
      }
    });
    const up = () => { this.drag = null; };
    c.addEventListener("pointerup", up);
    c.addEventListener("pointercancel", up);
    c.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.goal.dist = THREE.MathUtils.clamp(this.goal.dist + e.deltaY * 0.09, 22, 260);
    }, { passive: false });
    c.addEventListener("touchstart", (e) => {
      if (e.touches.length === 2) this.pinch = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    }, { passive: true });
    c.addEventListener("touchmove", (e) => {
      if (e.touches.length === 2 && this.pinch) {
        const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        this.goal.dist = THREE.MathUtils.clamp(this.goal.dist * (this.pinch / d), 22, 260);
        this.pinch = d;
      }
    }, { passive: true });
  }

  setShot(i: number): void {
    this.shotIndex = ((i % SHOTS.length) + SHOTS.length) % SHOTS.length;
    const s = SHOTS[this.shotIndex];
    this.goal.theta = s.theta; this.goal.phi = s.phi; this.goal.dist = s.dist;
    this.goal.target.set(...s.target);
    this.cruising = false;
  }
  getShotName(): string { return SHOTS[this.shotIndex].name; }
  getShotCount(): number { return SHOTS.length; }
  setCruise(on: boolean): void { this.cruising = on; this.cruiseTimer = 0; }
  isCruising(): boolean { return this.cruising; }
  setDayPhase(p: number): void { this.goalDayPhase = THREE.MathUtils.clamp(p, 0, 1); }
  getDayPhase(): number { return this.goalDayPhase; }

  /** 切换渲染风格档位；默认 cinematic。 */
  setRenderStyle(mode: RenderStyleMode): void { this.style.setIsEnabled(mode === "cinematic"); }
  getRenderStyle(): RenderStyleMode { return this.style.isEnabled() ? "cinematic" : "native"; }

  start(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    this.clock.start();
    const loop = () => {
      if (!this.started || this.disposed) return;
      this.raf = requestAnimationFrame(loop);
      this.update();
      this.style.render(this.scene, this.camera, this.elapsed, this.orbit.target);
    };
    loop();
  }
  pause(): void { this.started = false; cancelAnimationFrame(this.raf); }

  private doResize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.style.setSize(w, h, this.renderer.getPixelRatio());
  }

  private update(): void {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;
    this.elapsed = t;

    // 昼夜平滑
    if (Math.abs(this.goalDayPhase - this.dayPhase) > 0.001) {
      this.dayPhase += (this.goalDayPhase - this.dayPhase) * Math.min(1, dt * 1.6);
      this.applyDayPhase(this.dayPhase);
    }

    // 自动巡游：缓慢环绕中轴
    if (this.cruising) {
      this.cruiseTimer += dt;
      this.goal.theta += dt * 0.08;
      if (this.cruiseTimer > 14) {
        this.cruiseTimer = 0;
        this.goal.phi = 0.85 + Math.random() * 0.45;
        this.goal.dist = 70 + Math.random() * 90;
      }
    }
    // 相机平滑
    const k = 1 - Math.pow(0.0015, dt);
    this.orbit.theta += (this.goal.theta - this.orbit.theta) * k;
    this.orbit.phi += (this.goal.phi - this.orbit.phi) * k;
    this.orbit.dist += (this.goal.dist - this.orbit.dist) * k;
    this.orbit.target.lerp(this.goal.target, k);
    const { theta, phi, dist, target } = this.orbit;
    // 相机恒定站在场景外（固定半径），与缩放解耦：拉进只收窄视野，相机永不插进建筑，
    // 因此 near 平面永远不会斜切场景。正交投影下画面大小只由视野决定，与相机距离无关。
    const CAM_R = 420;
    this.camera.position.set(
      target.x + CAM_R * Math.sin(phi) * Math.sin(theta),
      target.y + CAM_R * Math.cos(phi),
      target.z + CAM_R * Math.sin(phi) * Math.cos(theta),
    );
    this.camera.lookAt(target);
    const aspect = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
    this.camera.left = -dist * aspect; this.camera.right = dist * aspect;
    this.camera.top = dist; this.camera.bottom = -dist;
    this.camera.updateProjectionMatrix();
    // 天空跟随相机
    this.skyMesh.position.copy(this.camera.position);

    // 居民行走
    for (const c of this.world.citizens) {
      const sp = c.userData.speed as number, ph = c.userData.phase as number;
      const onStreet = c.userData.onStreet as boolean;
      if (onStreet) {
        c.position.z += dt * sp * 2.4;
        if (c.position.z > 80) c.position.z = -70;
        c.position.x = (c.position.x * 0.995) + Math.sin(t * 0.5 + ph) * 0.004;
        c.rotation.y = Math.PI;
      } else {
        c.position.x += Math.sin(t * 0.3 + ph) * dt * sp * 0.6;
        c.rotation.y = Math.sin(t * 0.3 + ph) > 0 ? Math.PI / 2 : -Math.PI / 2;
      }
      c.position.y = (onStreet ? 2.8 : 2.8) + Math.abs(Math.sin(t * 5 + ph)) * 0.04;
    }
    // 旗幡轻摆
    for (const f of this.world.flags) {
      const cloth = f.userData.cloth as THREE.Mesh;
      if (cloth) cloth.rotation.y = Math.sin(t * 1.4 + f.position.x) * 0.18;
    }
    // 游船往返
    for (let i = 0; i < this.world.boats.length; i++) {
      const b = this.world.boats[i];
      b.position.x += dt * (0.9 + i * 0.18) * (i % 2 ? -1 : 1);
      if (b.position.x > 160) b.position.x = -160;
      if (b.position.x < -160) b.position.x = 160;
      b.position.y = 0.2 + Math.sin(t * 1.5 + i) * 0.05;
    }

    // 帧统计
    this.frames++; this.acc += dt;
    if (this.acc >= 0.5) {
      const stats = this.style.getDrawStats();
      this.cb.onMetrics?.({
        fps: Math.round(this.frames / this.acc),
        frameMs: +(this.acc / this.frames * 1000).toFixed(1),
        drawCalls: stats.calls,
        triangles: stats.triangles,
      });
      this.frames = 0; this.acc = 0;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.pause();
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("resize", this.resize);
    this.world.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
    (this.skyMesh.material as THREE.Material).dispose();
    this.style.dispose();
    this.palette.dispose();
    this.renderer.dispose();
  }
}
