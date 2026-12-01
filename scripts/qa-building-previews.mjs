// 六份独立建筑预览的真实 file:// 浏览器验收。
// 用法：node scripts/qa-building-previews.mjs
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const baseDir = resolve(root, "assets/建筑模型");
const outDir = resolve(root, "reports/building-previews");
mkdirSync(outDir, { recursive: true });

const pages = [
  { file: "01-大殿.html", model: "grand-hall", name: "大殿" },
  { file: "02-楼阁.html", model: "pavilion", name: "楼阁" },
  { file: "03-宝塔.html", model: "pagoda", name: "宝塔" },
  { file: "04-城楼.html", model: "gate-tower", name: "城楼" },
  { file: "05-牌坊.html", model: "paifang", name: "牌坊" },
  { file: "06-亭子.html", model: "gazebo", name: "亭子" },
];

// 修复前的有效红灯：模型数据和参数面板 DOM 都在，但 #app 高度坍塌导致 canvas 为 1440×0。
const redEvidence = [
  {
    file: "red-01-大殿-空白.png",
    observation: "只见标题与参数面板，3D 大殿不可见；canvas 高度为 0。",
  },
  {
    file: "red-06-亭子-空白.png",
    observation: "只见标题与参数面板，3D 亭子不可见；canvas 高度为 0。",
  },
];

const browser = await chromium.launch({
  headless: true,
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--allow-file-access-from-files"],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const results = [];
let passed = 0;
let failed = 0;

function record(name, fn) {
  try {
    fn();
    results.push({ name, status: "pass" });
    passed++;
    console.log("PASS", name);
  } catch (error) {
    results.push({ name, status: "fail", error: error instanceof Error ? error.message : String(error) });
    failed++;
    console.error("FAIL", name, error instanceof Error ? error.message : error);
  }
}

async function open(file, query = "") {
  const page = await context.newPage();
  const errors = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`CONSOLE: ${message.text()}`);
  });
  page.on("pageerror", (error) => errors.push(`PAGEERROR: ${error.message}`));
  page.on("requestfailed", (request) => errors.push(`REQUEST: ${request.url()} ${request.failure()?.errorText ?? ""}`));
  await page.goto(`${pathToFileURL(resolve(baseDir, file)).href}${query}`, { waitUntil: "load" });
  await page.waitForFunction(() => window.__buildingPreview !== undefined, null, { timeout: 20000 });
  await page.waitForTimeout(800);
  return { page, errors };
}

async function openAbsolute(filePath, query = "") {
  const page = await context.newPage();
  const errors = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`CONSOLE: ${message.text()}`);
  });
  page.on("pageerror", (error) => errors.push(`PAGEERROR: ${error.message}`));
  page.on("requestfailed", (request) => errors.push(`REQUEST: ${request.url()} ${request.failure()?.errorText ?? ""}`));
  await page.goto(`${pathToFileURL(filePath).href}${query}`, { waitUntil: "load" });
  await page.waitForFunction(() => document.querySelector("#view") !== null, null, { timeout: 20000 });
  return { page, errors };
}

function snapshot(page) {
  return page.evaluate(() => window.__buildingPreview);
}

async function layout(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const panel = document.querySelector(".preview-panel");
    return {
      canvas: canvas?.getBoundingClientRect().toJSON(),
      panel: panel?.getBoundingClientRect().toJSON(),
      canvasPixels: canvas ? { width: canvas.width, height: canvas.height } : null,
    };
  });
}

function assertRenderable(snap, view, model) {
  assert.equal(snap.model, model, "模型标识必须匹配");
  for (const key of ["width", "height", "depth"]) {
    assert.ok(Number.isFinite(snap[key]) && snap[key] > 0, `${key} 必须是有限正数`);
  }
  assert.ok(snap.meshCount > 0, "模型必须包含网格");
  assert.ok(view.canvas && view.canvas.width > 800 && view.canvas.height > 500, "canvas 必须有可见尺寸");
  assert.ok(view.canvasPixels && view.canvasPixels.width > 0 && view.canvasPixels.height > 0, "canvas 像素尺寸不能为 0");
  assert.ok(view.panel && view.panel.width > 200 && view.panel.height > 200, "参数面板必须可见");
}

