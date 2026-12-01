import * as THREE from "three";
import { makePalette, makeScenePalette, mulberry32, type Palette, type ScenePalette } from "./materials";
import { buildHall, batchHall, disposeHall, type BuildHallParams, type HallResult, MODULE } from "./building";
import { box, cyl, put, batchStatic, disposeGeometries } from "./geometry";
import {
  buildCitizen, buildWillow, buildTree, buildBridge, buildStall, buildBoat,
  buildWall, buildGateTower, lanternGeo, disposeProps, type Citizen,
} from "./props";
import { PLOTS, CITY, type CityState, type Plot } from "./layout";

export interface SceneMetrics {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  buildings: number;
  people: number;
}

interface HallEntry {
  plot: Plot;
  hall: HallResult;
  palette: Palette;
  target: BuildHallParams;
}

/** 一个地块的施工动画状态 */
interface Growth {
  entry: HallEntry;
  t: number;        // 0→1
  delay: number;    // 错峰延迟（秒）
  scaffold: THREE.Group;
  done: boolean;
}

/** 部件就位顺序：台基 → 墙 → 柱 → 梁 → 斗拱 → 屋顶 → 院落 */
const PART_ORDER: (keyof HallResult["parts"])[] = [
  "platform", "walls", "columns", "beams", "dougong", "roof", "courtyard",
];

interface Orbit {
  theta: number;
  phi: number;
  dist: number;
  target: THREE.Vector3;
}

export type CitySceneCallbacks = {
  onSelect?: (plot: Plot | null) => void;
  onMetrics?: (m: SceneMetrics) => void;
};

