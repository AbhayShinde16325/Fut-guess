import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: '#f2f1ec',
        ink: '#111111',
        muted: '#5f5f5a',
        line: '#d9d8d2',
        pink: '#FC1E89',
        yellow: '#FEE23C',
        cyan: '#20C7FC',
        pitch: {
          950: '#111111',
          900: '#1a1a1a',
          800: '#222222',
          700: '#333333',
        },
        lime: {
          300: '#fde68a',
          400: '#FEE23C',
          500: '#f5d90a',
        },
        electric: {
          400: '#67d9fb',
          500: '#20C7FC',
        },
      },
      boxShadow: {
        panel: '0 1px 2px rgba(14,14,14,0.04)',
        glow: '0 0 0 2px #c8005f',
      },
      fontFamily: {
        sans: ['Archivo', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['Archivo', 'Impact', 'Haettenschweiler', 'Arial Narrow Bold', 'sans-serif'],
        mono: ['SFMono-Regular', 'Consolas', 'Liberation Mono', 'monospace'],
      },
    },
  },
  plugins: [],
} satisfies Config;
