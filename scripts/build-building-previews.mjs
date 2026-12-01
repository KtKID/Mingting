// 一次构建六份可双击离线打开的单建筑预览。
// 用法：node scripts/build-building-previews.mjs
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const outDir = resolve(root, "assets/建筑模型");
const css = readFileSync(resolve(root, "src/dreamcity/previews/preview.css"), "utf8");
const entries = [
  { entry: "grand-hall.ts", file: "01-大殿.html", name: "大殿" },
  { entry: "pavilion.ts", file: "02-楼阁.html", name: "楼阁" },
  { entry: "pagoda.ts", file: "03-宝塔.html", name: "宝塔" },
  { entry: "gate-tower.ts", file: "04-城楼.html", name: "城楼" },
  { entry: "paifang.ts", file: "05-牌坊.html", name: "牌坊" },
  { entry: "gazebo.ts", file: "06-亭子.html", name: "亭子" },
];
const favicon = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="8" fill="#a43b2e"/><text x="32" y="47" font-size="42" text-anchor="middle" fill="#f7e9cf">筑</text></svg>',
)}`;

mkdirSync(outDir, { recursive: true });
for (const item of entries) {
  const js = execFileSync(
    resolve(root, "node_modules/.bin/esbuild"),
    [
      resolve(root, `src/dreamcity/previews/${item.entry}`),
      "--bundle", "--format=iife", "--platform=browser", "--target=es2020", "--minify",
    ],
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
  );
  // 内联 JavaScript 中的 </script 不得提前闭合外层标签。
  const safeJs = js.replace(/<\/script/gi, "<\\/script");
  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="description" content="盛世长安 · ${item.name}独立参数化建筑模型" />
<title>${item.name} · 建筑模型</title>
<link rel="icon" href="${favicon}" />
<style>
${css}
</style>
</head>
<body><div id="app"></div><script>${safeJs}</script></body>
</html>
`;
  const out = resolve(outDir, item.file);
  writeFileSync(out, html, "utf8");
  console.log(`built ${out} (${(Buffer.byteLength(html) / 1024).toFixed(0)} KB)`);
}
