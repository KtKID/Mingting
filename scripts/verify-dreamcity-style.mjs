// 用真实 Chrome 走 file:// 打开单文件，抓控制台错误 + 截图 + 测试风格开关。
import { chromium } from "@playwright/test";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const html = resolve(process.cwd(), "assets/盛世长安 · 理想都城.html");
const outdir = resolve(process.cwd(), "reports/dream-city");
const browser = await chromium.launch({
  headless: true,
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: ["--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"],
});
const ctx = await browser.newContext({ viewport: { width: 1080, height: 720 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
const warns = [];
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
  if (m.type() === "warning") warns.push(m.text());
});
page.on("pageerror", (e) => errors.push("PAGEERROR: " + e.message));

await page.goto(pathToFileURL(html).href, { waitUntil: "load" });
await page.waitForTimeout(1500);
// 关掉入场遮罩
await page.evaluate(() => document.getElementById("enter")?.click());
await page.waitForTimeout(800);

async function shot(name) {
  await page.screenshot({ path: resolve(outdir, name) });
  console.log("shot", name);
}

// 电影风格：默认黄昏全景
await shot("style-01-cinematic-黄昏.png");
// 大殿仰观机位（接近水平，看天空/神光是否成立）
await page.evaluate(() => document.querySelector('[data-shot="2"]')?.click());
await page.waitForTimeout(1400);
await shot("style-01b-cinematic-大殿仰观.png");
await page.evaluate(() => document.querySelector('[data-shot="0"]')?.click());
await page.waitForTimeout(1000);

// 切到深夜（看灯火 + 风格在夜景的表现）
await page.evaluate(() => {
  const r = document.getElementById("time");
  if (r) { r.value = "78"; r.dispatchEvent(new Event("input", { bubbles: true })); }
});
await page.waitForTimeout(1200);
await shot("style-02-cinematic-夜景.png");
// 回黄昏，切原生风格对比
await page.evaluate(() => {
  const r = document.getElementById("time");
  if (r) { r.value = "46"; r.dispatchEvent(new Event("input", { bubbles: true })); }
  document.querySelector('[data-style="native"]')?.click();
});
await page.waitForTimeout(600);
await shot("style-03-native-黄昏对比.png");

// 拉近测试：滚轮向下拉到最小视野，检查近裁剪是否会把近处建筑斜切掉
await page.evaluate(() => document.querySelector('[data-style="cinematic"]')?.click());
await page.waitForTimeout(400);
await page.mouse.move(540, 360);
for (let i = 0; i < 30; i++) { await page.mouse.wheel(0, -120); await page.waitForTimeout(15); }
await page.waitForTimeout(1000);
await shot("style-04-拉近电影-无裁切.png");
await page.evaluate(() => document.querySelector('[data-style="native"]')?.click());
await page.waitForTimeout(500);
await shot("style-05-拉近原生-无裁切.png");

console.log("=== console errors (" + errors.length + ") ===");
errors.slice(0, 30).forEach((e) => console.log("  ERR", e));
console.log("=== console warns (" + warns.length + ") ===");
warns.slice(0, 20).forEach((w) => console.log("  WARN", w));

await browser.close();