function changedMetrics(before, after) {
  const keys = ["width", "height", "depth", "meshCount"];
  return keys.some((key) => before[key] !== after[key]);
}

async function setNumber(page, key, value) {
  await page.locator(`[data-param="${key}"]`).fill(String(value));
}

async function screenshot(page, name) {
  await page.screenshot({ path: resolve(outDir, name) });
}

// B2：六页默认状态，真实 file:// 打开并逐页截图。
const defaultScreenshots = [];
for (let i = 0; i < pages.length; i++) {
  const item = pages[i];
  const { page, errors } = await open(item.file);
  const snap = await snapshot(page);
  const view = await layout(page);
  const filename = `default-${String(i + 1).padStart(2, "0")}-${item.name}.png`;
  await screenshot(page, filename);
  defaultScreenshots.push({ file: filename, label: `${item.name} · 默认` });
  record(`B2-${item.name}：file:// 打开且模型可见`, () => {
    assertRenderable(snap, view, item.model);
    assert.deepEqual(errors, [], "不应有控制台、页面或请求错误");
  });
  results.push({ name: `${item.name} 默认快照`, status: "info", snapshot: snap, layout: view, screenshot: filename });
  await page.close();
}

// B3：大殿全部参数通过真实控件修改；按钮与恢复默认也实际点击。
{
  const { page, errors } = await open("01-大殿.html");
  const before = await snapshot(page);
  await setNumber(page, "bays", 5);
  await setNumber(page, "depth", 3);
  await setNumber(page, "levels", 1);
  await page.locator('[data-param="style"]').selectOption("xieshan");
  await page.locator('[data-param="doubleEave"]').uncheck();
  await setNumber(page, "scale", 1.2);
  await page.waitForTimeout(300);
  const after = await snapshot(page);
  await screenshot(page, "changed-01-大殿.png");
  defaultScreenshots.push({ file: "changed-01-大殿.png", label: "大殿 · 调参后" });
  record("B3：大殿参数控件重建几何", () => {
    assert.deepEqual(after.params, {
      bays: 5, depth: 3, levels: 1, style: "xieshan", doubleEave: false, scale: 1.2,
    });
    assert.ok(changedMetrics(before, after), "调参必须改变尺寸或网格数");
    assert.ok(after.meshCount < before.meshCount, "减少开间/进深/台基/重檐应减少网格");
  });
  await page.locator("#zoom-in").click();
  await page.locator("#zoom-out").click();
  await page.locator("#reset-camera").click();
  await page.locator("#reset-params").click();
  const reset = await snapshot(page);
  record("B3：镜头按钮与恢复默认", () => {
    assert.deepEqual(reset.params, before.params, "恢复默认应还原全部参数");
    assert.deepEqual(errors, [], "交互过程不应产生错误");
  });
  await page.close();
}