export class CityScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.OrthographicCamera;
  private palette: ScenePalette;
  private previews = new Map<string, Palette>();
  private entries = new Map<string, HallEntry>();
  private citizens: Citizen[] = [];
  private citizenRoot = new THREE.Group();
  private hallRoot = new THREE.Group();
  private streetRoot = new THREE.Group();
  private animRoot = new THREE.Group();
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private orbit: Orbit = { theta: 0.62, phi: 0.92, dist: 150, target: new THREE.Vector3(0, 0, 0) };
  private targetOrbit: Orbit = { ...this.orbit, target: this.orbit.target.clone() };
  private raf = 0;
  private clock = new THREE.Clock();
  private started = false;
  private disposed = false;
  private state: CityState = "initial";
  private selectedId: string | null = null;
  private frameCount = 0;
  private frameAcc = 0;
  private metricAcc = 0;
  private metrics: SceneMetrics = {
    fps: 0, frameMs: 0, drawCalls: 0, triangles: 0, geometries: 0, buildings: 0, people: 0,
  };
  private lanternMesh: THREE.InstancedMesh | null = null;
  private shimmerMat: THREE.MeshStandardMaterial | null = null;
  private growing: Growth[] = [];
  private night = false;
  private lanternData: { p: THREE.Vector3; s: number }[] = [];
  private cb: CitySceneCallbacks;
  private canvas: HTMLCanvasElement;
  private onVisibility?: () => void;

  constructor(canvas: HTMLCanvasElement, cb: CitySceneCallbacks = {}) {
    this.canvas = canvas;
    this.cb = cb;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.palette = makeScenePalette();
    const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    const h = 150;
    this.camera = new THREE.OrthographicCamera(-h * aspect, h * aspect, h, -h, 0.1, 1000);

    this.setupLights();
    this.setupSky();
    this.scene.add(this.streetRoot, this.hallRoot, this.citizenRoot, this.animRoot);
    this.buildStatic();
    this.bindInput();
    this.rebuildAll("initial");

    this.onVisibility = () => {
      if (document.hidden) this.pause();
      else this.start();
    };
    document.addEventListener("visibilitychange", this.onVisibility);
    this.resize();
  }

  private setupLights() {
    const hemi = new THREE.HemisphereLight(0xfff3e0, 0x8a8068, 1.0);
    const sun = new THREE.DirectionalLight(0xffedcf, 2.0);
    sun.position.set(70, 110, 55);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const c = sun.shadow.camera;
    c.left = -130; c.right = 130; c.top = 130; c.bottom = -130; c.near = 1; c.far = 320;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.5;
    this.scene.add(hemi, sun);
    // 檐下与构件接缝的柔和补光（环境遮蔽感）
    const fill = new THREE.DirectionalLight(0xbfd0e0, 0.35);
    fill.position.set(-60, 40, -50);
    this.scene.add(fill);
  }

  private setupSky() {
    this.scene.background = new THREE.Color(0xe9e2d2);
    this.scene.fog = new THREE.Fog(0xe9e2d2, 240, 480);
  }

  /** 静态环境：地面、主街、广场、河道、石桥、城墙、城门楼、行道树、摊位、灯笼 */
  private buildStatic() {
    const P = this.palette;
    // 地面
    const ground = put(this.streetRoot, box(CITY.groundSize, 0.4, CITY.groundSize), P.ground, 0, -0.2, 0, false);
    ground.receiveShadow = true;

    // 主街（南北向）
    put(this.streetRoot, box(CITY.streetWidth, 0.08, 190), P.street, 0, 0.02, 0, false);
    // 横街（东西向，两条）
    for (const z of [-34, 34])
      put(this.streetRoot, box(180, 0.08, 7), P.street, 0, 0.02, z, false);
    // 中央广场
    put(this.streetRoot, box(24, 0.09, 20), P.plaza, 0, 0.025, CITY.plazaZ, false);

    // 河道与岸
    put(this.streetRoot, box(200, 0.12, CITY.riverWidth + 4), P.bank, 0, 0.02, CITY.riverZ, false);
    const water = put(this.streetRoot,
      new THREE.PlaneGeometry(200, CITY.riverWidth), P.water, 0, 0.09, CITY.riverZ, false);
    water.rotation.x = -Math.PI / 2;
    water.receiveShadow = true;
    // 水面反光条（克制）——独立半透明材质，避免污染共享的树冠材质
    const shimmer = new THREE.MeshStandardMaterial({
      color: 0xbcd4c4, roughness: 1, transparent: true, opacity: 0.35, depthWrite: false,
    });
    this.shimmerMat = shimmer;
    const rnd = mulberry32(42);
    for (let i = 0; i < 18; i++) {
      put(this.streetRoot, box(3 + rnd() * 6, 0.01, 0.12), shimmer,
        -90 + rnd() * 180, 0.1, CITY.riverZ - 4 + rnd() * 8, false);
    }

    // 石拱桥
    const bridge = buildBridge(20, 6, P);
    bridge.position.set(CITY.bridgeX, 0, CITY.riverZ);
    this.streetRoot.add(bridge);

    // 后方城墙 + 城门楼
    const wall = buildWall(190, P);
    wall.position.set(0, 0, CITY.wallZ);
    this.streetRoot.add(wall);
    const tower = buildGateTower(P, P.roof);
    tower.position.set(0, 0, CITY.wallZ + 2);
    this.streetRoot.add(tower);

    // 行道树、柳树、码头、摊位、船
    for (let i = -6; i <= 6; i++) {
      if (i === 0) continue;
      const z = i * 13;
      for (const s of [-1, 1]) {
        const t = buildWillow(100 + i * 13 + s, P);
        t.position.set(s * (CITY.streetHalf + 2.2), 0, z);
        t.scale.setScalar(0.85);
        this.streetRoot.add(t);
      }
    }
    // 河边柳树
    for (let i = -4; i <= 4; i++) {
      const t = buildWillow(900 + i * 31, P);
      t.position.set(i * 20, 0, CITY.riverZ - CITY.riverWidth / 2 - 2);
      this.streetRoot.add(t);
    }
    // 小码头
    put(this.streetRoot, box(10, 0.4, 5), P.wood, -34, 0.2, CITY.riverZ - 8, false);
    for (const s of [-1, 1])
      put(this.streetRoot, box(0.2, 1.0, 0.2), P.woodDark, -34 + s * 4, -0.2, CITY.riverZ - 6);
    // 摊位（集市：桥头与广场两侧）
    for (let i = 0; i < 8; i++) {
      const s = i % 2 === 0 ? -1 : 1;
      const stall = buildStall(500 + i * 17, P);
      stall.position.set(s * (6.5 + (i % 3) * 1.5), 0, -4 + Math.floor(i / 2) * 4);
      stall.rotation.y = s > 0 ? Math.PI / 2 : -Math.PI / 2;
      this.streetRoot.add(stall);
    }
    // 船
    for (let i = 0; i < 3; i++) {
      const boat = buildBoat(700 + i, P);
      boat.position.set(-30 + i * 34, 0, CITY.riverZ + 2 + (i % 2) * 2);
      boat.rotation.y = 0.1 + i * 0.2;
      this.streetRoot.add(boat);
    }
    // 行道松（地块间隙）
    for (let i = 0; i < PLOTS.length; i++) {
      const plot = PLOTS[i];
      const t = buildTree(300 + i * 43, P);
      t.position.set(plot.x + 13, 0, plot.z - 13);
      t.scale.setScalar(0.7);
      this.streetRoot.add(t);
    }

    // 灯笼实例化（沿街挂设，信号层用）
    this.lanternData = [];
    for (let i = -8; i <= 8; i++) {
      if (i === 0) continue;
      for (const s of [-1, 1])
        this.lanternData.push({ p: new THREE.Vector3(s * (CITY.streetHalf - 0.4), 3.1, i * 11), s: 1 });
    }
    const lg = lanternGeo();
    this.lanternMesh = new THREE.InstancedMesh(lg, P.red, this.lanternData.length);
    this.lanternMesh.castShadow = false;
    const m = new THREE.Matrix4();
    this.lanternData.forEach((d, i) => {
      m.makeTranslation(d.p.x, d.p.y, d.p.z);
      this.lanternMesh!.setMatrixAt(i, m);
    });
    this.lanternMesh.instanceMatrix.needsUpdate = true;
    this.streetRoot.add(this.lanternMesh);

    // 静态环境按材质合批，大幅降低绘制调用（灯笼实例网格自动跳过）
    this.streetRoot.updateMatrixWorld(true);
    batchStatic(this.streetRoot);

    // 居民
    for (let i = 0; i < 26; i++) {
      const c = buildCitizen(2000 + i * 13, P);
      this.citizens.push(c);
      this.citizenRoot.add(c.group);
    }
  }

  /** 重建所有建筑为指定城市状态；animate=true 时播放施工成长动画 */
  rebuildAll(state: CityState, animate = false) {
    this.state = state;
    // 清理上一轮动画
    for (const g of this.growing) this.animRoot.remove(g.scaffold);
    this.growing = [];
    // 移除旧建筑
    for (const [id, entry] of this.entries) {
      this.hallRoot.remove(entry.hall.group);
      disposeHall(entry.hall);
      entry.palette.dispose();
    }
    this.entries.clear();
    let idx = 0;
    for (const plot of PLOTS) {
      const params = { ...(state === "initial" ? plot.initial : plot.prosperous), seed: plot.seed };
      const palette = makePalette(plot.seed);
      const hall = buildHall(params, palette);
      batchHall(hall);
      hall.group.position.set(plot.x, 0, plot.z);
      hall.group.rotation.y = plot.rotation;
      hall.group.userData.plotId = plot.id;
      hall.group.traverse((o) => (o.userData.plotId = plot.id));
      this.hallRoot.add(hall.group);
      const entry: HallEntry = { plot, hall, palette, target: params };
      this.entries.set(plot.id, entry);
      if (animate) {
        // 全部部件先隐藏，动画按序就位；错峰延迟让城市"此起彼伏"地建设
        for (const part of Object.values(hall.parts)) part.visible = false;
        const scaffold = this.makeScaffold(hall.width, hall.depthSize);
        scaffold.position.set(plot.x, 0, plot.z);
        scaffold.rotation.y = plot.rotation;
        scaffold.visible = true;
        this.animRoot.add(scaffold);
        this.growing.push({ entry, t: 0, delay: (idx % 8) * 0.12 + Math.floor(idx / 8) * 0.25,
          scaffold, done: false });
      }
      idx++;
    }
    this.metrics.buildings = this.entries.size;
    this.metrics.people = this.citizens.length;
  }

  /** 施工脚手架：竹木框架 + 斜撑 + 工匠（成长动画期间可见） */
  private makeScaffold(width: number, depth: number): THREE.Group {
    const g = new THREE.Group();
    const P = this.palette;
    const h = 5.2;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      put(g, box(0.12, h, 0.12), P.wood, sx * (width / 2 + 1), h / 2, sz * (depth / 2 + 1));
    }
    for (const y of [1.7, 3.4, 5.1]) {
      put(g, box(width + 2.2, 0.1, 0.1), P.wood, 0, y, depth / 2 + 1);
      put(g, box(width + 2.2, 0.1, 0.1), P.wood, 0, y, -depth / 2 - 1);
      put(g, box(0.1, 0.1, depth + 2.2), P.wood, width / 2 + 1, y, 0);
    }
    // 工匠：施工期间站在脚手架上
    const worker = buildCitizen(0xBEEF, P);
    worker.group.position.set(width / 2 + 1, 3.45, depth / 2 + 1);
    g.add(worker.group);
    const worker2 = buildCitizen(0xCAFE, P);
    worker2.group.position.set(-width / 2 - 1, 1.75, -depth / 2 - 1);
    g.add(worker2.group);
    return g;
  }

  /** 只重建一栋（单栋成长调试用） */
  rebuildPlot(id: string, params: BuildHallParams) {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.hallRoot.remove(entry.hall.group);
    disposeHall(entry.hall);
    const hall = buildHall({ ...params, seed: entry.plot.seed }, entry.palette);
    batchHall(hall);
    hall.group.position.set(entry.plot.x, 0, entry.plot.z);
    hall.group.rotation.y = entry.plot.rotation;
    hall.group.userData.plotId = id;
    hall.group.traverse((o) => (o.userData.plotId = id));
    this.hallRoot.add(hall.group);
    entry.hall = hall;
    entry.target = params;
  }

  /** 选中建筑（高亮：轻微抬升 + 描边色块） */
  select(id: string | null) {
    this.selectedId = id;
    for (const [key, entry] of this.entries) {
      const on = key === id;
      entry.hall.group.position.y = on ? 0.35 : 0;
    }
    this.cb.onSelect?.(id ? this.entries.get(id)!.plot : null);
  }

  getSelected(): Plot | null {
    return this.selectedId ? (this.entries.get(this.selectedId)?.plot ?? null) : null;
  }

  getSelectedParams(): BuildHallParams | null {
    return this.selectedId ? (this.entries.get(this.selectedId)?.target ?? null) : null;
  }

  getState(): CityState { return this.state; }

  getMetrics(): SceneMetrics { return { ...this.metrics }; }

  setNight(on: boolean) {
    this.night = on;
    const sky = on ? 0x1a2333 : 0xe9e2d2;
    (this.scene.background as THREE.Color).setHex(sky);
    (this.scene.fog as THREE.Fog).color.setHex(sky);
    this.palette.glow.emissiveIntensity = on ? 1.6 : 0;
    this.palette.red.emissiveIntensity = on ? 1.2 : 0.15;
    for (const e of this.entries.values())
      e.palette.glow.emissiveIntensity = on ? 1.6 : 0;
  }

  /** 缩放：正交相机的视图高度 */
  zoom(delta: number) {
    const h = THREE.MathUtils.clamp(this.targetOrbit.dist + delta * 0.08, 60, 260);
    this.targetOrbit.dist = h;
  }

  resetCamera() {
    this.targetOrbit.theta = 0.62;
    this.targetOrbit.phi = 0.92;
    this.targetOrbit.dist = 150;
    this.targetOrbit.target.set(0, 0, 0);
  }

  /** 以某地块为中心对焦 */
  focusPlot(id: string) {
    const e = this.entries.get(id);
    if (!e) return;
    this.targetOrbit.target.set(e.plot.x, 0, e.plot.z);
    this.targetOrbit.dist = 82;
  }

  private bindInput() {
    const cv = this.canvas;
    const pointers = new Map<number, { x: number; y: number }>();
    let pinch = 0;
    cv.addEventListener("pointerdown", (e) => {
      cv.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = Math.hypot(a.x - b.x, a.y - b.y);
      }
    });
    cv.addEventListener("pointermove", (e) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch > 0) this.zoom((pinch - d) * 1.4);
        pinch = d;
      } else {
        const dx = e.clientX - prev.x;
        const dy = e.clientY - prev.y;
        if (e.buttons === 1 || e.pointerType === "touch") {
          // 有限旋转：水平转向，垂直限定俯角
          this.targetOrbit.theta -= dx * 0.005;
          this.targetOrbit.phi = THREE.MathUtils.clamp(this.targetOrbit.phi - dy * 0.004, 0.6, 1.25);
        } else if (e.buttons === 2 || e.shiftKey) {
          // 平移：按相机朝向在 XZ 平面移动
          const scale = this.orbit.dist / 900;
          const right = new THREE.Vector3(Math.cos(this.orbit.theta), 0, -Math.sin(this.orbit.theta));
          const fwd = new THREE.Vector3(Math.sin(this.orbit.theta), 0, Math.cos(this.orbit.theta));
          this.targetOrbit.target.addScaledVector(right, -dx * scale);
          this.targetOrbit.target.addScaledVector(fwd, -dy * scale);
        }
      }
    });
    const up = (e: PointerEvent) => pointers.delete(e.pointerId);
    cv.addEventListener("pointerup", up);
    cv.addEventListener("pointercancel", up);
    cv.addEventListener("contextmenu", (e) => e.preventDefault());
    cv.addEventListener("wheel", (e) => { e.preventDefault(); this.zoom(e.deltaY); }, { passive: false });
    // 点击拾取（只有抬起时未拖动才算点击）
    let downAt = { x: 0, y: 0 };
    cv.addEventListener("pointerdown", (e) => { downAt = { x: e.clientX, y: e.clientY }; });
    cv.addEventListener("pointerup", (e) => {
      if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 5) return;
      const rect = cv.getBoundingClientRect();
      this.pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1);
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = this.raycaster.intersectObjects(this.hallRoot.children, true);
      const id = hits.length ? (hits[0].object.userData.plotId as string | undefined) : undefined;
      this.select(id ?? null);
    });
    window.addEventListener("resize", this.resize);
  }

  resize = () => {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    const aspect = w / Math.max(1, h);
    const v = this.orbit.dist;
    this.camera.left = -v * aspect;
    this.camera.right = v * aspect;
    this.camera.top = v;
    this.camera.bottom = -v;
    this.camera.updateProjectionMatrix();
  };

  start() {
    if (this.started || this.disposed) return;
    this.started = true;
    this.clock.start();
    const loop = () => {
      if (!this.started || this.disposed) return;
      this.raf = requestAnimationFrame(loop);
      this.update();
      this.renderer.render(this.scene, this.camera);
    };
    loop();
  }

  pause() {
    this.started = false;
    cancelAnimationFrame(this.raf);
  }

  private update() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;

    // 相机平滑
    const k = 1 - Math.pow(0.001, dt);
    this.orbit.theta += (this.targetOrbit.theta - this.orbit.theta) * k;
    this.orbit.phi += (this.targetOrbit.phi - this.orbit.phi) * k;
    this.orbit.dist += (this.targetOrbit.dist - this.orbit.dist) * k;
    this.orbit.target.lerp(this.targetOrbit.target, k);
    const { theta, phi, dist, target } = this.orbit;
    this.camera.position.set(
      target.x + dist * Math.sin(phi) * Math.sin(theta),
      target.y + dist * Math.cos(phi),
      target.z + dist * Math.sin(phi) * Math.cos(theta),
    );
    this.camera.lookAt(target);
    this.camera.left = -dist * (this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight));
    this.camera.right = -this.camera.left;
    this.camera.top = dist;
    this.camera.bottom = -dist;
    this.camera.updateProjectionMatrix();

    // 居民行走：沿主街与横街循环，桥头/院门附近停留
    for (const c of this.citizens) {
      if (!c.base.lengthSq()) {
        c.base.set((Math.random() - 0.5) * 6, 0, (Math.random() - 0.5) * 170);
      }
      if (c.path === "bridge") {
        const z = ((t * c.speed * 3 + c.phase * 10) % 24) - 12 + CITY.riverZ;
        c.group.position.set(Math.sin(t * 0.3 + c.phase) * 2, 1.35, z);
        c.group.rotation.y = 0;
      } else if (c.path === "gate") {
        const x = ((t * c.speed * 2 + c.phase * 7) % 16) - 8;
        c.group.position.set(x, 0, CITY.wallZ + 8 + Math.sin(t + c.phase) * 1.5);
        c.group.rotation.y = Math.PI;
      } else {
        let z = (c.base.z + t * c.speed * c.action.length * 2) % 176 - 88;
        if (z > CITY.riverZ - 8 && z < CITY.riverZ + 8) z = CITY.riverZ - 9; // 不到河里
        c.group.position.set(c.base.x + Math.sin(t * 0.5 + c.phase) * 0.4, 0, z);
        c.group.rotation.y = Math.PI / 2;
      }
      // 行走起伏
      c.group.position.y += c.action === "walk" ? Math.abs(Math.sin(t * 4 + c.phase)) * 0.03 : 0;
    }

    // 成长动画：延迟后按部件顺序就位，脚手架同期显示，竣工瞬间亮灯
    for (const g of this.growing) {
      if (g.delay > 0) { g.delay -= dt; continue; }
      if (g.done) continue;
      g.t = Math.min(1, g.t + dt / 1.6);
      const shown = Math.ceil(g.t * PART_ORDER.length);
      PART_ORDER.forEach((key, i) => {
        const part = g.entry.hall.parts[key];
        part.visible = i < shown;
        // 就位时从地下升起一小段
        part.position.y = i < shown ? 0 : -1.2;
      });
      g.scaffold.visible = g.t < 0.92;
      if (g.t >= 1) {
        g.done = true;
        this.animRoot.remove(g.scaffold);
        disposeGeometries(g.scaffold);
        // 竣工亮灯：短暂提高窗灯自发光再回落
        g.entry.palette.glow.emissiveIntensity = 1.4;
      }
    }
    // 竣工灯光回落
    for (const e of this.entries.values()) {
      const gi = e.palette.glow.emissiveIntensity;
      if (gi > (this.night ? 1.6 : 0.12)) e.palette.glow.emissiveIntensity = Math.max(this.night ? 1.6 : 0, gi - dt * 1.2);
    }

    // 帧耗时与统计
    this.frameCount++;
    this.frameAcc += dt;
    this.metricAcc += dt;
    if (this.metricAcc >= 0.5) {
      const info = this.renderer.info;
      this.metrics.fps = Math.round(this.frameCount / this.metricAcc);
      this.metrics.frameMs = +(this.metricAcc / this.frameCount * 1000).toFixed(1);
      this.metrics.drawCalls = info.render.calls;
      this.metrics.triangles = info.render.triangles;
      this.metrics.geometries = info.memory.geometries;
      this.metrics.buildings = this.entries.size;
      this.metrics.people = this.citizens.length;
      this.frameCount = 0;
      this.metricAcc = 0;
      this.cb.onMetrics?.({ ...this.metrics });
    }
  }

  dispose() {
    this.disposed = true;
    this.pause();
    document.removeEventListener("visibilitychange", this.onVisibility!);
    window.removeEventListener("resize", this.resize);
    for (const entry of this.entries.values()) {
      disposeHall(entry.hall);
      entry.palette.dispose();
    }
    this.entries.clear();
    disposeGeometries(this.streetRoot);
    disposeGeometries(this.animRoot);
    disposeProps(this.citizenRoot);
    this.shimmerMat?.dispose();
    this.palette.dispose();
    for (const p of this.previews.values()) p.dispose();
    this.previews.clear();
    this.renderer.dispose();
  }
}
