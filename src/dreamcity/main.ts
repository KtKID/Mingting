import { DreamScene, type DreamMetrics } from "./DreamScene";

/** 理想都城独立入口（无 React 依赖，esbuild 内联打包） */
const app = document.getElementById("app")!;
app.innerHTML = `
<div class="dream">
  <canvas id="view" aria-label="理想都城三维视图"></canvas>
  <div class="vignette"></div>
  <header class="top">
    <div class="brand">
      <div class="seal">夢</div>
      <div>
        <h1>盛世長安</h1>
        <p>一座心中的中国古代都城 · 实时三维</p>
      </div>
    </div>
    <div class="top-right">
      <span class="badge" id="shot-name">都城全景</span>
    </div>
  </header>

  <div class="intro" id="intro">
    <div class="intro-inner">
      <div class="rule"></div>
      <h2>九重城阙 · 万家灯火</h2>
      <p>背山面水，中轴贯城。三层须弥座托起重檐庑殿，七级浮屠立于宫城之侧。<br/>
         朱雀门外石桥横波，御道两侧槐柳成行，日暮时分，坊市灯火次第而明。</p>
      <div class="rule"></div>
      <button id="enter">入 城</button>
    </div>
  </div>

  <aside class="panel" id="panel">
    <div class="group">
      <div class="label">时辰 <b id="time-label">黄昏</b></div>
      <input type="range" id="time" min="0" max="100" value="12" />
      <div class="scale"><span>正午</span><span>黄昏</span><span>入夜</span><span>深夜</span></div>
      <div class="btn-row">
        <button data-time="8">白昼</button>
        <button data-time="46" class="active">暮色</button>
        <button data-time="100">夜阑</button>
      </div>
    </div>
    <div class="group">
      <div class="label">镜头</div>
      <div class="shots" id="shots"></div>
    </div>
    <div class="group">
      <div class="label">渲染</div>
      <div class="btn-row">
        <button data-style="cinematic" class="active">电影</button>
        <button data-style="native">原生</button>
      </div>
    </div>
    <div class="group">
      <button id="cruise" class="wide">◈ 开始巡游</button>
      <button id="fold" class="wide ghost">收起面板</button>
    </div>
    <div class="metrics" id="metrics">
      <div><span>帧率</span><b id="m-fps">—</b></div>
      <div><span>绘制</span><b id="m-draw">—</b></div>
      <div><span>三角面</span><b id="m-tri">—</b></div>
    </div>
  </aside>

  <div class="hint" id="hint">拖拽旋转 · 右键 / Shift 平移 · 滚轮缩放</div>
  <div class="error" id="error" hidden></div>
</div>`;

const $ = <T extends Element>(s: string) => document.querySelector(s) as T;
const canvas = $<HTMLCanvasElement>("#view");
const timeRange = $<HTMLInputElement>("#time");
const timeLabel = $<HTMLElement>("#time-label");
const shotsBox = $<HTMLElement>("#shots");
const shotName = $<HTMLElement>("#shot-name");

let scene: DreamScene;
const SHOT_NAMES = ["都城全景", "中轴御道", "大殿仰观", "塔影园林", "朱雀门"];

function timeText(v: number): string {
  if (v < 0.18) return "正午";
  if (v < 0.4) return "午后";
  if (v < 0.6) return "黄昏";
  if (v < 0.82) return "入夜";
  return "深夜";
}

function renderMetrics(m: DreamMetrics) {
  $<HTMLElement>("#m-fps").textContent = `${m.fps}`;
  $<HTMLElement>("#m-draw").textContent = `${m.drawCalls}`;
  $<HTMLElement>("#m-tri").textContent = m.triangles > 1000
    ? `${(m.triangles / 1000).toFixed(0)}k` : `${m.triangles}`;
}

try {
  scene = new DreamScene(canvas, {
    onMetrics: renderMetrics,
    onTime: (p) => { timeLabel.textContent = timeText(p); },
  });
  scene.start();
} catch (e) {
  const box = $<HTMLElement>("#error");
  box.hidden = false;
  box.textContent = e instanceof Error ? e.message : "场景初始化失败";
  throw e;
}

// 机位按钮
SHOT_NAMES.forEach((name, i) => {
  const b = document.createElement("button");
  b.textContent = name;
  b.dataset.shot = String(i);
  if (i === 0) b.classList.add("active");
  b.addEventListener("click", () => {
    scene.setShot(i);
    shotName.textContent = name;
    shotsBox.querySelectorAll("button").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
  });
  shotsBox.appendChild(b);
});

// 时辰
timeRange.addEventListener("input", () => {
  const v = Number(timeRange.value) / 100;
  scene.setDayPhase(v);
  timeLabel.textContent = timeText(v);
  document.querySelectorAll("[data-time]").forEach((b) => b.classList.remove("active"));
});
document.querySelectorAll<HTMLButtonElement>("[data-time]").forEach((b) => {
  b.addEventListener("click", () => {
    const v = Number(b.dataset.time);
    timeRange.value = String(v);
    scene.setDayPhase(v / 100);
    timeLabel.textContent = timeText(v / 100);
    document.querySelectorAll("[data-time]").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
  });
});

// 渲染风格切换（默认电影级）
document.querySelectorAll<HTMLButtonElement>("[data-style]").forEach((b) => {
  b.addEventListener("click", () => {
    scene.setRenderStyle(b.dataset.style as "cinematic" | "native");
    document.querySelectorAll("[data-style]").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
  });
});

// 巡游
const cruiseBtn = $<HTMLButtonElement>("#cruise");
cruiseBtn.addEventListener("click", () => {
  const on = !scene.isCruising();
  scene.setCruise(on);
  cruiseBtn.textContent = on ? "◈ 停止巡游" : "◈ 开始巡游";
  cruiseBtn.classList.toggle("active", on);
  if (on) {
    shotName.textContent = "自由巡游";
    shotsBox.querySelectorAll("button").forEach((x) => x.classList.remove("active"));
  }
});

// 面板折叠
$<HTMLButtonElement>("#fold").addEventListener("click", (e) => {
  const panel = $<HTMLElement>("#panel");
  const hidden = panel.classList.toggle("collapsed");
  (e.currentTarget as HTMLButtonElement).textContent = hidden ? "展开面板" : "收起面板";
});

// 入场
$<HTMLButtonElement>("#enter").addEventListener("click", () => {
  $<HTMLElement>("#intro").classList.add("gone");
  setTimeout(() => { $<HTMLElement>("#intro").style.display = "none"; }, 900);
});
