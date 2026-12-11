import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import { App } from "./App";
import { startAmbient } from "./ambient";
import "./index.css";

// Service worker exists only in production builds (devOptions disabled). autoUpdate: a new SW activates and
// the page reloads on its own.
if (import.meta.env.PROD) registerSW({ immediate: true });

startAmbient();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Japanese font faces (large CSS): after first render, off the critical path.
void import("./fonts-ja.css");
