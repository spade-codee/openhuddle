import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In dev, the Vite server (5173) proxies /api to the app server (3000).
export default defineConfig({
  plugins: [react()],
  // One React for everything (Excalidraw's deps would otherwise pick up a second, hoisted copy).
  resolve: { dedupe: ['react', 'react-dom'] },
  build: {
    sourcemap: process.env.E2E_LIVEKIT ? true : undefined, chunkSizeWarningLimit: 1200 },
  server: {
    host: true,
    port: 5173,
    proxy: { '/api': 'http://localhost:3000' },
  },
});
