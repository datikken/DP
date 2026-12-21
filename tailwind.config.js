/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/renderer/**/*.{ts,html}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      colors: {
        // "Hackerman" Omarchy theme palette (from its colors.toml).
        // Neutral text/border scale remapped to Hackerman foreground shades.
        slate: {
          50:  '#ddf7ff',
          100: '#ddf7ff',
          200: '#d1fffe',
          300: '#c4d2ed',
          400: '#b5c5db',
          500: '#6a6e95',
          600: '#6a6e95',
          700: '#2d3450',
          800: '#1f253a',
          900: '#151828',
          950: '#0B0C16',
        },
        // Surface/background scale remapped to Hackerman backgrounds.
        base: {
          900: '#06060c', // darker_background
          800: '#0B0C16', // background
          700: '#151828', // lighter_background
          600: '#2d3450', // muted (borders / elevated surfaces)
          500: '#1f253a', // selection
        },
        // Accent = Hackerman accent green.
        brand: {
          DEFAULT: '#82FB9C',
          dark: '#4fe88f',
          light: '#9cf7c2',
        },
      },
    },
  },
  plugins: [],
};
