import { useEffect, useRef, useState } from "react";
import { CityScene, type SceneMetrics } from "./CityScene";
import { PLOTS, type CityState, type Plot } from "./layout";
import { roofName, type BuildHallParams, type RoofType } from "./building";
import "./city.css";

const CN = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
const ROOFS: RoofType[] = ["yingshan", "xuanshan", "xieshan", "wudian"];

/** Project/Spec/Task → 建筑参数的映射入口，当前用确定性示例数据（见 layout.ts） */
export function CityPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<CityScene | null>(null);
  const [state, setState] = useState<CityState>("initial");
  const [selected, setSelected] = useState<Plot | null>(null);
  const [params, setParams] = useState<BuildHallParams | null>(null);
  const [metrics, setMetrics] = useState<SceneMetrics | null>(null);
  const [night, setNight] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!canvasRef.current) return;
    try {
      const scene = new CityScene(canvasRef.current, {
        onSelect: (plot) => {
          setSelected(plot);
          setParams(scene.getSelectedParams());
        },
        onMetrics: setMetrics,
      });
      sceneRef.current = scene;
      scene.start();
      return () => {
        scene.dispose();
        sceneRef.current = null;
      };
    } catch (e) {
      setError(e instanceof Error ? e.message : "场景初始化失败");
    }
  }, []);

  function switchState(next: CityState) {
    const grow = state === "initial" && next === "prosperous";
    setState(next);
    sceneRef.current?.rebuildAll(next, grow);
    setSelected(null);
    setParams(null);
    setNight((n) => {
      sceneRef.current?.setNight(n);
      return n;
    });
  }

  function choosePlot(id: string) {
    sceneRef.current?.select(id || null);
    sceneRef.current?.focusPlot(id);
    setParams(sceneRef.current?.getSelectedParams() ?? null);
  }

  function changeParam<K extends keyof BuildHallParams>(key: K, value: BuildHallParams[K]) {
    if (!params || !selected) return;
    const next = { ...params, [key]: value };
    setParams(next);
    sceneRef.current?.rebuildPlot(selected.id, next);
  }

  const triTotal = params ? undefined : undefined;

  return (
    <div className="city-page">
      <canvas ref={canvasRef} className="city-canvas" aria-label="古建城市三维视图" />
      <header className="city-top">
        <div className="city-brand">
          <span className="city-seal">明</span>
          <div>
            <h1>任务城市</h1>
            <p>程序化古建 · 参数化成长</p>
          </div>
        </div>
        <div className="city-top-actions">
          <button className={night ? "on" : ""} onClick={() => {
            const n = !night; setNight(n); sceneRef.current?.setNight(n);
          }}>{night ? "日景" : "夜景"}</button>
          <button onClick={() => sceneRef.current?.resetCamera()}>复位视角</button>
          <button className="icon" onClick={() => setPanelOpen((v) => !v)} aria-label="折叠面板">
            {panelOpen ? "收起" : "展开"}
          </button>
        </div>
      </header>

      {error && <div className="city-error" role="alert">{error}</div>}

      {panelOpen && (
        <aside className="city-panel">
          <section>
            <h2>城市状态</h2>
            <div className="seg">
              <button className={state === "initial" ? "active" : ""} onClick={() => switchState("initial")}>
                初始城市
              </button>
              <button className={state === "prosperous" ? "active" : ""} onClick={() => switchState("prosperous")}>
                繁荣城市
              </button>
            </div>
            <p className="hint">同一地块、同一相机，对比建筑成长与街市繁荣。</p>
          </section>

          <section>
            <h2>选择项目</h2>
            <select value={selected?.id ?? ""} onChange={(e) => choosePlot(e.target.value)}>
              <option value="">— 未选择 —</option>
              {PLOTS.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <p className="hint">点击画面中的建筑，或从此处选择。选中后自动对焦。</p>
          </section>

          {selected && params && (
            <section className="edit">
              <h2>{selected.name} · 建筑参数</h2>
              <div className="field">
                <label>开间 bays <b>{CN[params.bays] ?? params.bays}</b></label>
                <input type="range" min={3} max={9} step={2} value={params.bays}
                  onChange={(e) => changeParam("bays", Number(e.target.value))} />
                <small>正面柱列 = bays + 1 = {params.bays + 1} 根</small>
              </div>
              <div className="field">
                <label>进深 depth <b>{CN[params.depth]}</b></label>
                <input type="range" min={1} max={4} step={1} value={params.depth}
                  onChange={(e) => changeParam("depth", Number(e.target.value))} />
                <small>增加后向柱梁、台基与屋面</small>
              </div>
              <div className="field">
                <label>斗拱 tiers <b>{CN[params.tiers]}</b></label>
                <input type="range" min={0} max={3} step={1} value={params.tiers}
                  onChange={(e) => changeParam("tiers", Number(e.target.value))} />
                <small>檐下承托构件逐层出跳</small>
              </div>
              <div className="field">
                <label>院落进数 <b>{CN[params.courtyardCount ?? 0]}</b></label>
                <input type="range" min={0} max={2} step={1} value={params.courtyardCount ?? 0}
                  onChange={(e) => changeParam("courtyardCount", Number(e.target.value))} />
                <small>独立于单栋进深，增加围墙、院门与厢房</small>
              </div>
              <div className="field">
                <label>屋顶形制 <b>{roofName(params.roof)}</b></label>
                <div className="roof-grid">
                  {ROOFS.map((r) => (
                    <button key={r} className={params.roof === r ? "active" : ""}
                      onClick={() => changeParam("roof", r)}>
                      {roofName(r)}
                    </button>
                  ))}
                </div>
              </div>
              <label className="check">
                <input type="checkbox" checked={!!params.dbl}
                  onChange={(e) => changeParam("dbl", e.target.checked)} />
                重檐（上限形制）
              </label>
            </section>
          )}

          <section className="metrics">
            <h2>运行状态</h2>
            <dl>
              <div><dt>帧率</dt><dd>{metrics?.fps ?? "—"} fps</dd></div>
              <div><dt>帧耗时</dt><dd>{metrics?.frameMs ?? "—"} ms</dd></div>
              <div><dt>绘制调用</dt><dd>{metrics?.drawCalls ?? "—"}</dd></div>
              <div><dt>三角面</dt><dd>{metrics?.triangles?.toLocaleString() ?? "—"}</dd></div>
              <div><dt>几何体</dt><dd>{metrics?.geometries ?? "—"}</dd></div>
              <div><dt>建筑 / 居民</dt><dd>{metrics?.buildings ?? 16} / {metrics?.people ?? "—"}</dd></div>
            </dl>
          </section>
        </aside>
      )}

      <div className="city-tip">
        左键拖拽旋转 · 右键 / Shift 拖拽平移 · 滚轮缩放 · 点击建筑查看参数
      </div>
    </div>
  );
}
