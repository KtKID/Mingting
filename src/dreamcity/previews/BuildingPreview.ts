import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { makeDreamPalette } from "../palette";
import type { DreamPalette } from "../palette";
import type { Building } from "../models/types";

export type BuildingModel = "grand-hall" | "pavilion" | "pagoda" | "gate-tower" | "paifang" | "gazebo";
export type PreviewValue = number | string | boolean;

/** 预览只暴露真正影响几何的选项；原接口里未使用的 seed 不进入面板。 */
export type PreviewParams<T> = {
  [K in keyof T as K extends "seed" ? never : K]-?: NonNullable<T[K]>;
};

interface FieldBase<T> {
  key: Exclude<Extract<keyof T, string>, "seed">;
  label: string;
  unit?: string;
}

export type PreviewField<T> = FieldBase<T> & (
  | { type: "number"; min: number; max: number; step: number }
  | { type: "select"; options: readonly { value: string; label: string }[] }
  | { type: "boolean" }
);

export interface PreviewDefinition<T> {
  model: BuildingModel;
  name: string;
  subtitle: string;
  defaults: PreviewParams<T>;
  fields: readonly PreviewField<T>[];
  build: (palette: DreamPalette, params: PreviewParams<T>) => Building;
}

export interface BuildingPreviewSnapshot {
  readonly model: BuildingModel;
  readonly params: Readonly<Record<string, PreviewValue>>;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly meshCount: number;
}

declare global {
  interface Window {
    readonly __buildingPreview: BuildingPreviewSnapshot;
  }
}

interface NormalizedNumber {
  value: number;
  adjusted: boolean;
}

// URL 解析和控件读取共用完全相同的数值约束。
function normalizeForField<T>(raw: string, field: PreviewField<T> & { type: "number" }, fallback: number): NormalizedNumber {
  const value = Number(raw);
  if (!raw.trim() || !Number.isFinite(value)) return { value: fallback, adjusted: true };
  const clamped = THREE.MathUtils.clamp(value, field.min, field.max);
  const steps = Math.round((clamped - field.min) / field.step);
  const normalized = Number((field.min + steps * field.step).toFixed(6));
  return { value: normalized, adjusted: normalized !== value };
}

export function parsePreviewQuery<T>(definition: PreviewDefinition<T>, search: URLSearchParams): {
  params: PreviewParams<T>;
  adjusted: boolean;
} {
  const values = { ...definition.defaults } as unknown as Record<string, PreviewValue>;
  const defaults = definition.defaults as unknown as Readonly<Record<string, PreviewValue>>;
  let adjusted = false;
  for (const field of definition.fields) {
    const raw = search.get(field.key);
    if (raw === null) continue;
    const fallback = defaults[field.key];
    if (field.type === "number") {
      const result = normalizeForField(raw, field, fallback as number);
      values[field.key] = result.value;
      adjusted ||= result.adjusted;
    } else if (field.type === "select") {
      if (field.options.some((option) => option.value === raw)) values[field.key] = raw;
      else adjusted = true;
    } else {
      const normalized = raw.toLowerCase();
      if (normalized === "true" || normalized === "1") values[field.key] = true;
      else if (normalized === "false" || normalized === "0") values[field.key] = false;
      else adjusted = true;
    }
  }
  return { params: values as unknown as PreviewParams<T>, adjusted };
}

function disposeGeometries(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) geometries.add(mesh.geometry);
  });
  for (const geometry of geometries) geometry.dispose();
}

function countMeshes(root: THREE.Object3D): number {
  let count = 0;
  root.traverse((object) => { if ((object as THREE.Mesh).isMesh) count++; });
  return count;
}

function displayNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(3)));
}

