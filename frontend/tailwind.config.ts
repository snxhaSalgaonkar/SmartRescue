import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#0f172a',
        muted: '#64748b',
        surface: '#ffffff',
        canvas: '#f1f5f9',
        brand: {
          DEFAULT: '#0e7490',
          dark: '#155e75',
        },
        danger: '#dc2626',
        warning: '#d97706',
        success: '#059669',
        info: '#2563eb',
        violet: {
          DEFAULT: '#7c3aed',
          50: '#f5f3ff',
          200: '#ddd6fe',
        },
        orange: {
          DEFAULT: '#ea580c',
          50: '#fff7ed',
          200: '#fed7aa',
        },
      },
      fontFamily: {
        sans: [
          'system-ui',
          '-apple-system',
          'Segoe UI',
          'Roboto',
          'Helvetica Neue',
          'Arial',
          'sans-serif',
        ],
      },
      borderRadius: {
        card: '16px',
      },
      transitionDuration: {
        150: '150ms',
      },
    },
  },
  plugins: [],
};

export default config;
