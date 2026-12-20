import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { dialkit } from 'dialkit/vite';

export default defineConfig({
  root: 'src/client',
  plugins: [react(), dialkit()],
  build: { outDir: '../../dist/client', emptyOutDir: true },
  worker: { format: 'es' },
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:8787' },
  },
});