/** 六个入口共用的单建筑场景。参数变化先释放旧几何，再调用对应模型生成器。 */
export function startBuildingPreview<T>(definition: PreviewDefinition<T>): void {
  const app = document.getElementById("app");
  if (!app) throw new Error("缺少 #app 预览容器");
  document.title = `${definition.name} · 建筑模型`;
  app.innerHTML = `
    <main class="building-preview">
      <canvas id="preview-view" aria-label="${definition.name}三维模型，拖拽旋转，滚轮缩放"></canvas>
      <header class="preview-brand">
        <div class="preview-seal">筑</div>
        <div><p>盛世长安 · 营造录</p><h1>${definition.name}</h1><span>${definition.subtitle}</span></div>
      </header>
      <aside class="preview-panel" aria-label="建筑参数面板">
        <div class="preview-panel-title"><span>营造参数</span><small>变更后重建几何</small></div>
        <form id="preview-params"></form>
        <div class="preview-actions">
          <button type="button" id="zoom-in">放大</button>
          <button type="button" id="zoom-out">缩小</button>
          <button type="button" id="reset-camera">重置镜头</button>
          <button type="button" id="reset-params" class="primary">恢复默认</button>
        </div>
        <section class="preview-measure" aria-label="模型尺寸">
          <h2>模型度量</h2>
          <dl>
            <div><dt>宽</dt><dd id="measure-width">—</dd></div>
            <div><dt>高</dt><dd id="measure-height">—</dd></div>
            <div><dt>深</dt><dd id="measure-depth">—</dd></div>
            <div><dt>网格</dt><dd id="measure-meshes">—</dd></div>
          </dl>
          <code id="preview-params-readout"></code>
        </section>
        <p id="preview-status" class="preview-status" role="status"></p>
      </aside>
      <div class="preview-hint">拖拽旋转 · 滚轮 / 双指缩放 · 右键平移</div>
      <div id="preview-error" class="preview-error" role="alert" hidden></div>
    </main>`;

  const query = <E extends Element>(selector: string) => app.querySelector(selector) as E;
  const canvas = query<HTMLCanvasElement>("#preview-view");
  const form = query<HTMLFormElement>("#preview-params");
  const status = query<HTMLElement>("#preview-status");
  form.addEventListener("submit", (event) => event.preventDefault());

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  } catch (error) {
    const box = query<HTMLElement>("#preview-error");
    box.hidden = false;
    box.textContent = "无法初始化 WebGL，请使用支持硬件加速的浏览器打开。";
    throw error;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const palette = makeDreamPalette();
  // 白昼预览只呈现构件本色，不沿用都城的夜间发光信号。
  palette.glow.emissiveIntensity = 0.28;
  const camera = new THREE.OrthographicCamera(-20, 20, 20, -20, 0.1, 2000);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minZoom = 0.35;
  controls.maxZoom = 7;
  controls.minPolarAngle = 0.18;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.screenSpacePanning = true;

  scene.add(new THREE.HemisphereLight(0xe8f0f4, 0x796c52, 1.65));
  scene.add(new THREE.AmbientLight(0xffead2, 0.32));
  const sun = new THREE.DirectionalLight(0xffe1b5, 2.8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.00035;
  sun.shadow.normalBias = 0.035;
  scene.add(sun, sun.target);
  const fill = new THREE.DirectionalLight(0xb6d1dd, 0.75);
  fill.position.set(-40, 28, -35);
  scene.add(fill);

  let baseViewHeight = 20;
  const updateFrustum = () => {
    const width = canvas.clientWidth || window.innerWidth;
    const height = canvas.clientHeight || window.innerHeight;
    const aspect = width / Math.max(1, height);
    camera.left = -baseViewHeight * aspect / 2;
    camera.right = baseViewHeight * aspect / 2;
    camera.top = baseViewHeight / 2;
    camera.bottom = -baseViewHeight / 2;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
  };

  const fitCamera = (building: Building) => {
    const width = canvas.clientWidth || window.innerWidth;
    const height = canvas.clientHeight || window.innerHeight;
    const aspect = width / Math.max(1, height);
    baseViewHeight = Math.max(8, building.height * 1.3,
      Math.max(building.width, building.depth) * 1.3 / aspect);
    const targetY = building.height * 0.46;
    controls.target.set(0, targetY, 0);
    const distance = Math.max(90, Math.max(building.width, building.height, building.depth) * 5);
    const direction = new THREE.Vector3(1, 0.72, 1.35).normalize();
    camera.position.copy(new THREE.Vector3(0, targetY, 0).addScaledVector(direction, distance));
    camera.near = 0.1;
    camera.far = Math.max(1000, distance * 5);
    camera.zoom = 1;
    camera.lookAt(controls.target);
    updateFrustum();
    controls.update();
    controls.saveState();

    const extent = Math.max(building.width, building.height, building.depth) * 0.9;
    sun.position.set(-extent, extent * 1.6, extent * 0.9);
    sun.target.position.set(0, building.height * 0.35, 0);
    const shadow = sun.shadow.camera;
    shadow.left = -extent; shadow.right = extent;
    shadow.top = extent; shadow.bottom = -extent;
    shadow.near = 0.5; shadow.far = extent * 5;
    shadow.updateProjectionMatrix();
  };

  const controlsByKey = new Map<string, HTMLInputElement | HTMLSelectElement>();
  const outputsByKey = new Map<string, HTMLOutputElement>();
  const queryState = parsePreviewQuery(definition, new URLSearchParams(window.location.search));
  let params = queryState.params;
  let queryAdjusted = queryState.adjusted;

  const readControls = (): PreviewParams<T> => {
    const values = { ...definition.defaults } as unknown as Record<string, PreviewValue>;
    for (const field of definition.fields) {
      const control = controlsByKey.get(field.key);
      if (!control) continue;
      const fallback = values[field.key];
      if (field.type === "number") {
        values[field.key] = normalizeForField(control.value, field, fallback as number).value;
      } else if (field.type === "select") {
        values[field.key] = field.options.some((option) => option.value === control.value) ? control.value : fallback;
      } else {
        values[field.key] = (control as HTMLInputElement).checked;
      }
    }
    return values as unknown as PreviewParams<T>;
  };

  const syncControls = () => {
    for (const field of definition.fields) {
      const control = controlsByKey.get(field.key);
      if (!control) continue;
      const value = (params as unknown as Record<string, PreviewValue>)[field.key];
      if (field.type === "boolean") (control as HTMLInputElement).checked = value as boolean;
      else control.value = String(value);
      const output = outputsByKey.get(field.key);
      if (output) output.value = `${displayNumber(value as number)}${field.unit ? ` ${field.unit}` : ""}`;
    }
  };

  for (const field of definition.fields) {
    const row = document.createElement("label");
    row.className = `preview-field ${field.type === "boolean" ? "preview-toggle" : ""}`;
    const heading = document.createElement("span");
    heading.className = "preview-field-heading";
    const name = document.createElement("span");
    name.textContent = field.label;
    const key = document.createElement("small");
    key.textContent = field.key;
    name.appendChild(key);
    heading.appendChild(name);
    row.appendChild(heading);

    let control: HTMLInputElement | HTMLSelectElement;
    if (field.type === "select") {
      const select = document.createElement("select");
      select.name = field.key;
      for (const option of field.options) {
        const element = document.createElement("option");
        element.value = option.value;
        element.textContent = option.label;
        select.appendChild(element);
      }
      control = select;
    } else {
      const input = document.createElement("input");
      input.name = field.key;
      if (field.type === "number") {
        input.type = "range";
        input.min = String(field.min);
        input.max = String(field.max);
        input.step = String(field.step);
        const output = document.createElement("output");
        output.htmlFor = input.id;
        heading.appendChild(output);
        outputsByKey.set(field.key, output);
        input.addEventListener("input", () => {
          output.value = `${displayNumber(Number(input.value))}${field.unit ? ` ${field.unit}` : ""}`;
        });
      } else {
        input.type = "checkbox";
      }
      control = input;
    }
    control.dataset.param = field.key;
    control.addEventListener("change", () => rebuild(readControls()));
    row.appendChild(control);
    form.appendChild(row);
    controlsByKey.set(field.key, control);
  }

  let building: Building | null = null;
  let snapshot: BuildingPreviewSnapshot;
  Object.defineProperty(window, "__buildingPreview", {
    configurable: false,
    enumerable: true,
    get: () => snapshot,
  });

  function rebuild(nextParams: PreviewParams<T>): void {
    params = nextParams;
    syncControls();
    if (building) {
      scene.remove(building.group);
      disposeGeometries(building.group);
      building = null;
    }
    try {
      building = definition.build(palette, params);
      scene.add(building.group);
      const meshCount = countMeshes(building.group);
      snapshot = Object.freeze({
        model: definition.model,
        params: Object.freeze({ ...params }) as Readonly<Record<string, PreviewValue>>,
        width: building.width,
        height: building.height,
        depth: building.depth,
        meshCount,
      });
      query<HTMLElement>("#measure-width").textContent = building.width.toFixed(2);
      query<HTMLElement>("#measure-height").textContent = building.height.toFixed(2);
      query<HTMLElement>("#measure-depth").textContent = building.depth.toFixed(2);
      query<HTMLElement>("#measure-meshes").textContent = String(meshCount);
      query<HTMLElement>("#preview-params-readout").textContent = JSON.stringify(params);
      status.textContent = queryAdjusted ? "URL 中存在非法或越界参数，已安全回退或限制。" : "当前参数已生成独立几何。";
      queryAdjusted = false;
      fitCamera(building);
    } catch (error) {
      const box = query<HTMLElement>("#preview-error");
      box.hidden = false;
      box.textContent = error instanceof Error ? `模型生成失败：${error.message}` : "模型生成失败，请恢复默认参数。";
      throw error;
    }
  }

  const zoom = (factor: number) => {
    camera.zoom = THREE.MathUtils.clamp(camera.zoom * factor, controls.minZoom, controls.maxZoom);
    camera.updateProjectionMatrix();
  };
  query<HTMLButtonElement>("#zoom-in").addEventListener("click", () => zoom(1.25));
  query<HTMLButtonElement>("#zoom-out").addEventListener("click", () => zoom(0.8));
  query<HTMLButtonElement>("#reset-camera").addEventListener("click", () => controls.reset());
  query<HTMLButtonElement>("#reset-params").addEventListener("click", () => rebuild(definition.defaults));

  const resize = () => updateFrustum();
  window.addEventListener("resize", resize);
  const animate = () => {
    controls.update();
    renderer.render(scene, camera);
  };
  const visibility = () => renderer.setAnimationLoop(document.hidden ? null : animate);
  document.addEventListener("visibilitychange", visibility);
  renderer.setAnimationLoop(animate);
  rebuild(params);

  window.addEventListener("pagehide", () => {
    renderer.setAnimationLoop(null);
    window.removeEventListener("resize", resize);
    document.removeEventListener("visibilitychange", visibility);
    controls.dispose();
    if (building) disposeGeometries(building.group);
    palette.dispose();
    renderer.dispose();
  }, { once: true });
}
