import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        surface: {
          950: '#070b12',
          900: '#0d131f',
          800: '#161f30',
        },
      },
    },
  },
  plugins: [],
};

export default config;
