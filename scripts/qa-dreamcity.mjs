// 全场景 QA：5 机位 × 3 时段 × 电影风格，外加原生模式、极限视角、拉近拉远。
// 生成截图 + 浏览器内渲染的缩略联系表，供逐张审查。
import { chromium } from "@playwright/test";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";

const html = resolve(process.cwd(), "assets/盛世长安 · 理想都城.html");
const outdir = resolve(process.cwd(), "reports/dream-city/qa");
import { mkdirSync } from "node:fs";
mkdirSync(outdir, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: ["--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"],
});
const ctx = await browser.newContext({ viewport: { width: 960, height: 600 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push("PAGEERROR: " + e.message));

await page.goto(pathToFileURL(html).href, { waitUntil: "load" });
await page.waitForTimeout(1200);
await page.evaluate(() => document.getElementById("enter")?.click());
await page.waitForTimeout(1000);
// 收起面板，只看画面本身
await page.evaluate(() => document.getElementById("fold")?.click());
await page.waitForTimeout(400);

const shots = ["都城全景", "中轴御道", "大殿仰观", "塔影园林", "朱雀门"];
const times = [{ n: "白昼", v: 8 }, { n: "黄昏", v: 46 }, { n: "夜阑", v: 100 }];
const made = [];

async function snap(name, label) {
  await page.screenshot({ path: resolve(outdir, name) });
  made.push({ name, label });
  console.log("shot", name, label);
}
async function setTime(v) {
  await page.evaluate((v) => {
    const r = document.getElementById("time");
    if (r) { r.value = String(v); r.dispatchEvent(new Event("input", { bubbles: true })); }
  }, v);
  await page.waitForTimeout(4200); // 昼夜平滑到位（灯火阈值需跨段，1.5s 不够）
}
async function setShot(i) {
  await page.evaluate((i) => document.querySelector(`[data-shot="${i}"]`)?.click(), i);
  await page.waitForTimeout(1400); // 相机平滑到位
}

// 电影风格：全机位 × 全时段
for (let i = 0; i < shots.length; i++) {
  await setShot(i);
  for (const t of times) {
    await setTime(t.v);
    await snap(`c-${i}-${t.n}.png`, `电影·${shots[i]}·${t.n}`);
  }
}

// 原生风格：黄昏全机位（比对回退路径）
await page.evaluate(() => document.querySelector('[data-style="native"]')?.click());
await page.waitForTimeout(400);
await setTime(46);
for (let i = 0; i < shots.length; i++) {
  await setShot(i);
  await snap(`n-${i}-黄昏.png`, `原生·${shots[i]}·黄昏`);
}

// 回到电影风格，做极限视角与缩放测试
await page.evaluate(() => document.querySelector('[data-style="cinematic"]')?.click());
await page.waitForTimeout(400);
await setShot(0);
await setTime(46);

// 极限：最平视角（phi 最小 = 往上拖）
await page.mouse.move(480, 300);
await page.mouse.down();
for (let i = 0; i < 12; i++) { await page.mouse.move(480, 300 - i * 4); await page.waitForTimeout(12); }
await page.mouse.up();
await page.waitForTimeout(1300);
await snap("x-01-最平视角.png", "极限·最平视角(phi↓)");

// 极限：最俯视角（往下拖）
await page.mouse.move(480, 300);
await page.mouse.down();
for (let i = 0; i < 24; i++) { await page.mouse.move(480, 300 + i * 4); await page.waitForTimeout(12); }
await page.mouse.up();
await page.waitForTimeout(1300);
await snap("x-02-最俯视角.png", "极限·最俯视角(phi↑)");

// 极限拉远（视野最大）
await setShot(0);
for (let i = 0; i < 30; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(10); }
await page.waitForTimeout(1300);
await snap("x-03-最远视野.png", "极限·最远视野");

// 极限拉近（视野最小）
for (let i = 0; i < 60; i++) { await page.mouse.wheel(0, -120); await page.waitForTimeout(10); }
await page.waitForTimeout(1300);
await snap("x-04-最近视野.png", "极限·最近视野");

// 平移到场景边缘（Shift 拖拽）
await setShot(0);
await page.keyboard.down("Shift");
await page.mouse.move(480, 300);
await page.mouse.down();
for (let i = 0; i < 20; i++) { await page.mouse.move(480 + i * 14, 300 + i * 10); await page.waitForTimeout(12); }
await page.mouse.up();
await page.keyboard.up("Shift");
await page.waitForTimeout(1300);
await snap("x-05-平移到边缘.png", "极限·平移到边缘");

// 夜阑拉近（灯火近景）
await setShot(2);
await setTime(100);
for (let i = 0; i < 24; i++) { await page.mouse.wheel(0, -120); await page.waitForTimeout(10); }
await page.waitForTimeout(1300);
await snap("x-06-夜阑近景灯火.png", "夜阑·大殿近景灯火");

console.log("=== console errors (" + errors.length + ") ===");
errors.slice(0, 30).forEach((e) => console.log("  ERR", e));

// 用浏览器渲染联系表：base64 内嵌截图，避免 file:// 跨域
const cellW = 300, cellH = 200, cols = 4;
const cards = made.map((m) => {
  const b64 = readFileSync(resolve(outdir, m.name)).toString("base64");
  return `<div class="card"><img src="data:image/png;base64,${b64}"><div class="lab">${m.label}</div></div>`;
}).join("");
const sheet = `<!doctype html><meta charset="utf-8"><style>
  body{margin:0;background:#111;color:#eee;font:13px -apple-system,sans-serif}
  .grid{display:grid;grid-template-columns:repeat(${cols},${cellW}px);gap:6px;padding:6px}
  .card{position:relative;width:${cellW}px;height:${cellH}px;overflow:hidden;background:#222}
  img{width:100%;height:100%;object-fit:cover;display:block}
  .lab{position:absolute;left:0;bottom:0;right:0;background:linear-gradient(transparent,#000a);padding:10px 6px 4px;font-size:12px}
</style><div class="grid">${cards}</div>`;
const sheetPage = await ctx.newPage();
await sheetPage.setViewportSize({ width: cols * (cellW + 6) + 12, height: Math.ceil(made.length / cols) * (cellH + 6) + 12 });
await sheetPage.setContent(sheet, { waitUntil: "load" });
await sheetPage.screenshot({ path: resolve(outdir, "联系表.png"), fullPage: true });
console.log("sheet", made.length, "cells");

await browser.close();
