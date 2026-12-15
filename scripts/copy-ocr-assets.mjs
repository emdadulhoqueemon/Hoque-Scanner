import { cp, mkdir } from 'node:fs/promises';
const root = 'public/ocr';
await mkdir(`${root}/core`, { recursive: true });
await mkdir(`${root}/lang`, { recursive: true });
await cp('node_modules/tesseract.js/dist/worker.min.js', `${root}/worker.min.js`);
await cp('node_modules/tesseract.js-core', `${root}/core`, { recursive: true, filter: p => !p.includes('node_modules/tesseract.js-core/') || /\.wasm\.js$/.test(p) });
await cp('node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', `${root}/lang/eng.traineddata.gz`);
