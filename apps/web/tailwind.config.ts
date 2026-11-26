import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        page: "#11100f",
        panel: "#1b1918",
        ink: "#f0ece7",
        muted: "#a49b94",
        line: "#393431",
        accent: "#a52b30",
        accentLight: "#d17a7c",
        quiet: "#817a74",
        control: "#57504b",
        no: "#292625",
      },
      fontFamily: {
        sans: ["Arial", "Helvetica", "sans-serif"],
        mono: ["Courier New", "monospace"],
      },
    },
  },
  plugins: [],
};

export default config;
