/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: '#F7F3E9',
        surface: '#FFFDF6',
        ink: '#1B1815',
        stage: '#141210',
        till: '#0B6B4B',
        tillbright: '#12805C',
        stamp: '#B3261E',
        muted: '#6B645A',
      },
      fontFamily: {
        sans: ['Archivo', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'monospace'],
      },
    },
  },
  plugins: [],
};
