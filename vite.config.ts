import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // `vercel dev` applies the production CSP, which blocks Vite's inline
    // React Refresh bootstrap. Disable HMR only there so the app still mounts.
    ...(process.env.VERCEL ? { hmr: false } : {}),
    watch: {
      ignored: ['**/.agents/**', '**/.codex/**', '**/.claude/**'],
    },
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          supabase: ['@supabase/supabase-js'],
          sentry: ['@sentry/react'],
          webVitals: ['web-vitals'],
        },
      },
    },
  },
});
