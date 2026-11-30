import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { defineConfig } from 'vite';
const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const api = process.env.VITE_API_TARGET ?? 'http://127.0.0.1:4000';
export default defineConfig({
  root: path('./'), envDir: path('../../'), plugins: [react(), tailwind()],
  server: { host: '0.0.0.0', port: 3000, strictPort: true, allowedHosts: process.env.CLOSER_DEV_HOSTS?.split(',').filter(Boolean) ?? [], fs: { allow: [path('../../')] },
    proxy: { '/api': api, '/socket.io': { target: api, ws: true } } },
  build: { outDir: path('../../dist/web'), emptyOutDir: true },
});
