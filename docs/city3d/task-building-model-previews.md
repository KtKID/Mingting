# 理想都城独立建筑模型与参数化预览

> 所属模块：[3D 可视化开发记录](README.md)
> 状态：已完成
> 创建：2026-11-17
> 流程：qdev

## ① 需求与变更

用户指定以 `assets/盛世长安 · 理想都城.html` 对应的源码为基础，把单独建筑拆成独立模型文件，并制作独立预览 HTML。预览页可以向模型传递参数，修改建筑大小和结构；不是把整座城市简单缩放，也不是从压缩后的 HTML 反向拆代码。

范围为六类已有建筑：大殿、楼阁、宝塔、城楼、牌坊、亭子。原都城源码、布局和已验收 HTML 保持可用；保留当前工作区已有变更，不覆盖或回退无关文件。

## ② 精简技术设计

- D1：将 `src/dreamcity/architecture.ts` 的六个建筑生成器拆到 `src/dreamcity/models/` 下的独立模块；共享几何 helper 与公共类型独立放置，`architecture.ts` 保留兼容导出，避免 `world.ts` 等原调用方失效。
- D2：模型层只接收语义材质表和参数，返回 `Building`（`group/height/width/depth`）；几何不依赖预览 UI、相机或渲染风格。
- D3：提供共享单建筑预览场景和各建筑入口。预览页只放置一个模型，提供旋转、缩放、重置及与真实生成参数对应的控件；变更参数时释放旧几何并重新生成，不用整体缩放冒充结构参数。
- D4：六个预览 HTML 分别打包到 `assets/建筑模型/`，内联 JS/CSS，支持 `file://` 双击离线打开。源码模型独立，HTML 是构建快照；构建脚本可一次重建全部预览。
- D5：参数同时可由预览 UI 和 URL 查询参数传入；非法或越界输入回落到明确的默认值/约束。页面暴露只读参数和尺寸信息用于验收，不依赖后端服务。
- R1：遵守语义材质、部件结构和合批约束；R2：不修改共享材质实例；R3：旧模型及原都城兼容；R4：构建后走真实 `file://` 浏览器验收，并断言 canvas 有可见尺寸。

## ③ 测试用例与变化

| ID | 类型 | 操作与预期 |
|---|---|---|
| B1 | 自动/构建 | TypeScript 检查与六个入口打包通过，生成六份独立 HTML。 |
| B2 | 浏览器 | 六个 HTML 均以 `file://` 打开，只显示对应单栋建筑，canvas 可见尺寸与像素尺寸均大于 0，无控制台异常。 |
| B3 | 浏览器 | 大殿修改开间、进深、台基层数、屋顶与重檐，模型结构/尺寸和参数显示随之更新；按钮与恢复默认可用。 |
| B4 | 浏览器 | 楼阁、宝塔修改层数/尺寸；城楼、牌坊、亭子修改各自尺寸或尺度，画面实际更新。 |
| B5 | 浏览器 | URL 参数能初始化模型；非法值不导致白屏；重置恢复默认参数。 |
| B6 | 浏览器/构建 | 原 `build-dreamcity.mjs` 构建成功，且本轮重建的原都城能从 `file://` 打开、点击进入并显示。 |
| B7 | qdev | 独立交付对账核对①–⑤与需求映射；独立技术验收检查代码并运行专项测试，回执落盘。 |

## ④ 技术实现

