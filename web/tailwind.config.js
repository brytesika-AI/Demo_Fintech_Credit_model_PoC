export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        // JUMO-inspired brand palette (sampled from jumo.world; no logo used)
        navy: { DEFAULT: "#000039", 2: "#1A1A5E", 3: "#2E2E73" },
        jyellow: "#FFD600", jpurple: "#AD70D7", jlav: "#D3B5E8",
        canvas: "#FBF9F9", hair: "#DEDEE5", ink: "#000039", slate2: "#4B4F57", mute: "#6F6F8F",
        // status (RAG) colours, used only for good / watch / bad signals
        brand: { DEFAULT: "#047857", 50: "#ecfdf5", 100: "#d1fae5", 600: "#059669", 700: "#047857" },
        good: "#047857", teal2: "#0D9488", amber2: "#B45309", crimson: "#BE123C",
      },
      fontFamily: {
        sans: ['"General Sans"', '"Plus Jakarta Sans"', "Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ['"JetBrains Mono"', "ui-monospace", "SFMono-Regular", "monospace"],
      },
    },
  },
};
