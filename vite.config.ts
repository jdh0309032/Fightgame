import { defineConfig } from 'vite';

export default defineConfig({
  server: { host: true },
  assetsInclude: ['**/*.glb'],
  build: { chunkSizeWarningLimit: 1200 },
});
