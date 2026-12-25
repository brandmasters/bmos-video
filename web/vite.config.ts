import { defineConfig } from 'vite';

const server = 'http://127.0.0.1:4890';

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  server: {
    host: '127.0.0.1',
    port: 4891,
    strictPort: true,
    proxy: { '/api': server, '/media': server },
  },
  preview: { host: '127.0.0.1', port: 4891, strictPort: true, proxy: { '/api': server, '/media': server } },
  build: { outDir: 'dist', emptyOutDir: true },
});
