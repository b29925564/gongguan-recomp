#!/usr/bin/env node
/* 把 index.html 包成可以在 Claude 裡預覽的單一檔案（artifact）。
   用法：node tools/build-preview.mjs <輸出資料夾>
   會產生 recomp-preview.html 與 version.json。

   為什麼需要這一步：Claude 的預覽頁不能載入外部的圖示樣式（unpkg 上的 Phosphor），
   也會自己包一層 <html><head><body>。所以這裡做三件事：
   1. 拿掉 doctype / html / head / body 與用不到的 <link>
   2. 把 Phosphor 圖示字型內嵌成 data URI（從 npm 抓同一個版本）
   3. 第一次打開時跳過新使用者引導，直接用原版課表與中文介面
   正式的 app 完全不受影響，這個檔案不會被部署。 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'recomp-preview'));
fs.mkdirSync(out, { recursive: true });

let html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
function replace(re, to, what){
  if(!re.test(html)) throw new Error(`build-preview: 找不到 ${what}，index.html 的結構可能改了`);
  html = html.replace(re, to);
}

/* 圖示字型：版本跟著 index.html 裡的 <link> 走 */
const link = html.match(/<link rel="stylesheet" href="https:\/\/unpkg\.com\/@phosphor-icons\/web@([\d.]+)\/src\/regular\/style\.css">/);
if(!link) throw new Error('build-preview: 找不到 Phosphor 圖示的 <link>');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'phosphor-'));
const tgz = execFileSync('npm', ['pack', `@phosphor-icons/web@${link[1]}`, '--silent'], { cwd: tmp, encoding: 'utf8' }).trim().split('\n').pop();
execFileSync('tar', ['xzf', tgz, 'package/src/regular/style.css', 'package/src/regular/Phosphor.woff2'], { cwd: tmp });
const dir = path.join(tmp, 'package/src/regular');
const font = fs.readFileSync(path.join(dir, 'Phosphor.woff2')).toString('base64');
const css = fs.readFileSync(path.join(dir, 'style.css'), 'utf8')
  .replace(/src:[^;]*;/, `src:url("data:font/woff2;base64,${font}") format("woff2");`);
html = html.replace(link[0], () => `<style>${css}</style>`);

replace(/<!DOCTYPE html>\s*/i, '', 'doctype');
replace(/<html[^>]*>\s*/, '', '<html>');
replace(/<head>\s*/, '', '<head>');
replace(/<\/head>\s*<body>/, '', '</head><body>');
replace(/<\/body>\s*<\/html>\s*$/, '', '</body></html>');
replace(/<title>[^<]*<\/title>/, `<title>RECOMP 預覽</title>
<script>
/* 預覽頁專用：第一次打開時跳過新使用者引導，直接用原版課表、中文介面 */
try{ if(!localStorage.getItem("rcmeta_preview")){ localStorage.setItem("rcmeta_preview","1"); localStorage.setItem("rcmeta_onboarded","1"); localStorage.setItem("rcmeta_lang","zh"); } }catch(e){}
</script>`, '<title>');
html = html
  .replace(/<meta charset="UTF-8">\s*/i, '')
  .replace(/<meta name="viewport"[^>]*>\s*/, '')
  .replace(/<link rel="(manifest|apple-touch-icon|icon|preconnect)"[^>]*>\s*/g, '');

fs.writeFileSync(path.join(out, 'recomp-preview.html'), html);
fs.copyFileSync(path.join(ROOT, 'version.json'), path.join(out, 'version.json'));
fs.rmSync(tmp, { recursive: true, force: true });
const version = (html.match(/const APP_VERSION = '([^']+)'/) || [])[1];
console.log(`${version} → ${path.join(out, 'recomp-preview.html')} (${Math.round(html.length / 1024)} KB)`);
