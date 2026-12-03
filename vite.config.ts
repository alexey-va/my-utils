import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type {} from "vite/types/metadata";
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
        const assets = new Set(Object.keys(bundle).filter(name => /^assets\/[\w.-]+-[\w-]{8}\.(?:js|css)$/.test(name)));
        const core = new Set(["index.html"]);
        function addCore(name: string) {
          if (!assets.has(name) || core.has(name)) return;
          core.add(name);
          const output = bundle[name];
          if (output.type === "chunk") {
            output.imports.forEach(addCore);
            output.viteMetadata?.importedCss.forEach(addCore);
          }
        }
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== "chunk" || !chunk.isEntry || !chunk.facadeModuleId?.endsWith("/index.html")) continue;
          addCore(chunk.fileName);
          // index.html defers the initial app import. Only its direct imports belong to startup.
          chunk.dynamicImports.forEach(addCore);
        }
        if (core.size === 1) throw new Error("Missing app shell entry");

        const url = (name: string) => name === "index.html" ? "/" : "/" + name;
        const files = Object.fromEntries(["index.html", ...assets].map(name => [
          url(name),
          "sha256-" + createHash("sha256").update(readFileSync(resolve(dir, name))).digest("base64"),
        ]));
        const worker = readFileSync(new URL("./public/push-worker.js", import.meta.url), "utf8");
        writeFileSync(resolve(dir, "push-worker.js"),
          `${worker}\ninstallAppShell(${JSON.stringify(version)}, ${JSON.stringify(files)}, ${JSON.stringify([...core].map(url))});\n`);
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
