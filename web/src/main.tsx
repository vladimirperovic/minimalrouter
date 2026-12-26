import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import DashboardApp from "./DashboardApp";
import "./horizon/styles/palettes.css";
import "./horizon/styles/base.css";
import "./horizon/styles/controls.css";
import "./horizon/styles/content.css";
import "./horizon/styles/scene.css";
import "./horizon/styles/shell.css";
import "./horizon/styles/overlays.css";
import { initializeAppearance } from "./theme/preferences";

initializeAppearance();

function CanonicalRevisionBoundary() {
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    const reset = () => setGeneration((value) => value + 1);
    window.addEventListener("minimalrouter:canonical-revision", reset);
    return () => window.removeEventListener("minimalrouter:canonical-revision", reset);
  }, []);
  return <DashboardApp key={generation} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <CanonicalRevisionBoundary />
  </StrictMode>,
);
