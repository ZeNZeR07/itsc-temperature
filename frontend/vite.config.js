import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // listen on every network interface (LAN, Wi-Fi hotspot, Tailscale), not only localhost
    host: true,
    proxy: {
      // changeOrigin: false keeps the browser's Host header, so the backend's same-origin check (core/http.js)
      // accepts the page whether it was opened by localhost or by a LAN / Tailscale IP
      '/api': { target: 'http://localhost:3001', changeOrigin: false },
      '/socket.io': { target: 'http://localhost:3001', ws: true, changeOrigin: false },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.js'],
    include: ['src/**/*.test.{js,jsx}'],
  },
});
