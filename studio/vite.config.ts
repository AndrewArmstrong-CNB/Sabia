import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The browser build proxies the API so it can be tried without the desktop shell.
const server = process.env.STUDIO_SERVER ?? 'http://127.0.0.1:8089';

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    // The server refuses requests whose Origin is not its own, so the proxy presents it.
    proxy: { '/api': { target: server, changeOrigin: true, headers: { Origin: server } } },
  },
});
