import { cp, mkdir } from 'node:fs/promises';
await mkdir('public/opencv', { recursive: true });
await cp('node_modules/@techstark/opencv-js/dist/opencv.js', 'public/opencv/opencv.js');
