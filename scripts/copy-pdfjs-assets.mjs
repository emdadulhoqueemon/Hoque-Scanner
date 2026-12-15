// Copies pdf.js runtime assets (cmaps, standard fonts, wasm decoders) into
// public/pdfjs so the PDF Merge & Compress tool can load them at runtime.
// The output folder is git-ignored and regenerated on install / build.
import { cp, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'node_modules', 'pdfjs-dist');
const dest = path.join(root, 'public', 'pdfjs');
const dirs = ['cmaps', 'standard_fonts', 'wasm'];

if (!existsSync(src)) {
  console.warn('[copy-pdfjs-assets] pdfjs-dist is not installed yet, skipping.');
  process.exit(0);
}

await rm(dest, { recursive: true, force: true });
for (const dir of dirs) {
  const from = path.join(src, dir);
  if (!existsSync(from)) continue;
  await mkdir(path.join(dest, dir), { recursive: true });
  await cp(from, path.join(dest, dir), { recursive: true });
}
console.log('[copy-pdfjs-assets] pdf.js runtime assets copied to public/pdfjs');
