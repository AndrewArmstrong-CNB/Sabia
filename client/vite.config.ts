import path from 'node:path';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The dev server proxies the API and event socket to a locally running
// `cargo run -p server` (default bind 0.0.0.0:8080).
const SERVER = 'http://127.0.0.1:8080';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 1420,
    strictPort: true,
    proxy: {
      '/api': SERVER,
      '/media': SERVER,
      '/ws': { target: SERVER, ws: true },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
