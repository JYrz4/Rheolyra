import { defineConfig } from 'vite';
import { PRODUCT_TITLE } from './src/branding.ts';
import { writeBuildMetadata } from './scripts/launcher-helper.mjs';

export default defineConfig({
  base: './',
  plugins: [
    { name: 'product-title', transformIndexHtml: html => html.replace('__PRODUCT_TITLE__', () => PRODUCT_TITLE) },
    { name: 'ohmnia-build-identity', apply: 'build', closeBundle: () => writeBuildMetadata(process.cwd()) },
  ],
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2022',
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 4178,
    strictPort: true,
  },
});
