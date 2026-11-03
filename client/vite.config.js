import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      // React and the router change far less often than the app, so they get their
      // own file and stay cached across app deploys.
      output: { manualChunks: { vendor: ['react', 'react-dom', 'react-router-dom'] } },
    },
  },
  server: {
    proxy: {
      '/api': 'http://localhost:4000',
    },
  },
});
