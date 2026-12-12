import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  // Vitest runs unit tests only; e2e/ belongs to Playwright (npm run test:e2e).
  test: {
    include: ['src/**/*.test.{js,jsx}'],
  },
  server: {
    port: 3000,
    open: false,
    allowedHosts: [
      'roots-engineer-move-maintain.trycloudflare.com',
      '*.trycloudflare.com',
    ],
  },
});
