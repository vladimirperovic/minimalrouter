import { useLayoutEffect, useRef } from "react";

type Props = {
  open: boolean;
  setOpen: (value: boolean) => void;
};

export default function MobileNavigationBehavior({ open, setOpen }: Props) {
  const toggle = useRef<HTMLButtonElement>(null);
  const scrollBeforeOpen = useRef(0);

  useLayoutEffect(() => {
    if (!open) return;
    const mobile = window.matchMedia("(max-width: 900px)");
    const sidebar = document.getElementById("dashboard-sidebar");
    const main = document.querySelector<HTMLElement>(".dashboard-main");
    if (!main || !sidebar) return;

    const y = scrollBeforeOpen.current;
    const body = document.body;
    main.style.setProperty("--mobile-nav-scroll", `${y}px`);
    Object.assign(body.style, { position: "fixed", top: `-${y}px`, right: "0", left: "0", width: "100%" });
    body.classList.add("mobile-navigation-open");
    sidebar.querySelector<HTMLButtonElement>(".dashboard-search-trigger")?.focus({ preventScroll: true });

    function dismiss() {
      setOpen(false);
      toggle.current?.focus({ preventScroll: true });
    }
    function key(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector("dialog[open]")) dismiss();
    }
    function outside(event: MouseEvent) {
      // The pushed page is inert. Taps on it land on the empty part of the drawer.
      if (event.target === sidebar || event.target === sidebar?.parentElement) dismiss();
    }
    function resize() {
      if (!mobile.matches) setOpen(false);
    }
    document.addEventListener("click", outside);
    window.addEventListener("keydown", key);
    mobile.addEventListener("change", resize);
    return () => {
      document.removeEventListener("click", outside);
      window.removeEventListener("keydown", key);
      mobile.removeEventListener("change", resize);
      body.classList.remove("mobile-navigation-open");
      Object.assign(body.style, { position: "", top: "", right: "", left: "", width: "" });
      main.style.removeProperty("--mobile-nav-scroll");
      // Restore after the unlocked document has regained its full height.
      void body.offsetHeight;
      window.scrollTo({ top: y, left: 0, behavior: "instant" });
    };
  }, [open, setOpen]);

  return <button
    ref={toggle}
    aria-expanded={open}
    aria-controls="dashboard-sidebar"
    aria-label={open ? "Close navigation" : "Open navigation"}
    className={`dashboard-menu mobile-navigation-toggle${open ? " is-open" : ""}`}
    onClick={event => {
      // WebKit may shift the page as soon as the open styles take effect.
      if (!open) scrollBeforeOpen.current = window.scrollY;
      event.currentTarget.focus({ preventScroll: true });
      setOpen(!open);
    }}
    type="button"
  />;
}
