export const DASHBOARD_DESIGNS = [
  { id: "horizon", name: "Horizon", note: "Mountains in colour" },
  { id: "silver", name: "Silver", note: "White, metal and light" },
] as const;
export type DashboardDesign = (typeof DASHBOARD_DESIGNS)[number]["id"];
export const DEFAULT_DESIGN: DashboardDesign = "horizon";
export const DESIGN_STORAGE_KEY = "minimalrouter:design";
export const THEME_STORAGE_KEY = "minimalrouter:theme";

/** A palette that no longer exists, such as Noema or Studio, falls back to the default. */
export function initialDesign(): DashboardDesign {
  try {
    const stored = localStorage.getItem(DESIGN_STORAGE_KEY);
    return DASHBOARD_DESIGNS.find(design => design.id === stored)?.id ?? DEFAULT_DESIGN;
  } catch { return DEFAULT_DESIGN; }
}

export function initialDark(): boolean {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "dark" || stored === "light") return stored === "dark";
  } catch { /* Appearance must work without storage. */ }
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}

// Apply before React paints, including the authentication screen.
export function initializeAppearance() {
  document.documentElement.dataset.design = initialDesign();
  document.documentElement.dataset.theme = initialDark() ? "dark" : "light";
}
