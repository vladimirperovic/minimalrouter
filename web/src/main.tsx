import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import DashboardApp from "./DashboardApp";
import "./index.css";
import "./UXCleanup.css";
import "./DashboardDesign.css";
import "./Demo015Preview.css";
import "./V015FinalTweaks.css";
import "./MobileResponsive.css";
import "./FinalPolish.css";
import "./MobileNavigation.css";
// The look loads last: its rules must win ties against every base sheet above.
// tokens define the measurements, look the palette, controls the components
// that the layered sheets left inconsistent.
import "./theme/tokens.css";
import "./theme/look.css";
import "./theme/typography.css";
import "./theme/surfaces.css";
import "./theme/controls.css";
import "./theme/overview.css";

import "./theme/studio.css";
import "./theme/appearance.css";
import "./theme/insights.css";
import "./theme/refinements.css";
import "./theme/active-devices.css";
import "./theme/spacing.css";
import "./theme/recovery.css";
import "./theme/dns-filter.css";
import "./theme/card-hover.css";
import "./theme/responsive-pages.css";
import "./theme/page-polish.css";
import { initializeAppearance } from "./theme/preferences";

initializeAppearance();
// Keep the legacy stylesheet scope without rewriting React's rendered DOM.
document.documentElement.classList.add("demo-015-preview");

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
