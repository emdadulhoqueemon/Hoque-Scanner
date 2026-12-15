import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Hoque Scanner — fully client-side document & ID card scanner.
// `base: './'` + HashRouter keeps the production build portable to any static
// host (including GitHub Pages project sites) without server rewrites.
export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    allowedHosts: true,
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1600,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
  },
});
