/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // NHL-leaning palette: deep navy primary, clean grays, hockey red accent.
        ice: {
          50: "#f7f9fc",
          100: "#eef2f7",
          200: "#dbe3ed",
          300: "#bccada",
          400: "#94a8c0",
          500: "#6e85a4",
          600: "#516a8b",
          700: "#3d536d",
          800: "#2c3b51",
          900: "#1b2535",
        },
        rink: {
          // Bold deep blue used for primary actions, headers, links
          DEFAULT: "#0a2540",
          dark: "#061a30",
        },
        puck: {
          DEFAULT: "#c8102e", // hockey-red accent - used sparingly
        },
      },
      fontFamily: {
        sans: [
          "Inter",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "sans-serif",
        ],
      },
    },
  },
  plugins: [],
};
