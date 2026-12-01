// 把 src/dreamcity/main.ts 打成单文件 HTML（内联 three + CSS + JS），双击即开、离线可用。
// 用法：node scripts/build-dreamcity.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const root = process.cwd();
const css = readFileSync(resolve(root, "src/dreamcity/dream.css"), "utf8");
const js = execFileSync(
  resolve(root, "node_modules/.bin/esbuild"),
  [resolve(root, "src/dreamcity/main.ts"), "--bundle", "--format=iife", "--platform=browser", "--target=es2020", "--minify"],
  { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
);
// JS 里出现 </script 会提前闭合标签
const safeJs = js.replace(/<\/script/gi, "<\\/script");

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>盛世长安 · 理想都城</title>
<link rel="icon" href="data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 64 64%22><rect width=%2264%22 height=%2264%22 rx=%228%22 fill=%22%23a83228%22/><text x=%2232%22 y=%2247%22 font-size=%2242%22 text-anchor=%22middle%22 fill=%22%23f7e9cf%22>夢</text></svg>" />
<style>html,body{margin:0;padding:0;height:100%;overflow:hidden;background:#1a2030;}
${css}
</style>
</head>
<body><div id="app"></div><script>${safeJs}</script></body></html>
`;

const out = resolve(root, "assets/盛世长安 · 理想都城.html");
writeFileSync(out, html, "utf8");
console.log(`built ${out} (${(html.length / 1024).toFixed(0)} KB)`);
