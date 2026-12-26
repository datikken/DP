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
        // White-on-black theme: neutral text/border scale is pure monochrome.
        // Text shades are white, with neutral grays kept only for muted/
        // secondary text so the UI keeps its hierarchy.
        slate: {
          50:  '#ffffff',
          100: '#ffffff',
          200: '#ffffff',
          300: '#ffffff',
          400: '#cfcfcf',
          500: '#8a8a8a',
          600: '#5c5c5c',
          700: '#3d3d3d',
          800: '#262626',
          900: '#1a1a1a',
          950: '#0d0d0d',
        },
        // Surface/background scale: pure black with subtle grays for
        // borders and elevated/hover surfaces.
        base: {
          900: '#000000', // deepest background
          800: '#0a0a0a', // main surfaces
          700: '#141414', // hover / elevated surfaces
          600: '#242424', // borders / buttons / chips
          500: '#1a1a1a', // selection
        },
        // Accent colour kept as-is (saved).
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
