// Copies the runtime files the extension loads into lib/ (kept out of git).
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const nm = new URL('../node_modules/', import.meta.url).pathname;
const tfDir = join(nm, '@huggingface/transformers');
const ortDir = [join(tfDir, 'node_modules/onnxruntime-web'), join(nm, 'onnxruntime-web')].find(existsSync);
if (!existsSync(tfDir) || !ortDir) throw new Error('Run `npm install` first.');
const out = new URL('../lib/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });

const files = [
  [join(tfDir, 'dist/transformers.min.js'), 'transformers.min.js'],
  [join(ortDir, 'dist/ort-wasm-simd-threaded.asyncify.mjs'), 'ort-wasm-simd-threaded.asyncify.mjs'],
  [join(ortDir, 'dist/ort-wasm-simd-threaded.asyncify.wasm'), 'ort-wasm-simd-threaded.asyncify.wasm'],
  [join(tfDir, 'LICENSE'), 'transformers.LICENSE'],
  [join(ortDir, 'LICENSE'), 'onnxruntime.LICENSE'],
];
for (const [from, to] of files) {
  try { copyFileSync(from, join(out, to)); } catch (e) { if (!to.endsWith('LICENSE')) throw e; }
}
const ortVer = JSON.parse(readFileSync(join(ortDir, 'package.json'), 'utf8')).version;
console.log(`lib/ ready (transformers.js + onnxruntime-web ${ortVer})`);