// B4：其余五类通过真实控件修改全部可用参数。
const interactionCases = [
  {
    file: "02-楼阁.html", name: "楼阁", beforeModel: "pavilion",
    apply: async (page) => {
      await setNumber(page, "floors", 5);
      await setNumber(page, "size", 16);
      await page.locator('[data-param="style"]').selectOption("wudian");
      await setNumber(page, "scale", 1.2);
    },
    params: { floors: 5, size: 16, style: "wudian", scale: 1.2 },
  },
  {
    file: "03-宝塔.html", name: "宝塔", beforeModel: "pagoda",
    apply: async (page) => {
      await setNumber(page, "floors", 4);
      await setNumber(page, "size", 11);
      await setNumber(page, "scale", 1.2);
    },
    params: { floors: 4, size: 11, scale: 1.2 },
  },
  {
    file: "04-城楼.html", name: "城楼", beforeModel: "gate-tower",
    apply: async (page) => {
      await setNumber(page, "width", 42);
      await setNumber(page, "scale", 1.2);
    },
    params: { width: 42, scale: 1.2 },
  },
  {
    file: "05-牌坊.html", name: "牌坊", beforeModel: "paifang",
    apply: async (page) => {
      await setNumber(page, "width", 22);
      await setNumber(page, "scale", 1.2);
    },
    params: { width: 22, scale: 1.2 },
  },
  {
    file: "06-亭子.html", name: "亭子", beforeModel: "gazebo",
    apply: async (page) => {
      await setNumber(page, "size", 9);
      await setNumber(page, "scale", 1.2);
    },
    params: { size: 9, scale: 1.2 },
  },
];
for (let i = 0; i < interactionCases.length; i++) {
  const item = interactionCases[i];
  const { page, errors } = await open(item.file);
  const before = await snapshot(page);
  await item.apply(page);
  await page.waitForTimeout(250);
  const after = await snapshot(page);
  const filename = `changed-${String(i + 2).padStart(2, "0")}-${item.name}.png`;
  await screenshot(page, filename);
  defaultScreenshots.push({ file: filename, label: `${item.name} · 调参后` });
  record(`B4-${item.name}：参数控件重建几何`, () => {
    assert.equal(before.model, item.beforeModel);
    assert.deepEqual(after.params, item.params);
    assert.ok(changedMetrics(before, after), "调参必须改变尺寸或网格数");
    assert.deepEqual(errors, [], "调参过程不应产生错误");
  });
  await page.close();
}

// B5：URL 初始化与非法/越界值安全回落。
{
  const { page, errors } = await open("01-大殿.html", "?bays=5&depth=3&doubleEave=false&style=xieshan");
  const snap = await snapshot(page);
  const view = await layout(page);
  await screenshot(page, "url-01-大殿.png");
  defaultScreenshots.push({ file: "url-01-大殿.png", label: "大殿 · URL 参数" });
  record("B5：URL 参数初始化大殿", () => {
    assert.equal(snap.params.bays, 5);
    assert.equal(snap.params.depth, 3);
    assert.equal(snap.params.doubleEave, false);
    assert.equal(snap.params.style, "xieshan");
    assertRenderable(snap, view, "grand-hall");
    assert.deepEqual(errors, []);
  });
  await page.close();
}
{
  const { page, errors } = await open("03-宝塔.html", "?floors=4&size=11");
  const snap = await snapshot(page);
  record("B5：URL 参数初始化宝塔", () => {
    assert.equal(snap.params.floors, 4);
    assert.equal(snap.params.size, 11);
    assert.ok(snap.height > 0 && snap.meshCount > 0);
    assert.deepEqual(errors, []);
  });
  await page.close();
}
{
  const { page, errors } = await open("01-大殿.html", "?bays=abc&levels=99&style=bad&scale=-5&doubleEave=maybe");
  const snap = await snapshot(page);
  const view = await layout(page);
  const status = await page.locator("#preview-status").innerText();
  record("B5：非法与越界参数安全回落", () => {
    assert.equal(snap.params.bays, 9, "非数值应回退默认");
    assert.equal(snap.params.levels, 4, "越界数值应限制到上限");
    assert.equal(snap.params.style, "wudian", "非法枚举应回退默认");
    assert.equal(snap.params.scale, 0.7, "越界尺度应限制到下限");
    assert.equal(snap.params.doubleEave, true, "非法布尔值应回退默认");
    assert.match(status, /非法或越界/, "状态区应说明已安全处理");
    assertRenderable(snap, view, "grand-hall");
    assert.deepEqual(errors, []);
  });
  await page.close();
}

