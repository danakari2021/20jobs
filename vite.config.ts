import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * The browser only ever talks to this dev server on port 3000.
 * `/api/*` is proxied to the API process, so the app is single-origin:
 * session cookies are same-site and no CORS configuration is needed.
 */
export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
    proxy: {
      '/api': {
        target: process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:4000',
        changeOrigin: false,
      },
    },
    watch: {
      // Bind mounts do not always emit inotify events reliably.
      usePolling: true,
      interval: 300,
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
