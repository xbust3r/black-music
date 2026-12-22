import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        obsidian: {
          950: '#050811',
          900: '#0D1426',
          850: '#0A1020',
          800: '#121C36',
          750: '#182444',
          700: '#1E2D52',
          600: '#2A3B66',
        },
        surface: {
          DEFAULT: '#0D1426',
          elevated: '#0A1020',
          hover: '#121C36',
        },
        accent: {
          DEFAULT: '#0066FF',
          bright: '#2B82FF',
          green: '#00FF66',
        },
        saenz: {
          deep: '#050811',
          surface: '#0D1426',
          hover: '#121C36',
          blue: '#2A78B6',
          green: '#40AE71',
        },
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Display"',
          '"SF Pro Text"',
          '"Segoe UI"',
          'Roboto',
          'Helvetica',
          'Arial',
          'sans-serif',
        ],
        mono: [
          '"SF Mono"',
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Monaco',
          'Consolas',
          'monospace',
        ],
      },
      boxShadow: {
        glow: '0 0 24px rgba(0, 102, 255, 0.42)',
        'glow-green': '0 0 24px rgba(0, 255, 102, 0.32)',
        panel: '0 16px 40px rgba(0, 0, 0, 0.6)',
      },
    },
  },
  plugins: [],
};

export default config;
