import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const version = randomUUID();

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "app-version",
      apply: "build",
      transformIndexHtml() {
        return [{ tag: "meta", attrs: { name: "my-utils-build", content: version }, injectTo: "head" }];
      },
      generateBundle() {
        this.emitFile({ type: "asset", fileName: "app-version.json", source: JSON.stringify({ version }) });
      },
      writeBundle({ dir }, bundle) {
        if (!dir) throw new Error("Missing app shell output directory");
        // Vite rewrites preload dependencies late in generateBundle. Hash the bytes actually served.
        const assets = Object.keys(bundle).filter(name => /^assets\/[\w.-]+-[\w-]{8}\.(?:js|css)$/.test(name));
        const files = Object.fromEntries(["index.html", ...assets].map(name => [
          name === "index.html" ? "/" : "/" + name,
          "sha256-" + createHash("sha256").update(readFileSync(resolve(dir, name))).digest("base64"),
        ]));
        const worker = readFileSync(new URL("./public/push-worker.js", import.meta.url), "utf8");
        writeFileSync(resolve(dir, "push-worker.js"),
          `${worker}\ninstallAppShell(${JSON.stringify(version)}, ${JSON.stringify(files)});\n`);
      },
    },
  ],
  test: {
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
    clearMocks: true,
  },
  build: {
    chunkSizeWarningLimit: 520,
    rollupOptions: {
      output: {
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          if (id.includes("/node_modules/antd/")) {
            if (id.includes("/node_modules/antd/es/index.js")) {
              return undefined;
            }
            if (id.includes("/node_modules/antd/es/table/")) {
              return "vendor-antd-table";
            }
            return "vendor-antd";
          }
          return undefined;
        },
      },
    },
  },
  server: {
    proxy: {
      "/api": {
        target: "http://localhost:8080",
        changeOrigin: true,
      },
      "/grafana": {
        target: "http://localhost:3500",
        changeOrigin: true,
      },
      "/temporal": {
        target: "http://localhost:8233",
        changeOrigin: true,
      },
    },
  },
});
