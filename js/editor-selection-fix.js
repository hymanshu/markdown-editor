(function () {
  "use strict";

  if (window.EditorSelectionLayerFix) {
    return;
  }

  var VERSION = 1;
  var HIGHLIGHT_NAME = "mre-editor-selection";

  var editor = null;
  var shell = null;
  var highlightCode = null;
  var observer = null;

  var frame = 0;
  var lastKey = "";

  var supported = false;
  var registry = null;
  var selectionHighlight = null;

  try {
    supported = Boolean(
      window.CSS &&
      window.CSS.highlights &&
      typeof window.Highlight === "function"
    );

    if (supported) {
      registry = window.CSS.highlights;
      selectionHighlight = new window.Highlight();
    }
  } catch (ignore) {
    supported = false;
  }

  function byId(id) {
    return document.getElementById(id);
  }

  function findHighlightCode() {
    return shell
      ? shell.querySelector(".editor-highlights > code")
      : null;
  }

  function clearVisualSelection() {
    if (selectionHighlight) {
      selectionHighlight.clear();
    }

    if (registry) {
      try {
        registry.delete(HIGHLIGHT_NAME);
      } catch (ignore) {
        /* The registry may already be empty. */
      }
    }

    if (shell) {
      shell.classList.remove("mre-custom-selection");
    }
  }

  function locateOffset(target) {
    if (!highlightCode) {
      return null;
    }

    var walker = document.createTreeWalker(
      highlightCode,
      NodeFilter.SHOW_TEXT,
      null
    );

    var remaining = Math.max(0, target);
    var last = null;
    var node;

    while ((node = walker.nextNode())) {
      var value = node.nodeValue;

      /*
       * editor-highlights.js uses a zero-width space to give an empty
       * condition-colored line height. It has no source-text offset.
       */
      if (value === "\u200b") {
        continue;
      }

      var length = value.length;

      if (remaining <= length) {
        return {
          node: node,
          offset: remaining
        };
      }

      remaining -= length;

      last = {
        node: node,
        offset: length
      };
    }

    return last;
  }

  function updateSelection() {
    frame = 0;

    if (!supported || !editor || !shell || !highlightCode) {
      return;
    }

    var start = editor.selectionStart;
    var end = editor.selectionEnd;
    var key =
      start + ":" + end + ":" + highlightCode.textContent.length;

    if (key === lastKey) {
      return;
    }

    lastKey = key;

    if (start === end) {
      clearVisualSelection();
      return;
    }

    var startPosition = locateOffset(start);
    var endPosition = locateOffset(end);

    if (!startPosition || !endPosition) {
      clearVisualSelection();
      return;
    }

    try {
      var range = document.createRange();

      range.setStart(
        startPosition.node,
        startPosition.offset
      );

      range.setEnd(
        endPosition.node,
        endPosition.offset
      );

      selectionHighlight.clear();
      selectionHighlight.add(range);
      registry.set(HIGHLIGHT_NAME, selectionHighlight);

      shell.classList.add("mre-custom-selection");
    } catch (error) {
      clearVisualSelection();

      if (window.console && window.console.error) {
        window.console.error(
          "Could not paint the editor selection:",
          error
        );
      }
    }
  }

  function scheduleSelection(force) {
    if (force) {
      lastKey = "";
    }

    if (frame) {
      return;
    }

    frame = window.requestAnimationFrame(updateSelection);
  }

  function bindEvents() {
    [
      "select",
      "keyup",
      "mouseup",
      "pointerup",
      "focus",
      "input"
    ].forEach(function (eventName) {
      editor.addEventListener(
        eventName,
        function () {
          scheduleSelection(false);
        },
        false
      );
    });

    document.addEventListener(
      "selectionchange",
      function () {
        if (document.activeElement === editor) {
          scheduleSelection(false);
        }
      },
      false
    );

    editor.addEventListener(
      "blur",
      function () {
        lastKey = "";
        clearVisualSelection();
      },
      false
    );

    editor.addEventListener(
      "focus",
      function () {
        scheduleSelection(true);
      },
      false
    );
  }

  function observeHighlightLayer() {
    if (!window.MutationObserver || !shell) {
      return;
    }

    observer = new MutationObserver(function () {
      highlightCode = findHighlightCode();
      lastKey = "";
      scheduleSelection(true);
    });

    observer.observe(shell, {
      childList: true,
      subtree: true,
      characterData: true
    });
  }

  function init() {
    editor = byId("editor");
    shell = byId("editorShell");

    if (!editor || !shell) {
      if (init.attempts === undefined) {
        init.attempts = 0;
      }

      init.attempts += 1;

      if (init.attempts <= 60) {
        window.setTimeout(init, 100);
      }

      return;
    }

    if (!supported) {
      window.EditorSelectionLayerFix = {
        version: VERSION,
        supported: false,
        refresh: function () {},
        clear: function () {}
      };

      return;
    }

    shell.classList.add("mre-custom-selection-supported");
    highlightCode = findHighlightCode();

    bindEvents();
    observeHighlightLayer();
    scheduleSelection(true);

    window.EditorSelectionLayerFix = {
      version: VERSION,
      supported: true,

      refresh: function () {
        scheduleSelection(true);
      },

      clear: function () {
        lastKey = "";
        clearVisualSelection();
      }
    };
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();