// B6：本轮重建后的原都城仍能从 file:// 入口打开、进入并显示。
{
  const { page, errors } = await openAbsolute(resolve(root, "assets/盛世长安 · 理想都城.html"));
  await page.locator("#enter").click();
  await page.waitForTimeout(1800);
  const city = await page.evaluate(() => {
    const canvas = document.querySelector("#view");
    return {
      canvas: canvas?.getBoundingClientRect().toJSON(),
      canvasPixels: canvas ? { width: canvas.width, height: canvas.height } : null,
      metrics: document.querySelector("#metrics")?.textContent?.trim() ?? "",
      introGone: document.querySelector(".intro")?.classList.contains("gone") ?? false,
    };
  });
  await screenshot(page, "original-理想都城.png");
  defaultScreenshots.push({ file: "original-理想都城.png", label: "原都城 · 回归" });
  record("B6：原都城 file:// 入口仍可使用", () => {
    assert.ok(city.canvas && city.canvas.width > 800 && city.canvas.height > 500, "原都城 canvas 必须可见");
    assert.ok(city.canvasPixels && city.canvasPixels.width > 0 && city.canvasPixels.height > 0, "原都城 canvas 像素尺寸不能为 0");
    assert.ok(city.introGone, "真实点击入城后应移除引导层");
    assert.ok(city.metrics.length > 0, "性能指标区应有内容");
    assert.deepEqual(errors, [], "原都城入口不应有控制台、页面或请求错误");
  });
  results.push({ name: "原都城运行时快照", status: "info", city, screenshot: "original-理想都城.png" });
  await page.close();
}

// 浏览器内渲染联系表，用 data URI 避免 file:// 图片跨域。
{
  const cards = defaultScreenshots.map((item) => {
    const b64 = readFileSync(resolve(outDir, item.file)).toString("base64");
    return `<figure><img src="data:image/png;base64,${b64}"><figcaption>${item.label}</figcaption></figure>`;
  }).join("");
  const sheet = await context.newPage();
  await sheet.setViewportSize({ width: 1440, height: 1080 });
  await sheet.setContent(`<!doctype html><meta charset="utf-8"><style>
    body{margin:0;background:#ded8c9;color:#3e3429;font:13px -apple-system,sans-serif}
    .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;padding:8px}
    figure{margin:0;background:#fff;border:1px solid #c8bd9f}
    img{width:100%;height:310px;object-fit:cover;display:block}
    figcaption{padding:8px 10px;border-top:1px solid #ddd2b7}
  </style><div class="grid">${cards}</div>`, { waitUntil: "load" });
  await sheet.screenshot({ path: resolve(outDir, "联系表.png"), fullPage: true });
  await sheet.close();
}

const redSection = redEvidence.map((item) => `- ${item.file}：${item.observation}`).join("\n");
writeFileSync(resolve(outDir, "results.json"), JSON.stringify({
  passed,
  failed,
  redEvidence,
  verification: {
    spec: "reports/building-previews/verify-spec.md",
    tech: "reports/building-previews/verify-tech.md",
  },
  results,
  screenshots: defaultScreenshots,
}, null, 2), "utf8");
writeFileSync(resolve(outDir, "report.md"), `# 独立建筑预览浏览器验收

- 执行：\`node scripts/qa-building-previews.mjs\`
- 入口：真实 Chrome + \`file://\` + SwiftShader
- 结果：**${passed} 通过 / ${failed} 失败**
- 证据：六张默认截图、六张调参截图、URL 参数截图、原都城回归截图、\`联系表.png\`、\`results.json\`

## 有效红灯与修复

修复前 \`#app\` 没有显式高度，\`.building-preview\` 与 canvas 均坍塌为 0 高；虽然 \`window.__buildingPreview\` 已生成且自动测试通过，真实页面只有标题和参数面板，没有 3D 模型。这是自动测试没覆盖布局导致的假通过，截图已保留：

${redSection}

修复：\`src/dreamcity/previews/preview.css\` 为 \`#app\` 增加 \`height: 100%\` 与 \`min-height: 100vh\`，重新打包六份 HTML。浏览器专项新增 canvas 可见尺寸和像素尺寸断言，防止回归；修复后六页 canvas 均为 1440×900。

## 用例

${results.map((r) => `- ${r.status === "pass" ? "通过" : r.status === "fail" ? "失败" : "信息"}：${r.name}${r.error ? ` — ${r.error}` : ""}`).join("\n")}
`, "utf8");

await browser.close();
console.log(`RESULT ${passed} passed / ${failed} failed`);
console.log(`REPORT ${resolve(outDir, "report.md")}`);
if (failed > 0) process.exitCode = 1;
