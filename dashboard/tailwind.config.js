/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#05070d',
        panel: '#0b1120',
        edge: '#1c2740',
        neon: '#22d3ee',
        violet: '#8b5cf6',
      },
      fontFamily: {
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      boxShadow: {
        neon: '0 0 12px rgba(34,211,238,0.35)',
        violet: '0 0 12px rgba(139,92,246,0.35)',
      },
    },
  },
  plugins: [],
}
