import {defineConfig} from 'vite';
// ffmpeg.wasm spawns its own worker; Vite must not pre-bundle it.
export default defineConfig({base: './', optimizeDeps: {exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util']}, build: {target: 'es2022', chunkSizeWarningLimit: 1000}, worker: {format: 'es'}});
