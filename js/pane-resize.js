(function (global) {
  "use strict";

  var VERSION = 1;
  var STORAGE_KEY = "offline-markdown-editor-pane-ratio-v1";
  var SPLITTER_WIDTH = 8;
  var MIN_PANE_WIDTH = 240;

  var workspace = null;
  var editorPane = null;
  var previewPane = null;
  var splitter = null;

  var initialized = false;
  var initAttempts = 0;
  var dragging = false;
  var notifyFrame = 0;
  var mutationTimer = 0;
  var lastResponsiveState = "";

  var state = {
    ratio: readRatio()
  };

  function readRatio() {
    try {
      var value = Number(
        global.localStorage.getItem(STORAGE_KEY)
      );

      if (isFinite(value) && value >= 0.2 && value <= 0.8) {
        return value;
      }
    } catch (error) {
      /* Use the default below. */
    }

    return 0.5;
  }

  function writeRatio(value) {
    try {
      global.localStorage.setItem(
        STORAGE_KEY,
        String(value)
      );
    } catch (error) {
      /* Storage can be unavailable in restricted file:// contexts. */
    }
  }

  function setImportant(element, property, value) {
    if (element) {
      element.style.setProperty(
        property,
        String(value),
        "important"
      );
    }
  }

  function loadStylesheet() {
    var script = document.currentScript;
    var href = "css/pane-resize.css";
    var link = document.querySelector(
      "link[data-pane-resize-css]"
    );

    if (script && script.src) {
      try {
        href = new URL(
          "../css/pane-resize.css",
          script.src
        ).href;
      } catch (error) {
        href = "css/pane-resize.css";
      }
    }

    if (!link) {
      link = document.createElement("link");
      link.rel = "stylesheet";
      link.setAttribute("data-pane-resize-css", "1");
      link.href = href;
      document.head.appendChild(link);
    } else if (!link.getAttribute("href")) {
      link.href = href;
    }
  }

  function findPanes() {
    editorPane = document.querySelector(".editor-pane");
    previewPane = document.querySelector(".preview-pane");

    if (!editorPane || !previewPane) {
      return false;
    }

    if (editorPane.parentElement === previewPane.parentElement) {
      workspace = editorPane.parentElement;
      return true;
    }

    var ancestor = editorPane.parentElement;

    while (ancestor && ancestor !== document.body) {
      if (ancestor.contains(previewPane)) {
        workspace = ancestor;
        return true;
      }

      ancestor = ancestor.parentElement;
    }

    return false;
  }

  function createSplitter() {
    var existing = document.getElementById("editorPaneResizer");

    if (existing) {
      splitter = existing;
      return;
    }

    splitter = document.createElement("div");
    splitter.id = "editorPaneResizer";
    splitter.className = "editor-pane-resizer";
    splitter.setAttribute("role", "separator");
    splitter.setAttribute("tabindex", "0");
    splitter.setAttribute("aria-orientation", "vertical");
    splitter.setAttribute(
      "aria-label",
      "Resize editor and preview panes"
    );
    splitter.title =
      "Drag to resize. Double-click to reset. Use Left and Right arrow keys.";

    if (!editorPane.id) {
      editorPane.id = "editorPane";
    }

    if (!previewPane.id) {
      previewPane.id = "previewPane";
    }

    splitter.setAttribute(
      "aria-controls",
      editorPane.id + " " + previewPane.id
    );

    workspace.insertBefore(splitter, previewPane);
  }

  function isMobileLayout() {
    return Boolean(
      global.matchMedia &&
        global.matchMedia("(max-width: 900px)").matches
    );
  }

  function isPreviewVisible() {
    if (!previewPane) {
      return false;
    }

    var style = global.getComputedStyle(previewPane);

    return !(
      previewPane.hidden ||
      style.display === "none" ||
      style.visibility === "hidden"
    );
  }

  function clampRatio(value) {
    value = Math.max(0.2, Math.min(0.8, value));

    if (workspace) {
      var width = workspace.getBoundingClientRect().width;

      if (width > 0) {
        var minimum = Math.min(
          0.45,
          MIN_PANE_WIDTH / width
        );

        value = Math.max(
          minimum,
          Math.min(1 - minimum, value)
        );
      }
    }

    return value;
  }

  function applyLayout() {
    if (!workspace || !editorPane || !previewPane) {
      return;
    }

    var mobile = isMobileLayout();
    var previewVisible = isPreviewVisible();

    if (mobile) {
      splitter.style.display = "none";
      workspace.style.removeProperty(
        "grid-template-columns"
      );
      lastResponsiveState = "mobile";
      return;
    }

    if (!previewVisible) {
      splitter.style.display = "none";
      setImportant(
        workspace,
        "grid-template-columns",
        "minmax(0, 1fr)"
      );
      lastResponsiveState = "preview-hidden";
      return;
    }

    var percentage = state.ratio * 100;

    splitter.style.display = "block";

    setImportant(workspace, "display", "grid");
    setImportant(
      workspace,
      "grid-template-columns",
      "calc(" +
        percentage +
        "% - " +
        SPLITTER_WIDTH / 2 +
        "px) " +
        SPLITTER_WIDTH +
        "px minmax(0, 1fr)"
    );

    setImportant(editorPane, "min-width", "0px");
    setImportant(editorPane, "min-height", "0px");
    setImportant(previewPane, "min-width", "0px");
    setImportant(previewPane, "min-height", "0px");

    splitter.setAttribute(
      "aria-valuemin",
      "20"
    );
    splitter.setAttribute(
      "aria-valuemax",
      "80"
    );
    splitter.setAttribute(
      "aria-valuenow",
      String(Math.round(state.ratio * 100))
    );

    lastResponsiveState = "desktop";
  }

  function notifyLayoutChanged() {
    if (notifyFrame) {
      return;
    }

    notifyFrame = global.requestAnimationFrame(function () {
      notifyFrame = 0;

      try {
        global.dispatchEvent(new Event("resize"));
      } catch (error) {
        /* Continue with direct refresh calls. */
      }

      if (
        global.EditorViewTools &&
        typeof global.EditorViewTools.refresh === "function"
      ) {
        global.EditorViewTools.refresh();
      }

      if (
        global.EditorHighlights &&
        typeof global.EditorHighlights.refreshLayout ===
          "function"
      ) {
        global.EditorHighlights.refreshLayout();
      } else if (
        global.EditorHighlights &&
        typeof global.EditorHighlights.refresh === "function"
      ) {
        global.EditorHighlights.refresh();
      }

      if (
        global.EditorPreviewLayout &&
        typeof global.EditorPreviewLayout.schedule ===
          "function"
      ) {
        global.EditorPreviewLayout.schedule();
      } else if (
        global.EditorPreviewLayout &&
        typeof global.EditorPreviewLayout.refresh ===
          "function"
      ) {
        global.EditorPreviewLayout.refresh();
      }
    });
  }

  function setRatio(value, save) {
    state.ratio = clampRatio(value);
    applyLayout();
    notifyLayoutChanged();

    if (save) {
      writeRatio(state.ratio);
    }

    return state.ratio;
  }

  function reset() {
    return setRatio(0.5, true);
  }

  function updateFromPointer(clientX) {
    if (!workspace) {
      return;
    }

    var rect = workspace.getBoundingClientRect();

    if (rect.width <= 0) {
      return;
    }

    var ratio = (clientX - rect.left) / rect.width;
    setRatio(ratio, false);
  }

  function stopDragging(event) {
    if (!dragging) {
      return;
    }

    dragging = false;
    document.body.classList.remove("mre-pane-resizing");

    if (
      event &&
      splitter &&
      typeof event.pointerId === "number" &&
      splitter.hasPointerCapture &&
      splitter.hasPointerCapture(event.pointerId)
    ) {
      try {
        splitter.releasePointerCapture(event.pointerId);
      } catch (error) {
        /* Pointer capture may already have been released. */
      }
    }

    writeRatio(state.ratio);
    notifyLayoutChanged();
  }

  function bindSplitter() {
    splitter.addEventListener("pointerdown", function (event) {
      if (
        isMobileLayout() ||
        !isPreviewVisible() ||
        event.button !== 0
      ) {
        return;
      }

      dragging = true;
      document.body.classList.add("mre-pane-resizing");

      try {
        splitter.setPointerCapture(event.pointerId);
      } catch (error) {
        /* Window pointerup still ends the drag. */
      }

      updateFromPointer(event.clientX);
      event.preventDefault();
    });

    splitter.addEventListener("pointermove", function (event) {
      if (!dragging) {
        return;
      }

      updateFromPointer(event.clientX);
      event.preventDefault();
    });

    splitter.addEventListener("pointerup", stopDragging);
    splitter.addEventListener("pointercancel", stopDragging);

    global.addEventListener("pointerup", stopDragging, true);
    global.addEventListener("pointercancel", stopDragging, true);

    splitter.addEventListener("dblclick", function (event) {
      reset();
      event.preventDefault();
    });

    splitter.addEventListener("keydown", function (event) {
      var handled = true;
      var step = event.shiftKey ? 0.1 : 0.02;

      if (event.key === "ArrowLeft") {
        setRatio(state.ratio - step, true);
      } else if (event.key === "ArrowRight") {
        setRatio(state.ratio + step, true);
      } else if (event.key === "PageDown") {
        setRatio(state.ratio - 0.1, true);
      } else if (event.key === "PageUp") {
        setRatio(state.ratio + 0.1, true);
      } else if (event.key === "Home") {
        setRatio(0.2, true);
      } else if (event.key === "End") {
        setRatio(0.8, true);
      } else if (
        event.key === "Enter" ||
        event.key === " "
      ) {
        reset();
      } else {
        handled = false;
      }

      if (handled) {
        event.preventDefault();
      }
    });
  }

  function scheduleMutationCheck() {
    if (mutationTimer) {
      global.clearTimeout(mutationTimer);
    }

    mutationTimer = global.setTimeout(function () {
      mutationTimer = 0;
      applyLayout();
      notifyLayoutChanged();
    }, 50);
  }

  function status() {
    return {
      version: VERSION,
      initialized: initialized,
      ratio: state.ratio,
      percentage: Math.round(state.ratio * 100),
      dragging: dragging,
      responsiveState: lastResponsiveState,
      workspaceFound: Boolean(workspace),
      splitterVisible: Boolean(
        splitter && splitter.style.display !== "none"
      ),
      storageKey: STORAGE_KEY
    };
  }

  function init() {
    if (initialized) {
      applyLayout();
      notifyLayoutChanged();
      return;
    }

    if (!findPanes()) {
      initAttempts += 1;

      if (initAttempts <= 200) {
        global.setTimeout(init, 50);
      }

      return;
    }

    createSplitter();
    bindSplitter();

    global.addEventListener("resize", function () {
      applyLayout();
    }, { passive: true });

    if (global.MutationObserver) {
      var observer = new global.MutationObserver(
        scheduleMutationCheck
      );

      observer.observe(previewPane, {
        attributes: true,
        attributeFilter: ["class", "style", "hidden"]
      });

      observer.observe(editorPane, {
        attributes: true,
        attributeFilter: ["class", "style", "hidden"]
      });
    }

    global.setInterval(function () {
      var responsiveState = isMobileLayout()
        ? "mobile"
        : isPreviewVisible()
          ? "desktop"
          : "preview-hidden";

      if (responsiveState !== lastResponsiveState) {
        applyLayout();
        notifyLayoutChanged();
      }
    }, 1000);

    initialized = true;
    applyLayout();
    notifyLayoutChanged();

    global.setTimeout(function () {
      applyLayout();
      notifyLayoutChanged();
    }, 250);
  }

  global.EditorPaneResize = {
    version: VERSION,
    setRatio: function (value) {
      return setRatio(Number(value), true);
    },
    reset: reset,
    refresh: function () {
      applyLayout();
      notifyLayoutChanged();
      return status();
    },
    getRatio: function () {
      return state.ratio;
    },
    status: status
  };

  loadStylesheet();

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(window);