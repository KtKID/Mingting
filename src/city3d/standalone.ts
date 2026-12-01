import { CityScene, type SceneMetrics } from "./CityScene";
import { PLOTS, type CityState } from "./layout";
import { roofName, type BuildHallParams, type RoofType } from "./building";

/** 单文件版入口：不依赖 React / Vite，逻辑与 CityPage.tsx 保持一致 */
const CN = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
const ROOFS: RoofType[] = ["yingshan", "xuanshan", "xieshan", "wudian"];

const app = document.getElementById("app")!;
app.innerHTML = `
<div class="city-page">
  <canvas class="city-canvas" aria-label="古建城市三维视图"></canvas>
  <header class="city-top">
    <div class="city-brand">
      <span class="city-seal">明</span>
      <div><h1>任务城市</h1><p>程序化古建 · 参数化成长</p></div>
    </div>
    <div class="city-top-actions">
      <button id="night">夜景</button>
      <button id="reset">复位视角</button>
      <button id="fold">收起</button>
    </div>
  </header>
  <div id="error" class="city-error" hidden></div>
  <aside class="city-panel" id="panel">
    <section>
      <h2>城市状态</h2>
      <div class="seg">
        <button data-state="initial" class="active">初始城市</button>
        <button data-state="prosperous">繁荣城市</button>
      </div>
      <p class="hint">同一地块、同一相机，对比建筑成长与街市繁荣。切到繁荣态会播放施工动画。</p>
    </section>
    <section>
      <h2>选择项目</h2>
      <select id="plots"><option value="">— 未选择 —</option>${PLOTS.map((p) => `<option value="${p.id}">${p.name}</option>`).join("")}</select>
      <p class="hint">点击画面中的建筑，或从此处选择。选中后自动对焦。</p>
    </section>
    <section class="edit" id="edit" hidden>
      <h2 id="edit-title">建筑参数</h2>
      <div class="field" data-key="bays">
        <label>开间 bays <b></b></label>
        <input type="range" min="3" max="9" step="2" />
        <small>正面柱列 = bays + 1</small>
      </div>
      <div class="field" data-key="depth">
        <label>进深 depth <b></b></label>
        <input type="range" min="1" max="4" step="1" />
        <small>增加后向柱梁、台基与屋面</small>
      </div>
      <div class="field" data-key="tiers">
        <label>斗拱 tiers <b></b></label>
        <input type="range" min="0" max="3" step="1" />
        <small>檐下承托构件逐层出跳</small>
      </div>
      <div class="field" data-key="courtyardCount">
        <label>院落进数 <b></b></label>
        <input type="range" min="0" max="2" step="1" />
        <small>独立于单栋进深，增加围墙、院门与厢房</small>
      </div>
      <div class="field">
        <label>屋顶形制 <b id="roof-name"></b></label>
        <div class="roof-grid">${ROOFS.map((r) => `<button data-roof="${r}">${roofName(r)}</button>`).join("")}</div>
      </div>
      <label class="check"><input type="checkbox" id="dbl" /> 重檐（上限形制）</label>
    </section>
    <section class="metrics">
      <h2>运行状态</h2>
      <dl>
        <div><dt>帧率</dt><dd data-metric="fps">—</dd></div>
        <div><dt>帧耗时</dt><dd data-metric="frameMs">—</dd></div>
        <div><dt>绘制调用</dt><dd data-metric="drawCalls">—</dd></div>
        <div><dt>三角面</dt><dd data-metric="triangles">—</dd></div>
        <div><dt>几何体</dt><dd data-metric="geometries">—</dd></div>
        <div><dt>建筑 / 居民</dt><dd data-metric="buildings">16 / —</dd></div>
      </dl>
    </section>
  </aside>
  <div class="city-tip">左键拖拽旋转 · 右键 / Shift 拖拽平移 · 滚轮缩放 · 点击建筑查看参数</div>
</div>`;

const q = <T extends Element>(s: string) => app.querySelector(s) as T;
const canvas = q<HTMLCanvasElement>("canvas.city-canvas");
const edit = q<HTMLElement>("#edit");
const plotSel = q<HTMLSelectElement>("#plots");

let scene: CityScene;
let state: CityState = "initial";
let selectedId = "";
let params: BuildHallParams | null = null;
let night = false;
let panelOpen = true;

