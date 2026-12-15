(function () {
  "use strict";
  // Set the palette before paint, then bind the controls once the guide exists.
  const root = document.documentElement;
  try {
    const saved = localStorage.getItem("minimalrouter:theme") || localStorage.getItem("mr-theme") || localStorage.getItem("noema-theme");
    if (saved === "dark" || saved === "light") root.dataset.theme = saved;
  } catch { /* Storage is optional. */ }

  document.addEventListener("DOMContentLoaded", () => {
    const theme = document.getElementById("helpTheme");
    const isDark = () => root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    theme.setAttribute("aria-pressed", String(isDark()));
    theme.addEventListener("click", () => {
      root.dataset.theme = isDark() ? "light" : "dark";
      theme.setAttribute("aria-pressed", String(isDark()));
      try { localStorage.setItem("minimalrouter:theme", root.dataset.theme); } catch { /* Use this tab only. */ }
    });
    window.addEventListener("storage", event => {
      if (event.key !== "minimalrouter:theme" || !["dark", "light"].includes(event.newValue)) return;
      root.dataset.theme = event.newValue;
      theme.setAttribute("aria-pressed", String(isDark()));
    });

    const contents = document.querySelector(".help-contents");
    contents.addEventListener("click", () => {
      contents.setAttribute("aria-expanded", String(contents.getAttribute("aria-expanded") !== "true"));
    });
    const search = document.getElementById("helpSearch");
    const count = document.getElementById("helpCount");
    const chapters = Array.from(document.querySelectorAll(".chapter"), element => ({
      element, text: element.textContent.toLowerCase(),
    }));
    const links = Array.from(document.querySelectorAll(".nav a"), link => ({
      link, target: document.getElementById(link.hash.slice(1)),
    }));
    for (const { link, target } of links) link.addEventListener("click", () => {
      if (contents.getAttribute("aria-expanded") !== "true") return;
      contents.setAttribute("aria-expanded", "false");
      if (target) {
        target.tabIndex = -1;
        target.focus({ preventScroll: true });
      }
    });
    function filter() {
      const query = search.value.trim().toLowerCase();
      let shown = 0;
      for (const { element, text } of chapters) {
        element.hidden = !text.includes(query);
        if (!element.hidden) shown++;
      }
      for (const { link, target } of links) link.hidden = Boolean(target?.hidden);
      count.textContent = query ? shown + " / " + chapters.length + " sections match" : "";
    }
    search.addEventListener("input", filter);
    filter();
  });
})();
