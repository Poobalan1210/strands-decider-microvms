/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        // One theme for the whole site: deep navy surfaces, indigo brand, amber highlight.
        ink: { 950: "#070b16", 900: "#0b1222", 800: "#111a30", 700: "#1a2542", 600: "#26345a" },
        brand: { 50: "#eef2ff", 100: "#e0e7ff", 300: "#a5b4fc", 400: "#818cf8", 500: "#6366f1", 600: "#4f46e5", 700: "#4338ca" },
        amber: { 300: "#fcd34d", 400: "#fbbf24", 500: "#f59e0b" },
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      boxShadow: { card: "0 1px 2px rgba(7,11,22,.06), 0 8px 24px rgba(7,11,22,.06)" },
    },
  },
  plugins: [],
};