function renderParams() {
  const plot = PLOTS.find((p) => p.id === selectedId);
  edit.hidden = !(plot && params);
  if (!plot || !params) {
    plotSel.value = "";
    return;
  }
  plotSel.value = selectedId;
  q<HTMLElement>("#edit-title").textContent = `${plot.name} · 建筑参数`;
  q<HTMLElement>("#roof-name").textContent = roofName(params.roof);
  q<HTMLInputElement>("#dbl").checked = !!params.dbl;
  for (const el of app.querySelectorAll<HTMLElement>(".field[data-key]")) {
    const key = el.dataset.key as keyof BuildHallParams;
    const input = el.querySelector("input") as HTMLInputElement;
    const value = Number(params[key] ?? 0);
    input.value = String(value);
    el.querySelector("b")!.textContent = CN[value] ?? String(value);
    if (key === "bays") el.querySelector("small")!.textContent = `正面柱列 = bays + 1 = ${value + 1} 根`;
  }
  for (const btn of app.querySelectorAll<HTMLButtonElement>("[data-roof]"))
    btn.classList.toggle("active", btn.dataset.roof === params.roof);
}

function renderMetrics(m: SceneMetrics) {
  const set = (k: string, v: string) => { q<HTMLElement>(`[data-metric="${k}"]`).textContent = v; };
  set("fps", `${m.fps} fps`);
  set("frameMs", `${m.frameMs} ms`);
  set("drawCalls", String(m.drawCalls));
  set("triangles", m.triangles.toLocaleString());
  set("geometries", String(m.geometries));
  set("buildings", `${m.buildings} / ${m.people}`);
}

function switchState(next: CityState) {
  if (state === next) return;
  const grow = state === "initial" && next === "prosperous";
  state = next;
  scene.rebuildAll(next, grow);
  selectedId = "";
  params = null;
  renderParams();
  for (const btn of app.querySelectorAll<HTMLButtonElement>("[data-state]"))
    btn.classList.toggle("active", btn.dataset.state === next);
}

function choosePlot(id: string) {
  selectedId = id;
  if (!id) { scene.select(null); params = null; renderParams(); return; }
  scene.select(id);
  scene.focusPlot(id);
  params = scene.getSelectedParams();
  renderParams();
}

function changeParam(key: keyof BuildHallParams, value: BuildHallParams[keyof BuildHallParams]) {
  if (!params || !selectedId) return;
  params = { ...params, [key]: value } as BuildHallParams;
  scene.rebuildPlot(selectedId, params);
  renderParams();
}

try {
  scene = new CityScene(canvas, {
    onSelect: (plot) => { selectedId = plot?.id ?? ""; params = scene.getSelectedParams(); renderParams(); },
    onMetrics: renderMetrics,
  });
  scene.start();
} catch (e) {
  const box = q<HTMLElement>("#error");
  box.hidden = false;
  box.textContent = e instanceof Error ? e.message : "场景初始化失败";
  throw e;
}

for (const btn of app.querySelectorAll<HTMLButtonElement>("[data-state]"))
  btn.addEventListener("click", () => switchState(btn.dataset.state as CityState));

plotSel.addEventListener("change", () => choosePlot(plotSel.value));
q<HTMLButtonElement>("#night").addEventListener("click", (e) => {
  night = !night;
  (e.currentTarget as HTMLButtonElement).classList.toggle("on", night);
  (e.currentTarget as HTMLButtonElement).textContent = night ? "日景" : "夜景";
  scene.setNight(night);
});
q<HTMLButtonElement>("#reset").addEventListener("click", () => scene.resetCamera());
q<HTMLButtonElement>("#fold").addEventListener("click", (e) => {
  panelOpen = !panelOpen;
  q<HTMLElement>("#panel").hidden = !panelOpen;
  (e.currentTarget as HTMLButtonElement).textContent = panelOpen ? "收起" : "展开";
});

for (const el of app.querySelectorAll<HTMLElement>(".field[data-key]")) {
  const key = el.dataset.key as keyof BuildHallParams;
  el.querySelector("input")!.addEventListener("input", (e) =>
    changeParam(key, Number((e.currentTarget as HTMLInputElement).value)));
}
for (const btn of app.querySelectorAll<HTMLButtonElement>("[data-roof]"))
  btn.addEventListener("click", () => changeParam("roof", btn.dataset.roof as RoofType));
q<HTMLInputElement>("#dbl").addEventListener("change", (e) =>
  changeParam("dbl", (e.currentTarget as HTMLInputElement).checked));
