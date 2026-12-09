import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./index.css";

// Capture the browser's install prompt as early as possible (it fires before React mounts the button).
window.__bip = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  window.__bip = e;
  window.dispatchEvent(new Event("bip-ready"));
});

createRoot(document.getElementById("root")).render(<App />);

if ("serviceWorker" in navigator && location.protocol === "https:") {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
