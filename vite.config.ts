import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Some hosts restrict VITE_-prefixed secrets; expose non-prefixed client-safe
  // Supabase values when provided. The anon key is public by design; never do
  // this for SUPABASE_SERVICE_ROLE_KEY.
  define: {
    __CLIENT_SUPABASE_URL__: JSON.stringify(process.env.SUPABASE_URL ?? ''),
    __CLIENT_SUPABASE_ANON_KEY__: JSON.stringify(process.env.SUPABASE_ANON_KEY ?? ''),
  },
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
