/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        primary: {
          50: '#EBFCF7',
          100: '#D0F7EC',
          200: '#A4EFDB',
          300: '#6BE2C3',
          400: '#33CCAA',
          500: '#19B596',
          600: '#0E957D',
          700: '#0E7766',
          800: '#105F53',
          900: '#0F4E45',
          DEFAULT: '#19B596',
        },
        ink: {
          50: '#F6F8F8',
          100: '#EBF0EF',
          200: '#D6E0DE',
          300: '#B3C4C0',
          400: '#8AA19C',
          500: '#68817C',
          600: '#516763',
          700: '#415351',
          800: '#30403E',
          900: '#0F1F1C',
          DEFAULT: '#0F1F1C',
        },
      },
      fontFamily: {
        sans: [
          '"Plus Jakarta Sans Variable"',
          'ui-sans-serif',
          'system-ui',
          '-apple-system',
          'Segoe UI',
          'Roboto',
          'Helvetica Neue',
          'Arial',
          'sans-serif',
        ],
      },
      boxShadow: {
        card: '0 1px 2px rgba(15, 31, 28, 0.04), 0 10px 30px -18px rgba(15, 31, 28, 0.22)',
        lift: '0 2px 6px rgba(15, 31, 28, 0.06), 0 18px 44px -20px rgba(15, 31, 28, 0.28)',
        dock: '0 10px 40px -12px rgba(15, 31, 28, 0.30), 0 2px 8px rgba(15, 31, 28, 0.06)',
        soft: '0 1px 3px rgba(15, 31, 28, 0.06)',
      },
      keyframes: {
        'fade-in': {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        'fade-up': {
          from: { opacity: '0', transform: 'translateY(10px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'sheet-up': {
          from: { opacity: '0', transform: 'translateY(28px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'toast-in': {
          from: { opacity: '0', transform: 'translateY(-12px) scale(0.97)' },
          to: { opacity: '1', transform: 'translateY(0) scale(1)' },
        },
        shimmer: {
          '0%': { backgroundPosition: '-400px 0' },
          '100%': { backgroundPosition: '400px 0' },
        },
        'pop-in': {
          from: { opacity: '0', transform: 'scale(0.96)' },
          to: { opacity: '1', transform: 'scale(1)' },
        },
      },
      animation: {
        'fade-in': 'fade-in 180ms ease-out both',
        'fade-up': 'fade-up 260ms cubic-bezier(0.2, 0.8, 0.2, 1) both',
        'sheet-up': 'sheet-up 240ms cubic-bezier(0.2, 0.8, 0.2, 1) both',
        'toast-in': 'toast-in 200ms cubic-bezier(0.2, 0.8, 0.2, 1) both',
        'pop-in': 'pop-in 160ms ease-out both',
      },
    },
  },
  plugins: [],
};