- `src/dreamcity/models/` 新增共享 `types.ts`、`geometry.ts`，以及 `grand-hall.ts`、`pavilion.ts`、`pagoda.ts`、`gate-tower.ts`、`paifang.ts`、`gazebo.ts` 六个独立模型模块；`index.ts` 统一导出。原有 `put/box/cyl/beam`、屋面、斗拱和须弥座逻辑共用一份，没有在模型间复制。
- `src/dreamcity/architecture.ts` 改为兼容再导出，`world.ts` 无需修改。六个生成器保留原有 `Building` 返回结构和默认参数；各模块额外导出参数类型与默认值，供预览和测试复用。
- `src/dreamcity/previews/BuildingPreview.ts` 是共享单建筑场景，使用同一 `DreamPalette`，场景内只添加对应建筑与灯光。支持 OrbitControls 旋转/平移/滚轮或双指缩放，以及放大、缩小、重置镜头、恢复默认按钮。
- 六个入口分别为 `previews/grand-hall.ts`、`pavilion.ts`、`pagoda.ts`、`gate-tower.ts`、`paifang.ts`、`gazebo.ts`，共享 `preview.css` 的古风亮色面板。
- 参数变更先移除并 `dispose()` 旧几何，再调用生成器创建新 `Building`，没有以 `group.scale` 替代结构参数。页面显示模型返回的宽、高、深、网格数和当前参数 JSON。
- URL 查询参数与面板使用同一套数值约束：非数值、非法枚举和非法布尔值回退默认值，越界数值限制到允许范围并按步进取值。原接口中未实际使用的 `seed` 不进入面板；屋顶控件只列出几何有区别的庑殿、歇山、悬山。
- `window.__buildingPreview` 通过不可配置、无 setter 的 getter 暴露当前快照；快照及其 `params` 均冻结，包含 `model/params/width/height/depth/meshCount`。
- `scripts/build-building-previews.mjs` 使用项目已有 esbuild 一次构建六份内联 JS/CSS、data SVG favicon 的离线 HTML，并转义 JS 中的 `</script`。产物为 `assets/建筑模型/01-大殿.html` 至 `06-亭子.html`。
- `tests/dreamcity-buildings.test.ts` 使用 `node:test + tsx` 覆盖六模型默认构建、有效 `Group`/尺寸/顶点，以及关键参数导致的尺寸或网格数变化。
- **视觉红灯修复**：首轮产物虽能生成模型数据和参数面板 DOM，但 `#app` 没有显式高度，`.building-preview` 与 `#preview-view` 均被压成 0 高，真实浏览器只显示标题和空白背景。修复在 `preview.css` 为 `#app` 增加 `height:100%` 与 `min-height:100vh`，重新打包六份 HTML；浏览器回归新增 canvas 可见尺寸、像素尺寸和面板尺寸断言，防止同类假通过。
- `scripts/qa-building-previews.mjs` 使用真实 Chrome + SwiftShader 走 `file://`，覆盖六页默认显示、六类真实 UI 调参、URL 初始化、非法/越界回落、恢复默认、镜头按钮、原都城入口，输出截图、联系表、`results.json` 与 `report.md`。

| 建筑 | 面板与 URL 参数 |
|---|---|
| 大殿 | `bays`、`depth`、`levels`、`style`、`doubleEave`、`scale` |
| 楼阁 | `floors`、`size`、`style`、`scale` |
| 宝塔 | `floors`、`size`、`scale` |
| 城楼 | `width`、`scale` |
| 牌坊 | `width`、`scale` |
| 亭子 | `size`、`scale` |

## ⑤ 验证结果

### 有效红灯与修复

修复前真实 `file://` 截图中，大殿与亭子页只有标题和参数面板，canvas 为 `1440×0`，没有任何 3D 模型；而 `window.__buildingPreview`、`meshCount` 和自动测试均已正常，说明纯数据测试不足以证明页面可见。红灯证据保留为 `reports/building-previews/red-01-大殿-空白.png`、`red-06-亭子-空白.png`，根因、修复和防回归断言已写入 `report.md`、`results.json` 与本节。首轮 x-verify-spec 对账据此判定「不通过」，提出 G1–G4 记录缺口，见 `verify-spec-initial.md`；四项均已修正。

### 本轮实际执行

| 命令/检查 | 实际结果 |
|---|---|
| `node --import tsx --test tests/dreamcity-buildings.test.ts` | 12 执行 / 12 通过 / 0 失败。 |
| `node_modules/.bin/tsc --noEmit` | 退出码 0，无输出。 |
| `node scripts/build-building-previews.mjs` | 六份离线 HTML 构建成功，单份约 509–513 KB。 |
| `node scripts/build-dreamcity.mjs` | 原都城单文件重新构建成功，约 739 KB。 |
| `git diff --check` | 退出码 0，无输出。 |
| `node scripts/qa-building-previews.mjs` | 最终 **17 通过 / 0 失败**；真实 Chrome + SwiftShader + `file://`。六页默认、六类 UI 调参、URL 传参、非法值、原都城入口全部通过；修复后六页 canvas 均为 1440×900，且无控制台/页面/请求错误。 |

浏览器证据在 `reports/building-previews/`：六张默认截图、六张调参截图、URL 参数截图、原都城回归截图、`联系表.png`、`results.json`、`report.md`。六类建筑及调参后的形体变化已逐张看图核对，未发现空白页或页面级错位。

### 独立验收

- x-verify-tech：技术验收通过。独立复核六模型分层、兼容导出、几何释放与重建、URL 约束、CSS 修复和语义材质，并实际运行 12/12 专项测试、类型检查、浏览器 QA 与原都城构建；回执 `verify-tech.md`。验收如实标注 `BuildingPreview.ts:176` 修改的是预览专属 `palette.glow` 实例，不污染原都城。
- x-verify-spec：首轮对账不通过（G1–G4），已补齐红灯叙事、⑤ 同步、B6 原都城运行时证据和独立回执；最终复核 **对账通过**，回执 `verify-spec.md`，首轮缺口留痕于 `verify-spec-initial.md`。

本轮没有运行无关全量服务回归，没有 git commit；当前工作区其他既有改动保持原样。
