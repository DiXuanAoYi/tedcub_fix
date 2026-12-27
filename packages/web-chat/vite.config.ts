import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("react-dom") || id.includes("scheduler") || /[\\/]react[\\/]/.test(id)) {
            return "vendor-react";
          }
          if (/[\\/]highlight\.js[\\/]lib[\\/]languages[\\/]/.test(id)) {
            return undefined;
          }
          if (
            id.includes("rehype-raw") ||
            id.includes("rehype-sanitize") ||
            id.includes("hast-util-raw") ||
            id.includes("hast-util-sanitize") ||
            id.includes("hast-util-from-parse5") ||
            id.includes("hast-util-to-html") ||
            id.includes("parse5")
          ) {
            return "vendor-markdown-doc";
          }
          if (
            id.includes("highlight.js") ||
            id.includes("lowlight") ||
            id.includes("react-markdown") ||
            id.includes("rehype-") ||
            id.includes("remark-") ||
            id.includes("mdast-") ||
            id.includes("hast-") ||
            id.includes("micromark") ||
            id.includes("unified")
          ) {
            return "vendor-markdown";
          }
          if (id.includes("lucide-react")) {
            return "vendor-icons";
          }
          if (id.includes("@radix-ui")) {
            return "vendor-radix";
          }
          if (id.includes("@dicebear")) {
            return "vendor-dicebear";
          }
          if (id.includes("sonner")) {
            return "vendor-ui";
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5178,
    proxy: {
      "/api": {
        target: "http://localhost:3789",
        changeOrigin: true,
      },
    },
  },
});
