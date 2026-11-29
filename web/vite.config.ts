import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base "./" so the built site works from any path (S3, GitHub Pages, a sub-folder).
export default defineConfig({
  plugins: [react()],
  base: "./",
});
