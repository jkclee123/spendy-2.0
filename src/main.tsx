import React from "react";
import ReactDOM from "react-dom/client";
import App from "@/App";
import "@/i18n";
import "@/index.css";

// Fetch the optional font stylesheet without blocking app startup.
const interFont = document.querySelector<HTMLLinkElement>("#inter-font");
if (interFont) interFont.media = "all";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
