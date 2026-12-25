(function () {
  "use strict";

  if (window.__mreEditorExperienceLoaded) {
    return;
  }

  window.__mreEditorExperienceLoaded = true;

  var VERSION = 3;
  var PREVIEW_KEY = "offline-markdown-preview-visible-v1";
  var INDENT_KEY = "offline-markdown-format-indent-v1";

  var editor = null;
  var preview = null;
  var previewPane = null;
  var editorShell = null;
  var toggleButton = null;

  var previewVisible = true;
  var typingUntil = 0;
  var composing = false;
  var selectionFrame = 0;

  var originalRender = null;
  var rendererInstalled = false;
  var pendingRender = null;
  var previewTimer = 0;

  var originalEditorRefresh = null;
  var refreshInstalled = false;
  var pendingRefresh = null;
  var refreshTimer = 0;

  function byId(id) {
    return document.getElementById(id);
  }

  function readStorage(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (ignore) {
      return null;
    }
  }

  function writeStorage(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (ignore) {
      /* The controls still work when storage is unavailable. */
    }
  }

  function loadOwnStylesheet() {
    if (byId("editorExperienceStyles")) {
      return;
    }

    try {
      var base =
        document.currentScript && document.currentScript.src
          ? new URL(".", document.currentScript.src).href
          : new URL("js/", window.location.href).href;

      var link = document.createElement("link");
      link.id = "editorExperienceStyles";
      link.rel = "stylesheet";
      link.href = new URL(
        "../css/editor-experience.css",
        base
      ).href;

      (document.head || document.documentElement).appendChild(link);
    } catch (ignore) {
      /* The JavaScript behavior does not depend on this fallback. */
    }
  }

  function isTyping() {
    return composing || Date.now() < typingUntil;
  }

  function findIndentSelect() {
    var select = byId("formatIndent");

    if (select) {
      return select;
    }

    var selects = document.querySelectorAll("select");

    for (var index = 0; index < selects.length; index += 1) {
      var hasTwo = false;
      var hasFour = false;

      for (
        var optionIndex = 0;
        optionIndex < selects[index].options.length;
        optionIndex += 1
      ) {
        var value = selects[index].options[optionIndex].value;

        if (value === "2") {
          hasTwo = true;
        }

        if (value === "4") {
          hasFour = true;
        }
      }

      if (hasTwo && hasFour) {
        return selects[index];
      }
    }

    return null;
  }

  function getIndentUnit() {
    var size = 4;

    try {
      var select = findIndentSelect();
      var value = select
        ? select.value
        : window.localStorage.getItem(INDENT_KEY);
      var parsed = parseInt(value, 10);

      if (parsed === 2 || parsed === 4) {
        size = parsed;
      }
    } catch (ignore) {
      size = 4;
    }

    return new Array(size + 1).join(" ");
  }

  function isAutocompleteOpen() {
    var api = window.EditorAutocomplete;
    var hasApi = api && typeof api.isOpen === "function";
    var apiOpen = false;

    if (hasApi) {
      try {
        apiOpen = Boolean(api.isOpen());
      } catch (ignore) {
        apiOpen = false;
      }
    }

    var popup = byId("editorAutocomplete");

    if (!popup) {
      return hasApi ? apiOpen : false;
    }

    var style = window.getComputedStyle(popup);
    var visible =
      !popup.hidden &&
      popup.getAttribute("aria-hidden") !== "true" &&
      style.display !== "none" &&
      style.visibility !== "hidden";

    return hasApi ? apiOpen && visible : visible;
  }

  function emitInput(inputType, data) {
    var event;

    try {
      event = new InputEvent("input", {
        bubbles: true,
        composed: true,
        inputType: inputType,
        data: data
      });
    } catch (ignore) {
      event = document.createEvent("Event");
      event.initEvent("input", true, false);
    }

    editor.dispatchEvent(event);
  }

  function getLineStart(value, position) {
    if (position <= 0) {
      return 0;
    }

    return value.lastIndexOf("\n", position - 1) + 1;
  }

  function getBlockEnd(value, start, end) {
    var adjustedEnd = end;

    if (end > start && value.charAt(end - 1) === "\n") {
      adjustedEnd = end - 1;
    }

    var nextNewline = value.indexOf("\n", adjustedEnd);

    return nextNewline === -1 ? value.length : nextNewline;
  }

  function indentSelection() {
    if (!editor) {
      return;
    }

    var unit = getIndentUnit();
    var value = editor.value;
    var start = editor.selectionStart;
    var end = editor.selectionEnd;

    typingUntil = Date.now() + 350;

    if (start === end) {
      editor.setRangeText(unit, start, end, "end");
      emitInput("insertText", unit);
      scheduleSelectionLayer();
      return;
    }

    var blockStart = getLineStart(value, start);
    var blockEnd = getBlockEnd(value, start, end);
    var block = value.slice(blockStart, blockEnd);
    var lines = block.split("\n");
    var replacement = unit + lines.join("\n" + unit);

    var newStart =
      start === blockStart ? blockStart : start + unit.length;

    var newEnd = end + unit.length * lines.length;

    editor.setRangeText(
      replacement,
      blockStart,
      blockEnd,
      "preserve"
    );

    editor.selectionStart = Math.min(
      newStart,
      editor.value.length
    );

    editor.selectionEnd = Math.min(
      Math.max(newEnd, newStart),
      editor.value.length
    );

    emitInput("insertText", unit);
    scheduleSelectionLayer();
  }

  function getRemovableIndent(line, width) {
    if (line.charAt(0) === "\t") {
      return 1;
    }

    var count = 0;

    while (count < width && line.charAt(count) === " ") {
      count += 1;
    }

    return count;
  }

  function outdentSelection() {
    if (!editor) {
      return;
    }

    var unitWidth = getIndentUnit().length;
    var value = editor.value;
    var start = editor.selectionStart;
    var end = editor.selectionEnd;

    typingUntil = Date.now() + 350;

    if (start === end) {
      var lineStart = getLineStart(value, start);
      var nextNewline = value.indexOf("\n", lineStart);
      var lineEnd =
        nextNewline === -1 ? value.length : nextNewline;
      var line = value.slice(lineStart, lineEnd);
      var remove = getRemovableIndent(line, unitWidth);

      if (!remove) {
        return;
      }

      editor.setRangeText(
        "",
        lineStart,
        lineStart + remove,
        "preserve"
      );

      var cursor = Math.max(lineStart, start - remove);
      editor.selectionStart = cursor;
      editor.selectionEnd = cursor;

      emitInput("deleteContentBackward", null);
      scheduleSelectionLayer();
      return;
    }

    var blockStart = getLineStart(value, start);
    var blockEnd = getBlockEnd(value, start, end);
    var block = value.slice(blockStart, blockEnd);
    var lines = block.split("\n");
    var totalRemoved = 0;
    var firstRemoved = 0;

    var newLines = lines.map(function (currentLine, index) {
      var removed = getRemovableIndent(
        currentLine,
        unitWidth
      );

      if (index === 0) {
        firstRemoved = removed;
      }

      totalRemoved += removed;
      return currentLine.slice(removed);
    });

    if (!totalRemoved) {
      return;
    }

    var newStart =
      start === blockStart
        ? blockStart
        : Math.max(blockStart, start - firstRemoved);

    var newEnd = Math.max(newStart, end - totalRemoved);

    editor.setRangeText(
      newLines.join("\n"),
      blockStart,
      blockEnd,
      "preserve"
    );

    editor.selectionStart = Math.min(
      newStart,
      editor.value.length
    );

    editor.selectionEnd = Math.min(
      newEnd,
      editor.value.length
    );

    emitInput("deleteContentBackward", null);
    scheduleSelectionLayer();
  }

  function keyChangesText(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return false;
    }

    if (event.isComposing) {
      return true;
    }

    var key = String(event.key || "");

    return (
      key === "Tab" ||
      key === "Enter" ||
      key === "Backspace" ||
      key === "Delete" ||
      key === " " ||
      key.length === 1
    );
  }

  function onWindowKeydown(event) {
    if (!editor || event.target !== editor) {
      return;
    }

    if (event.ctrlKey || event.metaKey || event.altKey) {
      typingUntil = 0;
      flushPreview();
      flushEditorRefresh();
      return;
    }

    if (keyChangesText(event)) {
      typingUntil = Date.now() + 350;
    }

    if (event.key !== "Tab" || event.isComposing) {
      return;
    }

    if (!event.shiftKey && isAutocompleteOpen()) {
      return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();

    if (event.shiftKey) {
      outdentSelection();
    } else {
      indentSelection();
    }
  }

  function renderOriginal(source, options) {
    return originalRender.call(
      window.MarkdownPreview,
      source,
      options
    );
  }

  function notifyPreviewUpdated() {
    if (!previewVisible) {
      return;
    }

    if (window.EditorPreviewLayout) {
      try {
        if (
          typeof window.EditorPreviewLayout.schedule === "function"
        ) {
          window.EditorPreviewLayout.schedule();
        } else if (
          typeof window.EditorPreviewLayout.refresh === "function"
        ) {
          window.EditorPreviewLayout.refresh();
        }
      } catch (ignore) {
        /* Preview content has already been updated. */
      }
    }

    if (
      window.EditorSelectionSync &&
      typeof window.EditorSelectionSync.refresh === "function"
    ) {
      try {
        window.EditorSelectionSync.refresh();
      } catch (ignore) {
        /* Selection synchronization is optional. */
      }
    }
  }

  function schedulePreview() {
    if (previewTimer) {
      return;
    }

    previewTimer = window.setTimeout(function () {
      previewTimer = 0;

      if (isTyping()) {
        schedulePreview();
        return;
      }

      flushPreview();
    }, 120);
  }

  function flushPreview() {
    if (previewTimer) {
      window.clearTimeout(previewTimer);
      previewTimer = 0;
    }

    if (!pendingRender) {
      return false;
    }

    var pending = pendingRender;
    pendingRender = null;

    if (!previewVisible || !preview) {
      return false;
    }

    var html;

    try {
      html = renderOriginal(pending.source, pending.options);
    } catch (error) {
      if (window.console && window.console.error) {
        window.console.error(
          "Deferred Preview render failed:",
          error
        );
      }

      return false;
    }

    if (
      typeof html === "string" &&
      preview.innerHTML !== html
    ) {
      preview.innerHTML = html;
    }

    notifyPreviewUpdated();
    return true;
  }

  function installRenderScheduler() {
    if (rendererInstalled) {
      return true;
    }

    if (
      !window.MarkdownPreview ||
      typeof window.MarkdownPreview.render !== "function"
    ) {
      return false;
    }

    originalRender = window.MarkdownPreview.render;

    function wrappedRender(source, options) {
      var typingInEditor =
        isTyping() &&
        editor &&
        document.activeElement === editor;

      if (typingInEditor) {
        if (!previewVisible) {
          pendingRender = null;
          return "";
        }

        pendingRender = {
          source: source,
          options: options
        };

        schedulePreview();

        return preview ? preview.innerHTML : "";
      }

      flushPreview();
      return renderOriginal(source, options);
    }

    window.MarkdownPreview.render = wrappedRender;
    rendererInstalled = true;
    return true;
  }

  function runEditorRefresh() {
    refreshTimer = 0;

    if (!pendingRefresh || !originalEditorRefresh) {
      pendingRefresh = null;
      return;
    }

    var pending = pendingRefresh;
    pendingRefresh = null;

    try {
      originalEditorRefresh.apply(
        pending.context,
        pending.args
      );
    } catch (error) {
      if (window.console && window.console.error) {
        window.console.error(
          "Deferred editor refresh failed:",
          error
        );
      }
    }
  }

  function flushEditorRefresh() {
    if (refreshTimer) {
      window.clearTimeout(refreshTimer);
      refreshTimer = 0;
    }

    runEditorRefresh();
  }

  function installRefreshScheduler() {
    if (refreshInstalled) {
      return true;
    }

    if (
      !window.MarkdownEditor ||
      typeof window.MarkdownEditor.refresh !== "function"
    ) {
      return false;
    }

    originalEditorRefresh = window.MarkdownEditor.refresh;

    function wrappedRefresh() {
      if (
        isTyping() &&
        editor &&
        document.activeElement === editor
      ) {
        pendingRefresh = {
          context: this,
          args: arguments
        };

        if (!refreshTimer) {
          refreshTimer = window.setTimeout(
            runEditorRefresh,
            60
          );
        }

        return undefined;
      }

      if (refreshTimer) {
        window.clearTimeout(refreshTimer);
        refreshTimer = 0;
      }

      pendingRefresh = null;

      return originalEditorRefresh.apply(
        this,
        arguments
      );
    }

    window.MarkdownEditor.refresh = wrappedRefresh;
    refreshInstalled = true;
    return true;
  }

  function renderCurrentPreview() {
    if (!preview || !window.MarkdownPreview) {
      return;
    }

    var source = editor ? editor.value : "";
    var html;

    try {
      if (originalRender) {
        html = originalRender.call(
          window.MarkdownPreview,
          source
        );
      } else if (
        typeof window.MarkdownPreview.render === "function"
      ) {
        html = window.MarkdownPreview.render(source);
      }

      if (
        typeof html === "string" &&
        preview.innerHTML !== html
      ) {
        preview.innerHTML = html;
      }

      notifyPreviewUpdated();
    } catch (error) {
      if (window.console && window.console.error) {
        window.console.error(
          "Preview could not be shown:",
          error
        );
      }
    }
  }

  function setPreviewVisible(visible, persist, isInitial) {
    previewVisible = Boolean(visible);

    if (previewPane) {
      previewPane.hidden = !previewVisible;
      previewPane.classList.toggle(
        "preview-hidden",
        !previewVisible
      );
    } else if (preview) {
      preview.hidden = !previewVisible;
    }

    if (preview) {
      preview.setAttribute(
        "aria-hidden",
        String(!previewVisible)
      );
    }

    if (editorShell) {
      editorShell.classList.toggle(
        "preview-is-hidden",
        !previewVisible
      );
    }

    if (document.body) {
      document.body.classList.toggle(
        "editor-preview-hidden",
        !previewVisible
      );
    }

    if (toggleButton) {
      toggleButton.textContent = previewVisible
        ? "Hide Preview"
        : "Show Preview";

      toggleButton.setAttribute(
        "aria-pressed",
        String(previewVisible)
      );

      toggleButton.setAttribute(
        "aria-expanded",
        String(previewVisible)
      );

      toggleButton.title = previewVisible
        ? "Hide the rendered Preview"
        : "Show the rendered Preview";
    }

    if (persist) {
      writeStorage(
        PREVIEW_KEY,
        previewVisible ? "visible" : "hidden"
      );
    }

    if (!previewVisible) {
      pendingRender = null;

      if (previewTimer) {
        window.clearTimeout(previewTimer);
        previewTimer = 0;
      }

      if (
        window.EditorSelectionSync &&
        typeof window.EditorSelectionSync.clear === "function"
      ) {
        try {
          window.EditorSelectionSync.clear();
        } catch (ignore) {
          /* Selection synchronization is optional. */
        }
      }
    } else if (!isInitial) {
      typingUntil = 0;
      renderCurrentPreview();
    } else {
      notifyPreviewUpdated();
    }

    scheduleSelectionLayer();

    try {
      window.dispatchEvent(
        new CustomEvent("preview:visibilitychange", {
          detail: {
            visible: previewVisible
          }
        })
      );
    } catch (ignore) {
      /* Older browsers may not support this constructor. */
    }
  }

  function installToggle() {
    var button = byId("previewToggle");

    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.id = "previewToggle";
      button.className = "button preview-toggle";

      var toolbar = document.querySelector(".toolbar");

      if (toolbar) {
        toolbar.appendChild(button);
      } else {
        button.classList.add("preview-toggle-floating");
        document.body.appendChild(button);
      }
    }

    button.setAttribute("aria-controls", "preview");

    button.addEventListener("click", function () {
      setPreviewVisible(
        !previewVisible,
        true,
        false
      );
    });

    toggleButton = button;
  }

  function updateSelectionLayer() {
    selectionFrame = 0;

    if (!editor || !editorShell) {
      return;
    }

    var active =
      document.activeElement === editor &&
      !composing &&
      editor.selectionStart !== editor.selectionEnd;

    editorShell.classList.toggle(
      "mre-native-selection",
      active
    );
  }

  function scheduleSelectionLayer() {
    if (selectionFrame) {
      return;
    }

    selectionFrame =
      window.requestAnimationFrame(updateSelectionLayer);
  }

  function bindSelectionLayer() {
    document.addEventListener(
      "selectionchange",
      function () {
        if (document.activeElement === editor) {
          scheduleSelectionLayer();
        }
      },
      false
    );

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
        scheduleSelectionLayer,
        false
      );
    });

    editor.addEventListener(
      "blur",
      function () {
        typingUntil = 0;
        flushPreview();
        flushEditorRefresh();

        if (editorShell) {
          editorShell.classList.remove(
            "mre-native-selection"
          );
        }
      },
      false
    );

    editor.addEventListener(
      "compositionstart",
      function () {
        composing = true;

        if (editorShell) {
          editorShell.classList.remove(
            "mre-native-selection"
          );
        }
      },
      false
    );

    editor.addEventListener(
      "compositionend",
      function () {
        composing = false;
        typingUntil = Date.now() + 350;
        scheduleSelectionLayer();
      },
      false
    );

    window.addEventListener(
      "resize",
      scheduleSelectionLayer,
      false
    );
  }

  function installAvailableModules() {
    if (!rendererInstalled) {
      installRenderScheduler();
    }

    if (!refreshInstalled) {
      installRefreshScheduler();
    }

    if (
      (!rendererInstalled || !refreshInstalled) &&
      installAvailableModules.attempts < 60
    ) {
      installAvailableModules.attempts += 1;

      window.setTimeout(
        installAvailableModules,
        100
      );
    }
  }

  installAvailableModules.attempts = 0;

  function init() {
    editor = byId("editor");
    preview = byId("preview");

    if (!editor || !preview) {
      if (init.attempts === undefined) {
        init.attempts = 0;
      }

      init.attempts += 1;

      if (init.attempts <= 50) {
        window.setTimeout(init, 100);
      }

      return;
    }

    editorShell =
      byId("editorShell") || editor.parentElement;

    previewPane = preview.closest
      ? preview.closest(".preview-pane")
      : null;

    if (
      !previewPane &&
      preview.parentElement &&
      preview.parentElement !== editorShell
    ) {
      previewPane = preview.parentElement;
    }

    installToggle();
    bindSelectionLayer();

    var saved = readStorage(PREVIEW_KEY);
    setPreviewVisible(saved !== "hidden", false, true);

    window.addEventListener(
      "keydown",
      onWindowKeydown,
      true
    );

    editor.addEventListener(
      "beforeinput",
      function () {
        typingUntil = Date.now() + 350;
      },
      true
    );

    editor.addEventListener(
      "input",
      function () {
        typingUntil = Date.now() + 350;
      },
      false
    );

    document.addEventListener(
      "pointerdown",
      function (event) {
        if (event.target === editor) {
          return;
        }

        typingUntil = 0;
        flushPreview();
        flushEditorRefresh();
      },
      true
    );

    window.EditorPreviewToggle = {
      version: VERSION,

      show: function () {
        setPreviewVisible(true, true, false);
      },

      hide: function () {
        setPreviewVisible(false, true, false);
      },

      toggle: function () {
        setPreviewVisible(
          !previewVisible,
          true,
          false
        );
      },

      isVisible: function () {
        return previewVisible;
      }
    };

    window.EditorInputTools = {
      version: VERSION,
      indent: indentSelection,
      outdent: outdentSelection
    };

    window.EditorRenderScheduler = {
      version: VERSION,
      flush: flushPreview,

      status: function () {
        return {
          version: VERSION,
          installed: rendererInstalled,
          editorRefreshInstalled: refreshInstalled,
          previewVisible: previewVisible,
          typing: isTyping(),
          previewPending: Boolean(pendingRender),
          editorRefreshPending: Boolean(refreshTimer),
          nativeSelectionLayer: Boolean(
            editorShell &&
            editorShell.classList.contains(
              "mre-native-selection"
            )
          )
        };
      }
    };

    window.EditorExperience = {
      version: VERSION,
      refreshSelectionLayer: scheduleSelectionLayer
    };

    installAvailableModules();
  }

  loadOwnStylesheet();

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();