(function () {
  "use strict";

  const MIN_HEIGHT = 180;
  const BOTTOM_GAP = 12;

  let preview = null;
  let pane = null;
  let frame = 0;
  let mutationObserver = null;
  let resizeObserver = null;
  let started = false;
  let lastHeight = -1;

  function setImportant(element, property, value) {
    if (!element) {
      return;
    }

    const currentValue =
      element.style.getPropertyValue(property);
    const currentPriority =
      element.style.getPropertyPriority(property);

    if (
      currentValue === value &&
      currentPriority === "important"
    ) {
      return;
    }

    element.style.setProperty(
      property,
      value,
      "important"
    );
  }

  /*
   * formatter-fixes.js writes these properties as inline !important
   * styles. Remove only the properties it manages so the stylesheet
   * can establish a normal, constrained Preview layout.
   */
  function clearFormatterPreviewStyles() {
    if (!preview) {
      return;
    }

    [
      "width",
      "max-width",
      "margin-left",
      "margin-right",
      "white-space",
      "column-count",
      "column-width"
    ].forEach(function (property) {
      preview.style.removeProperty(property);
    });

    const elements = preview.querySelectorAll("*");

    Array.prototype.forEach.call(
      elements,
      function (element) {
        if (
          element.closest &&
          element.closest("pre")
        ) {
          return;
        }

        const tag = element.tagName;

        if (
          /^(P|LI|H[1-6]|BLOCKQUOTE|FIGCAPTION|DD|DT|UL|OL|FIGURE|DIV|SECTION|ARTICLE|MAIN)$/.test(
            tag
          )
        ) {
          element.style.removeProperty("max-width");
          element.style.removeProperty("white-space");
        }

        if (
          /^(DIV|SECTION|ARTICLE|MAIN)$/.test(tag)
        ) {
          element.style.removeProperty("width");
        }
      }
    );
  }

  function viewportHeight() {
    const visualViewport = window.visualViewport;

    return visualViewport &&
      Number.isFinite(visualViewport.height)
      ? visualViewport.height
      : window.innerHeight;
  }

  function measureHeight() {
    const rectangle =
      preview.getBoundingClientRect();

    const visualViewport = window.visualViewport;

    const offsetTop =
      visualViewport &&
      Number.isFinite(visualViewport.offsetTop)
        ? visualViewport.offsetTop
        : 0;

    const top = Math.max(
      0,
      rectangle.top - offsetTop
    );

    return Math.max(
      MIN_HEIGHT,
      Math.floor(
        viewportHeight() -
          top -
          BOTTOM_GAP
      )
    );
  }

  function applyLayout() {
    frame = 0;

    if (!preview || !preview.isConnected) {
      return;
    }

    clearFormatterPreviewStyles();

    if (pane) {
      setImportant(pane, "min-width", "0");
      setImportant(pane, "min-height", "0");
    }

    const height = measureHeight();

    if (height !== lastHeight) {
      setImportant(
        preview,
        "height",
        height + "px"
      );
      setImportant(
        preview,
        "max-height",
        height + "px"
      );
      setImportant(
        preview,
        "min-height",
        "0"
      );

      lastHeight = height;
    }
  }

  function schedule() {
    if (frame) {
      return;
    }

    frame = window.requestAnimationFrame(
      applyLayout
    );
  }

  function status() {
    if (!preview) {
      return null;
    }

    const style =
      window.getComputedStyle(preview);

    return {
      clientHeight: preview.clientHeight,
      scrollHeight: preview.scrollHeight,
      clientWidth: preview.clientWidth,
      scrollWidth: preview.scrollWidth,
      overflowY: style.overflowY,
      canScrollVertically:
        preview.scrollHeight >
        preview.clientHeight,
      canScrollHorizontally:
        preview.scrollWidth >
        preview.clientWidth
    };
  }

  function inspect() {
    if (!preview) {
      return [];
    }

    const bounds =
      preview.getBoundingClientRect();

    const limit = Math.round(bounds.width);

    return Array.prototype.slice
      .call(preview.querySelectorAll("*"))
      .map(function (element) {
        const rectangle =
          element.getBoundingClientRect();

        if (
          rectangle.width <= 0 ||
          rectangle.height <= 0
        ) {
          return null;
        }

        if (
          rectangle.left >= bounds.left - 1 &&
          rectangle.right <= bounds.right + 1
        ) {
          return null;
        }

        const className =
          typeof element.className === "string"
            ? element.className.trim()
            : "";

        return {
          element:
            element.tagName.toLowerCase() +
            (className
              ? "." +
                className
                  .split(/\s+/)
                  .join(".")
              : ""),
          left: Math.round(
            rectangle.left - bounds.left
          ),
          right: Math.round(
            rectangle.right - bounds.left
          ),
          width: Math.round(rectangle.width),
          limit: limit
        };
      })
      .filter(Boolean)
      .slice(0, 25);
  }

  function refresh() {
    if (!preview) {
      start();
    }

    if (!preview) {
      return null;
    }

    lastHeight = -1;

    if (frame) {
      window.cancelAnimationFrame(frame);
      frame = 0;
    }

    applyLayout();

    return status();
  }

  function start() {
    if (started) {
      schedule();
      return;
    }

    preview =
      document.getElementById("preview");

    pane =
      document.querySelector(".preview-pane");

    if (!preview) {
      return;
    }

    started = true;

    applyLayout();

    if (
      typeof window.MutationObserver ===
      "function"
    ) {
      mutationObserver =
        new window.MutationObserver(schedule);

      mutationObserver.observe(preview, {
        childList: true,
        subtree: true
      });
    }

    window.addEventListener(
      "resize",
      schedule,
      { passive: true }
    );

    if (window.visualViewport) {
      window.visualViewport.addEventListener(
        "resize",
        schedule,
        { passive: true }
      );
    }

    if (
      typeof window.ResizeObserver ===
      "function"
    ) {
      resizeObserver =
        new window.ResizeObserver(schedule);

      resizeObserver.observe(
        document.documentElement
      );

      if (pane) {
        resizeObserver.observe(pane);
      }
    }

    if (
      document.fonts &&
      document.fonts.ready &&
      typeof document.fonts.ready.then ===
        "function"
    ) {
      document.fonts.ready
        .then(schedule)
        .catch(function () {
          // Font loading must not block the editor.
        });
    }

    /*
     * formatter-fixes.js schedules another Preview render about
     * 60 ms after startup. These passes ensure its inline layout
     * overrides are cleaned after that render as well.
     */
    window.setTimeout(schedule, 120);
    window.setTimeout(schedule, 600);
  }

  window.EditorPreviewLayout = {
    version: 3,
    refresh: refresh,
    schedule: schedule,
    status: status,
    inspect: inspect
  };

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      start,
      { once: true }
    );
  } else {
    start();
  }

  window.addEventListener(
    "load",
    schedule,
    { once: true }
  );
})();