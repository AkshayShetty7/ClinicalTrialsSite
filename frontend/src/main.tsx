import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/index.css";
import App from "./App";
import ConfirmProvider from "./components/ui/ConfirmProvider";
import { DOCUMENT_TITLE } from "./constants/brand";

document.title = DOCUMENT_TITLE;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ConfirmProvider>
      <App />
    </ConfirmProvider>
  </StrictMode>,
);