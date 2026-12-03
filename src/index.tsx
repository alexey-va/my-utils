import React from "react";
import { createRoot } from "react-dom/client";
import "antd/dist/reset.css";
import "./index.css";
import "./design/workspace.css";

import App from "./App";
import { registerAppWorker } from "./shared/appWorker";

// A phone can resume a document that still points to a chunk removed by a deploy.
window.addEventListener("vite:preloadError", (event) => {
  if (!navigator.onLine) {
    return;
  }
  try {
    const key = "my-utils-reloaded-build";
    if (sessionStorage.getItem(key) === import.meta.url) {
      return;
    }
    sessionStorage.setItem(key, import.meta.url);
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});

const container = document.getElementById("root") as HTMLElement;
const root = createRoot(container);

root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void registerAppWorker().then(({ active }) => active?.postMessage("prepare-app-shell")).catch(() => {
    // Storage and service workers are optional. The online application is already running.
  });
}
