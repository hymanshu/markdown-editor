(() => {
  "use strict";

  const STORAGE_KEY = "offline-markdown-theme-v1";
  const root = document.documentElement;
  const button = document.getElementById("themeToggleBtn");

  const systemTheme = window.matchMedia?.(
    "(prefers-color-scheme: dark)"
  );

  function applyTheme(theme, persist = true) {
    const normalized = theme === "dark" ? "dark" : "light";

    root.dataset.theme = normalized;
    root.style.colorScheme = normalized;

    if (button) {
      const dark = normalized === "dark";

      button.textContent = dark
        ? "Day mode"
        : "Night mode";

      button.setAttribute("aria-pressed", String(dark));

      button.setAttribute(
        "aria-label",
        dark
          ? "Switch to day mode"
          : "Switch to night mode"
      );

      button.title = dark
        ? "Switch to day mode"
        : "Switch to night mode";
    }

    if (persist) {
      try {
        localStorage.setItem(STORAGE_KEY, normalized);
      } catch {
        // The selected theme still works without persistence.
      }
    }

    requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
    });
  }

  button?.addEventListener("click", () => {
    applyTheme(
      root.dataset.theme === "dark"
        ? "light"
        : "dark"
    );
  });

  systemTheme?.addEventListener?.("change", event => {
    let saved = "";

    try {
      saved = localStorage.getItem(STORAGE_KEY) || "";
    } catch {
      // Ignore unavailable storage.
    }

    if (saved !== "light" && saved !== "dark") {
      applyTheme(
        event.matches ? "dark" : "light",
        false
      );
    }
  });

  applyTheme(
    root.dataset.theme === "dark"
      ? "dark"
      : "light",
    false
  );
})();