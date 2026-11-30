# 浏览器验收记录 · T30（任务记录进度视图）

- 验证日期：2026-11-30
- 验证版本：`codex/task-records-phase-two`（最新构建 `dist/web`，基于实时历史数据只读副本启动于 `http://127.0.0.1:60396/records`）
- 浏览器：Google Chrome（浅色模式，1440×980 桌面与 390×844 窄屏）

## 操作步骤与实际结果

1. **冷启动直接打开 `/records`**：在无任何前置 cookie 的全新浏览器上下文直访 `http://127.0.0.1:60396/records`。
   - 实际结果：无会话报错（`alert` 计数为 0）；顶部横向展示 `x-memory`、`x-mingting（3 待验收）`、`杂项` 三个项目 Tab，自动选中活跃项目 `x-mingting` 并直接展开 3 个含「待验收」任务的事项，其余已完成/未拆任务事项保持紧凑折叠。
2. **核对步骤漏斗与 Feat 进度胶囊**：
   - 实际结果：顶部概览显示 `23 / 26 活跃任务已验收` 与分段进度条；步骤漏斗横向展示 `全部 34 ｜ 待开始 0 → 进行中 0 → 待验收 3 → 已验收 23 ｜ 已搁置 8`；事项下 `feat01`、`feat02` 胶囊按真实任务状态着色（紫色 `◐` 代表待验收）。
   - 点击 `feat01` 胶囊后，覆盖 `feat01` 的两条任务以暖黄浮起阴影高亮，未覆盖的两条自动降透明度，再次点击取消高亮。
3. **核对任务详情弹窗**：点击第一条待验收任务 `KMH 统一发单、结果订阅和原会话唤醒`。
   - 实际结果：弹窗顶部显示 4 步进度条（待开始/进行中已过、待验收当前高亮、已验收未到达），来源标「历史导入」收敛到详情页，正文展示完整摘要、可点击 GitHub 文档链接及中文化事件时间线（`import@mingting · 新建`）。
4. **窄屏适配（390×844）**：切换至 390×844 视口。
   - 实际结果：无横向溢出（`scrollWidth <= innerWidth`），Tab、步骤漏斗、自定义暖黄复选框及 4 步进度轨均自然换行、对齐清晰。

## 首轮发现与复验

- 首轮截图目检发现步骤轨未到达圆点的类名 `empty` 撞到了全局 `style.css` 的 `.empty { min-height: 360px }`，导致第 4 个圆点被拉伸成高椭圆；同时「收起已搁置」使用了系统默认蓝框复选框。
- 修复：将步骤轨状态类名改为带前缀的 `step-empty` / `step-passed` / `step-current`，在 `tests/project-records-ui.spec.ts` 新增圆点高度回归断言（`<= 16px`），并将复选框改为暖黄应用内样式；重构建并在相同 4 个视图复拍确认全部正常。

## 验收截图

- 桌面主视图：[screenshot-records-desktop.png](screenshot-records-desktop.png)
- Feat 联动高亮：[screenshot-records-feat-highlight.png](screenshot-records-feat-highlight.png)
- 任务详情弹窗：[screenshot-records-detail.png](screenshot-records-detail.png)
- 窄屏适配视图：[screenshot-records-mobile.png](screenshot-records-mobile.png)

## 结论

人工通过。
