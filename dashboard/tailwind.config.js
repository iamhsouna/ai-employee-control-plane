/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: '#0a0c11',
        surface: '#101318',
        panel: '#141821',
        elevated: '#1a1f2a',
        line: '#232a37',
        line2: '#2b3342',
        muted: '#8b94a7',
        faint: '#5b6478',
        text: '#e8ebf1',
        primary: {
          DEFAULT: '#6366f1',
          hover: '#7a7cf6',
          soft: 'rgba(99,102,241,0.14)',
          ring: 'rgba(99,102,241,0.45)',
        },
        success: '#2ecc71',
        warn: '#f5a524',
        danger: '#f15b5b',
        info: '#38bdf8',
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      boxShadow: {
        soft: '0 1px 2px rgba(0,0,0,.4), 0 10px 30px rgba(0,0,0,.35)',
        pop: '0 20px 60px rgba(0,0,0,.5)',
      },
    },
  },
  plugins: [],
}
