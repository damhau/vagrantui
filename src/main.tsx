import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { isTauri } from "./lib/api";
import "./index.css";

// Mica needs Windows 11 (platform version 13+) and the Tauri window.
const html = document.documentElement;
html.dataset.theme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
if (!isTauri) {
  html.classList.add("no-mica");
} else {
  const uaData = (navigator as unknown as { userAgentData?: { getHighEntropyValues(h: string[]): Promise<{ platformVersion?: string }> } }).userAgentData;
  void uaData?.getHighEntropyValues(["platformVersion"]).then((v) => {
    if (parseInt(v.platformVersion ?? "13", 10) < 13) html.classList.add("no-mica");
  });
}

if (import.meta.env.DEV) {
  // Dev-only handle for driving the UI from DevTools.
  void import("./store").then(({ useApp }) => ((window as unknown as { __app: unknown }).__app = useApp));
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
