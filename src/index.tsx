import React from "react";
import { createRoot } from "react-dom/client";
import "antd/dist/reset.css";
import "./index.css";
import "./design/workspace.css";

import App from "./App";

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
