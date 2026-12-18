import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'src/client',
  plugins: [react()],
  build: { outDir: '../../dist/client', emptyOutDir: true },
  worker: { format: 'es' },
  server: {
    port: 3000,
    strictPort: true,
    proxy: { '/api': 'http://localhost:8787' },
  },
});
