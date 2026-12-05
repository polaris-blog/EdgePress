import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { Toasty } from "@cloudflare/kumo";
import App from "./App";
import { AuthProvider } from "./lib/auth";
import "./app.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Toasty>
      <BrowserRouter basename="/admin">
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </Toasty>
  </StrictMode>,
);
