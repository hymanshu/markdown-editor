(function (global) {
  "use strict";

  var VERSION = 6;
  var GUTTER_WIDTH = 64;
  var VIRTUAL_BUFFER = 12;
  var MAX_DECORATED_CHARS = 1000000;
  var MAX_DECORATED_LINES = 30000;

  var LINE_NUMBERS_KEY = "offline-markdown-line-numbers-v1";
  var INVISIBLES_KEY = "offline-markdown-invisibles-v1";
  var LEGACY_SELECTION_NAME = "mre-editor-selection";

  var editor = null;
  var stage = null;
  var syntaxLayer = null;
  var gutter = null;
  var gutterInner = null;
  var invisiblesLayer = null;
  var invisiblesContent = null;
  var resizeObserver = null;
  var themeObserver = null;

  var state = {
    initialized: false,
    initAttempts: 0,

    lineNumbers: readPreference(LINE_NUMBERS_KEY, true),
    invisiblesPreferred: readPreference(INVISIBLES_KEY, false),
    invisibles: false,
    largeFile: false,
    nativePaint: false,

    lineCount: 1,
    lineHeight: 22.4,
    contentTop: 16,

    stageWidth: 0,
    stageHeight: 0,
    geometry: null,
    metrics: null,

    nativeColor: "#1f2937",
    caretColor: "#1f2937",

    gutterKey: "",
    lastInvisiblesText: null,
    invisiblesTimer: 0,
    layoutFrame: 0,

    controls: {
      lineNumbers: null,
      invisibles: null,
      invisiblesLabel: null
    }
  };

  function readPreference(key, fallback) {
    try {
      var value = global.localStorage.getItem(key);

      if (value === "1" || value === "true") {
        return true;
      }

      if (value === "0" || value === "false") {
        return false;
      }

      return fallback;
    } catch (error) {
      return fallback;
    }
  }

  function writePreference(key, value) {
    try {
      global.localStorage.setItem(key, value ? "1" : "0");
    } catch (error) {
      /* Storage can be unavailable in restricted file:// contexts. */
    }
  }

  function setImportant(element, property, value) {
    if (!element) {
      return;
    }

    value = String(value);

    if (
      element.style.getPropertyValue(property) !== value ||
      element.style.getPropertyPriority(property) !== "important"
    ) {
      element.style.setProperty(property, value, "important");
    }
  }

  function companionUrl(fileName) {
    var script = document.currentScript;

    if (script && script.src) {
      try {
        return new URL(fileName, script.src).href;
      } catch (error) {
        /* Use the project-relative fallback below. */
      }
    }

    return "js/" + fileName;
  }

  function loadStylesheet() {
    var script = document.currentScript;
    var href = "css/editor-view.css";
    var link = document.querySelector("link[data-editor-view-css]");

    if (script && script.src) {
      try {
        href = new URL("../css/editor-view.css", script.src).href;
      } catch (error) {
        href = "css/editor-view.css";
      }
    }

    if (!link) {
      link = document.createElement("link");
      link.rel = "stylesheet";
      link.setAttribute("data-editor-view-css", "6");
      link.href = href;
      document.head.appendChild(link);
      return;
    }

    if (link.getAttribute("data-editor-view-css") !== "6") {
      link.setAttribute("data-editor-view-css", "6");
      link.href =
        href + (href.indexOf("?") === -1 ? "?" : "&") + "v=6";
    } else if (!link.getAttribute("href")) {
      link.href = href;
    }
  }

  function loadCompanion(fileName, id) {
    if (document.getElementById(id)) {
      return;
    }

    var script = document.createElement("script");
    script.id = id;
    script.src = companionUrl(fileName);
    script.async = false;

    (document.head || document.documentElement).appendChild(script);
  }

  function countLogicalLines(text) {
    var count = 1;
    var index;

    for (index = 0; index < text.length; index += 1) {
      if (text.charCodeAt(index) === 10) {
        count += 1;
      }
    }

    return count;
  }

  function updateLineCount() {
    if (!editor) {
      state.lineCount = 1;
      return;
    }

    if (editor.value.length > MAX_DECORATED_CHARS) {
      if (
        global.EditorHighlights &&
        typeof global.EditorHighlights.getLineCount === "function"
      ) {
        try {
          var reported = Number(
            global.EditorHighlights.getLineCount()
          );

          if (reported > 0) {
            state.lineCount = reported;
            return;
          }
        } catch (error) {
          /* Fall through to the local count. */
        }
      }

      if (state.lineCount > 1) {
        return;
      }
    }

    state.lineCount = countLogicalLines(editor.value);
  }

  function detectLargeFile() {
    var ownResult =
      editor.value.length > MAX_DECORATED_CHARS ||
      state.lineCount > MAX_DECORATED_LINES;

    var reportedResult = false;

    if (
      global.EditorHighlights &&
      typeof global.EditorHighlights.isLargeFile === "function"
    ) {
      try {
        reportedResult = Boolean(
          global.EditorHighlights.isLargeFile()
        );
      } catch (error) {
        reportedResult = false;
      }
    }

    return ownResult || reportedResult;
  }

  function removeOldDecorations() {
    var selectors = [
      "#mreLineGutter",
      ".mre-line-gutter",
      ".editor-view-gutter",
      ".editor-view-line-numbers",
      ".editor-line-numbers",
      ".editor-line-gutter",
      ".line-number-gutter",
      "#editorLineNumbers",
      ".mre-invisibles-layer",
      ".editor-view-invisibles",
      ".editor-invisibles-layer",
      ".mre-selection-overlay"
    ];

    selectors.forEach(function (selector) {
      var elements = document.querySelectorAll(selector);

      Array.prototype.forEach.call(elements, function (element) {
        if (element.parentNode) {
          element.parentNode.removeChild(element);
        }
      });
    });
  }

  function createToggle(id, labelText) {
    var label = document.createElement("label");
    var input = document.createElement("input");
    var text = document.createElement("span");

    label.className = "editor-view-toggle";
    input.type = "checkbox";
    input.id = id;
    text.textContent = labelText;

    label.appendChild(input);
    label.appendChild(text);

    return {
      label: label,
      input: input
    };
  }

  function ensureControls() {
    var header = document.querySelector(
      ".editor-pane .pane-header"
    );
    var host =
      document.querySelector(".editor-pane") || stage.parentElement;
    var fallback = null;
    var lineToggle = document.getElementById("lineNumbersToggle");
    var invisiblesToggle =
      document.getElementById("invisiblesToggle");
    var lineControl;
    var invisiblesControl;

    if (!header && (!lineToggle || !invisiblesToggle)) {
      fallback = document.createElement("div");
      fallback.className = "mre-view-controls-fallback";

      if (host) {
        if (global.getComputedStyle(host).position === "static") {
          host.style.position = "relative";
        }

        host.appendChild(fallback);
      }
    }

    if (!lineToggle) {
      lineControl = createToggle(
        "lineNumbersToggle",
        "Line numbers"
      );
      lineToggle = lineControl.input;

      if (header) {
        header.appendChild(lineControl.label);
      } else if (fallback) {
        fallback.appendChild(lineControl.label);
      }
    }

    if (!invisiblesToggle) {
      invisiblesControl = createToggle(
        "invisiblesToggle",
        "Show invisibles"
      );
      invisiblesToggle = invisiblesControl.input;

      if (header) {
        header.appendChild(invisiblesControl.label);
      } else if (fallback) {
        fallback.appendChild(invisiblesControl.label);
      }
    }

    state.controls.lineNumbers = lineToggle;
    state.controls.invisibles = invisiblesToggle;
    state.controls.invisiblesLabel =
      invisiblesToggle.closest("label");

    lineToggle.addEventListener("change", function () {
      setLineNumbers(lineToggle.checked);
    });

    invisiblesToggle.addEventListener("change", function () {
      setInvisibles(invisiblesToggle.checked);
    });
  }

  function buildGutter() {
    gutter = document.createElement("div");
    gutter.id = "mreLineGutter";
    gutter.className = "mre-line-gutter";
    gutter.setAttribute("aria-hidden", "true");

    gutterInner = document.createElement("div");
    gutterInner.className = "mre-line-gutter-inner";
    gutter.appendChild(gutterInner);

    setImportant(gutter, "position", "absolute");
    setImportant(gutter, "left", "0px");
    setImportant(gutter, "top", "0px");
    setImportant(gutter, "width", GUTTER_WIDTH + "px");
    setImportant(gutter, "overflow", "hidden");
    setImportant(gutter, "pointer-events", "none");
    setImportant(gutter, "user-select", "none");
    setImportant(gutter, "z-index", "20");
    setImportant(gutter, "box-sizing", "border-box");

    setImportant(gutterInner, "position", "absolute");
    setImportant(gutterInner, "left", "0px");
    setImportant(gutterInner, "top", "0px");
    setImportant(gutterInner, "width", "100%");
    setImportant(gutterInner, "will-change", "transform");

    stage.appendChild(gutter);
  }

  function buildInvisibles() {
    invisiblesLayer = document.createElement("div");
    invisiblesLayer.className = "mre-invisibles-layer";
    invisiblesLayer.setAttribute("aria-hidden", "true");

    invisiblesContent = document.createElement("pre");
    invisiblesContent.className = "mre-invisibles-content";

    invisiblesLayer.appendChild(invisiblesContent);
    invisiblesLayer.style.display = "none";

    setImportant(invisiblesLayer, "position", "absolute");
    setImportant(invisiblesLayer, "overflow", "hidden");
    setImportant(invisiblesLayer, "pointer-events", "none");
    setImportant(invisiblesLayer, "user-select", "none");
    setImportant(invisiblesLayer, "background", "transparent");

    stage.appendChild(invisiblesLayer);
  }

  function getStageSize() {
    var rect = stage.getBoundingClientRect();
    var width = rect.width || stage.clientWidth;
    var height = rect.height || stage.clientHeight;

    if ((!height || height < 1) && editor) {
      height = editor.offsetHeight;
    }

    return {
      width: Math.max(1, width),
      height: Math.max(1, height)
    };
  }

  function applyLayout() {
    if (!editor || !stage) {
      return;
    }

    var size = getStageSize();
    var gutterWidth = state.lineNumbers ? GUTTER_WIDTH : 0;
    var editorWidth = Math.max(1, size.width - gutterWidth);
    var editorHeight = size.height;

    state.stageWidth = size.width;
    state.stageHeight = size.height;

    if (global.getComputedStyle(stage).position === "static") {
      stage.style.position = "relative";
    }

    setImportant(editor, "position", "absolute");
    setImportant(editor, "left", gutterWidth + "px");
    setImportant(editor, "top", "0px");
    setImportant(editor, "right", "auto");
    setImportant(editor, "bottom", "auto");
    setImportant(editor, "width", editorWidth + "px");
    setImportant(editor, "height", editorHeight + "px");
    setImportant(editor, "max-width", "none");
    setImportant(editor, "min-width", "0px");
    setImportant(editor, "margin", "0px");
    setImportant(editor, "box-sizing", "border-box");
    setImportant(editor, "white-space", "pre");
    setImportant(editor, "overflow-wrap", "normal");
    setImportant(editor, "word-break", "normal");
    setImportant(editor, "overflow-x", "scroll");
    setImportant(editor, "overflow-y", "scroll");

    var clientWidth = editor.clientWidth || editorWidth;
    var clientHeight = editor.clientHeight || editorHeight;

    state.geometry = {
      left: gutterWidth,
      top: 0,
      width: clientWidth,
      height: clientHeight,
      cssWidth: editorWidth,
      cssHeight: editorHeight,
      gutterWidth: gutterWidth
    };

    if (syntaxLayer) {
      setImportant(syntaxLayer, "position", "absolute");
      setImportant(syntaxLayer, "left", gutterWidth + "px");
      setImportant(syntaxLayer, "top", "0px");
      setImportant(syntaxLayer, "right", "auto");
      setImportant(syntaxLayer, "bottom", "auto");
      setImportant(syntaxLayer, "width", clientWidth + "px");
      setImportant(syntaxLayer, "height", clientHeight + "px");
      setImportant(syntaxLayer, "max-width", "none");
      setImportant(syntaxLayer, "margin", "0px");
      setImportant(syntaxLayer, "box-sizing", "border-box");
      setImportant(syntaxLayer, "white-space", "pre");
      setImportant(syntaxLayer, "overflow-wrap", "normal");
      setImportant(syntaxLayer, "word-break", "normal");
      setImportant(syntaxLayer, "overflow", "hidden");
      setImportant(syntaxLayer, "pointer-events", "none");
    }

    if (gutter) {
      setImportant(gutter, "left", "0px");
      setImportant(gutter, "top", "0px");
      setImportant(gutter, "width", GUTTER_WIDTH + "px");
      setImportant(gutter, "height", clientHeight + "px");
      gutter.style.display =
        state.lineNumbers ? "block" : "none";
    }
  }

  function measure() {
    if (!editor) {
      return;
    }

    var editorStyle = global.getComputedStyle(editor);
    var syntaxStyle = syntaxLayer
      ? global.getComputedStyle(syntaxLayer)
      : editorStyle;

    var lineHeight = parseFloat(editorStyle.lineHeight);

    if (!isFinite(lineHeight) || lineHeight <= 0) {
      lineHeight = parseFloat(syntaxStyle.lineHeight);
    }

    if (!isFinite(lineHeight) || lineHeight <= 0) {
      lineHeight =
        (parseFloat(editorStyle.fontSize) || 14) * 1.6;
    }

    state.lineHeight = lineHeight;
    state.contentTop =
      (parseFloat(editorStyle.borderTopWidth) || 0) +
      (parseFloat(editorStyle.paddingTop) || 0);

    state.metrics = {
      padding: editorStyle.padding,
      fontFamily: editorStyle.fontFamily,
      fontSize: editorStyle.fontSize,
      fontStyle: editorStyle.fontStyle,
      fontWeight: editorStyle.fontWeight,
      letterSpacing: editorStyle.letterSpacing,
      wordSpacing: editorStyle.wordSpacing,
      textIndent: editorStyle.textIndent,
      textAlign: editorStyle.textAlign,
      direction: editorStyle.direction,
      textRendering: editorStyle.textRendering,
      tabSize: editorStyle.tabSize || "4"
    };

    var colorSource = syntaxLayer
      ? syntaxLayer.querySelector("code") || syntaxLayer
      : editor;
    var computedColor =
      global.getComputedStyle(colorSource).color;

    if (
      !computedColor ||
      computedColor === "transparent" ||
      computedColor === "rgba(0, 0, 0, 0)"
    ) {
      computedColor =
        global.matchMedia &&
        global.matchMedia("(prefers-color-scheme: dark)").matches
          ? "#e5e7eb"
          : "#1f2937";
    }

    state.nativeColor = computedColor;
    state.caretColor = computedColor;

    stage.style.setProperty(
      "--mre-native-text",
      state.nativeColor
    );
    stage.style.setProperty(
      "--mre-caret-color",
      state.caretColor
    );

    if (gutter) {
      setImportant(
        gutter,
        "font-family",
        editorStyle.fontFamily
      );
      setImportant(
        gutter,
        "font-size",
        editorStyle.fontSize
      );
      setImportant(
        gutter,
        "font-weight",
        editorStyle.fontWeight
      );
      setImportant(
        gutter,
        "line-height",
        lineHeight + "px"
      );
      setImportant(
        gutter,
        "letter-spacing",
        editorStyle.letterSpacing
      );
    }

    syncInvisiblesGeometry();
  }

  function renderGutter(force) {
    if (!gutter || !gutterInner || !state.lineNumbers) {
      return;
    }

    var lineHeight = state.lineHeight;
    var scrollTop = editor.scrollTop;
    var viewportHeight = editor.clientHeight;
    var visibleRows =
      Math.ceil(viewportHeight / lineHeight) +
      VIRTUAL_BUFFER * 2 +
      2;

    var first =
      Math.floor(scrollTop / lineHeight) -
      VIRTUAL_BUFFER +
      1;

    first = Math.max(1, Math.min(state.lineCount, first));

    var last = Math.min(
      state.lineCount,
      first + visibleRows - 1
    );

    var key = [
      first,
      last,
      state.lineCount,
      lineHeight,
      state.contentTop,
      viewportHeight
    ].join(":");

    if (force || key !== state.gutterKey) {
      var fragment = document.createDocumentFragment();
      var lineNumber;
      var row;

      for (
        lineNumber = first;
        lineNumber <= last;
        lineNumber += 1
      ) {
        row = document.createElement("div");
        row.className = "mre-line-number";
        row.textContent = String(lineNumber);

        setImportant(row, "position", "absolute");
        setImportant(row, "left", "0px");
        setImportant(
          row,
          "top",
          (lineNumber - first) * lineHeight + "px"
        );
        setImportant(row, "width", "100%");
        setImportant(row, "height", lineHeight + "px");
        setImportant(row, "line-height", lineHeight + "px");
        setImportant(row, "box-sizing", "border-box");
        setImportant(row, "padding", "0 10px 0 4px");
        setImportant(row, "text-align", "right");
        setImportant(row, "white-space", "pre");
        setImportant(row, "overflow", "hidden");

        fragment.appendChild(row);
      }

      gutterInner.textContent = "";
      gutterInner.appendChild(fragment);
      gutterInner.style.height =
        (last - first + 1) * lineHeight + "px";

      state.gutterKey = key;
    }

    var offset =
      state.contentTop -
      scrollTop +
      (first - 1) * lineHeight;

    var transform = "translate3d(0," + offset + "px,0)";

    if (gutterInner.style.transform !== transform) {
      gutterInner.style.transform = transform;
    }
  }

  function syncInvisiblesScroll() {
    if (!invisiblesContent || !editor) {
      return;
    }

    var transform =
      "translate3d(" +
      -editor.scrollLeft +
      "px," +
      -editor.scrollTop +
      "px,0)";

    if (invisiblesContent.style.transform !== transform) {
      invisiblesContent.style.transform = transform;
    }
  }

  function syncInvisiblesGeometry() {
    if (
      !invisiblesLayer ||
      !invisiblesContent ||
      !state.geometry ||
      !state.metrics
    ) {
      return;
    }

    var geometry = state.geometry;
    var metrics = state.metrics;

    setImportant(
      invisiblesLayer,
      "left",
      geometry.left + "px"
    );
    setImportant(
      invisiblesLayer,
      "top",
      geometry.top + "px"
    );
    setImportant(
      invisiblesLayer,
      "width",
      geometry.width + "px"
    );
    setImportant(
      invisiblesLayer,
      "height",
      geometry.height + "px"
    );
    setImportant(invisiblesLayer, "right", "auto");
    setImportant(invisiblesLayer, "bottom", "auto");

    setImportant(invisiblesContent, "position", "absolute");
    setImportant(invisiblesContent, "left", "0px");
    setImportant(invisiblesContent, "top", "0px");
    setImportant(invisiblesContent, "margin", "0px");
    setImportant(invisiblesContent, "padding", metrics.padding);
    setImportant(invisiblesContent, "border", "0px");
    setImportant(
      invisiblesContent,
      "box-sizing",
      "content-box"
    );
    setImportant(invisiblesContent, "width", "max-content");
    setImportant(
      invisiblesContent,
      "min-width",
      geometry.width + "px"
    );
    setImportant(
      invisiblesContent,
      "min-height",
      geometry.height + "px"
    );
    setImportant(invisiblesContent, "height", "auto");
    setImportant(invisiblesContent, "max-width", "none");
    setImportant(invisiblesContent, "overflow", "visible");
    setImportant(
      invisiblesContent,
      "font-family",
      metrics.fontFamily
    );
    setImportant(
      invisiblesContent,
      "font-size",
      metrics.fontSize
    );
    setImportant(
      invisiblesContent,
      "font-style",
      metrics.fontStyle
    );
    setImportant(
      invisiblesContent,
      "font-weight",
      metrics.fontWeight
    );
    setImportant(
      invisiblesContent,
      "line-height",
      state.lineHeight + "px"
    );
    setImportant(
      invisiblesContent,
      "letter-spacing",
      metrics.letterSpacing
    );
    setImportant(
      invisiblesContent,
      "word-spacing",
      metrics.wordSpacing
    );
    setImportant(
      invisiblesContent,
      "text-indent",
      metrics.textIndent
    );
    setImportant(
      invisiblesContent,
      "text-align",
      metrics.textAlign
    );
    setImportant(
      invisiblesContent,
      "direction",
      metrics.direction
    );
    setImportant(
      invisiblesContent,
      "text-rendering",
      metrics.textRendering
    );
    setImportant(
      invisiblesContent,
      "tab-size",
      metrics.tabSize
    );
    setImportant(invisiblesContent, "white-space", "pre");
    setImportant(
      invisiblesContent,
      "overflow-wrap",
      "normal"
    );
    setImportant(invisiblesContent, "word-wrap", "normal");
    setImportant(invisiblesContent, "font-kerning", "none");
    setImportant(
      invisiblesContent,
      "font-variant-ligatures",
      "none"
    );
    setImportant(invisiblesContent, "color", "transparent");
    setImportant(
      invisiblesContent,
      "-webkit-text-fill-color",
      "transparent"
    );
    setImportant(
      invisiblesContent,
      "background",
      "transparent"
    );
    setImportant(
      invisiblesContent,
      "pointer-events",
      "none"
    );
    setImportant(invisiblesContent, "user-select", "none");
    setImportant(
      invisiblesContent,
      "transform-origin",
      "0 0"
    );
    setImportant(
      invisiblesContent,
      "will-change",
      "transform"
    );

    syncInvisiblesScroll();
  }

  function appendInvisibleSegment(fragment, segment) {
    var pattern = / +|\t+|[^ \t]+/g;
    var match;
    var span;

    while ((match = pattern.exec(segment)) !== null) {
      if (match[0].charAt(0) === " ") {
        span = document.createElement("span");
        span.className = "mre-invisible-space";
        span.textContent = match[0];
        fragment.appendChild(span);
      } else if (match[0].charAt(0) === "\t") {
        span = document.createElement("span");
        span.className = "mre-invisible-tab";
        span.textContent = match[0];
        fragment.appendChild(span);
      } else {
        fragment.appendChild(
          document.createTextNode(match[0])
        );
      }
    }
  }

  function buildInvisiblesFragment(text) {
    var fragment = document.createDocumentFragment();
    var segmentStart = 0;
    var index;
    var code;
    var marker;

    for (index = 0; index < text.length; index += 1) {
      code = text.charCodeAt(index);

      if (code !== 10 && code !== 13) {
        continue;
      }

      appendInvisibleSegment(
        fragment,
        text.slice(segmentStart, index)
      );

      marker = document.createElement("span");
      marker.className = "mre-invisible-eol";
      marker.textContent = "?";
      fragment.appendChild(marker);

      fragment.appendChild(document.createTextNode("\n"));

      if (code === 13 && text.charCodeAt(index + 1) === 10) {
        index += 1;
      }

      segmentStart = index + 1;
    }

    appendInvisibleSegment(
      fragment,
      text.slice(segmentStart)
    );

    return fragment;
  }

  function renderInvisibles() {
    state.invisiblesTimer = 0;

    if (!invisiblesLayer || !invisiblesContent) {
      return;
    }

    if (!state.invisibles || state.largeFile) {
      invisiblesLayer.style.display = "none";
      invisiblesContent.textContent = "";
      state.lastInvisiblesText = null;
      return;
    }

    invisiblesLayer.style.display = "block";
    syncInvisiblesGeometry();

    var text = editor.value;

    if (text !== state.lastInvisiblesText) {
      invisiblesContent.textContent = "";
      invisiblesContent.appendChild(
        buildInvisiblesFragment(text)
      );
      state.lastInvisiblesText = text;
    }

    syncInvisiblesScroll();

    invisiblesLayer.style.visibility =
      state.nativePaint ? "hidden" : "visible";
  }

  function scheduleInvisibles() {
    if (state.invisiblesTimer) {
      global.clearTimeout(state.invisiblesTimer);
    }

    state.invisiblesTimer = global.setTimeout(
      renderInvisibles,
      state.invisibles ? 35 : 0
    );
  }

  function updateControls() {
    var lineToggle = state.controls.lineNumbers;
    var invisiblesToggle = state.controls.invisibles;
    var label = state.controls.invisiblesLabel;

    if (lineToggle) {
      lineToggle.checked = state.lineNumbers;
    }

    if (invisiblesToggle) {
      invisiblesToggle.checked = state.invisibles;
      invisiblesToggle.disabled = state.largeFile;
    }

    if (label) {
      label.title = state.largeFile
        ? "Invisible-character display is disabled for large files."
        : "Show spaces, tabs, and line-ending markers.";
      label.classList.toggle(
        "is-disabled",
        state.largeFile
      );
    }
  }

  function clearLegacySelection() {
    try {
      if (
        global.CSS &&
        global.CSS.highlights &&
        typeof global.CSS.highlights.delete === "function"
      ) {
        global.CSS.highlights.delete(
          LEGACY_SELECTION_NAME
        );
      }
    } catch (error) {
      /* CSS Custom Highlight support is optional. */
    }
  }

  function syntaxIsStale() {
    if (
      !global.EditorHighlights ||
      typeof global.EditorHighlights.isFresh !== "function"
    ) {
      return false;
    }

    try {
      return !global.EditorHighlights.isFresh();
    } catch (error) {
      return false;
    }
  }

  function updatePaint() {
    if (!editor || !stage) {
      return;
    }

    var useNative =
      state.largeFile || !syntaxLayer || syntaxIsStale();

    state.nativePaint = useNative;
    stage.classList.toggle("mre-native-paint", useNative);
    stage.classList.toggle(
      "mre-large-file",
      state.largeFile
    );

    if (useNative) {
      setImportant(editor, "opacity", "1");
      setImportant(editor, "color", state.nativeColor);
      setImportant(
        editor,
        "-webkit-text-fill-color",
        state.nativeColor
      );
      setImportant(
        editor,
        "caret-color",
        state.caretColor
      );

      if (syntaxLayer) {
        setImportant(syntaxLayer, "visibility", "hidden");
      }
    } else {
      setImportant(editor, "opacity", "1");
      setImportant(editor, "color", "transparent");
      setImportant(
        editor,
        "-webkit-text-fill-color",
        "transparent"
      );
      setImportant(
        editor,
        "caret-color",
        state.caretColor
      );
      setImportant(editor, "background", "transparent");

      if (syntaxLayer) {
        setImportant(syntaxLayer, "display", "block");
        setImportant(syntaxLayer, "visibility", "visible");
        setImportant(syntaxLayer, "opacity", "1");
        setImportant(
          syntaxLayer,
          "background",
          "transparent"
        );
      }
    }

    if (invisiblesLayer) {
      invisiblesLayer.style.visibility =
        useNative ? "hidden" : "visible";
    }

    clearLegacySelection();
  }

  function refreshLayoutOnly() {
    if (!state.initialized) {
      return;
    }

    state.invisibles =
      state.invisiblesPreferred && !state.largeFile;

    applyLayout();
    measure();
    updateControls();
    renderGutter(true);
    syncInvisiblesGeometry();
    scheduleInvisibles();
    updatePaint();
  }

  function refresh() {
    if (!state.initialized || !editor) {
      return;
    }

    updateLineCount();
    state.largeFile = detectLargeFile();
    refreshLayoutOnly();
  }

  function scheduleRefresh() {
    if (state.layoutFrame) {
      return;
    }

    state.layoutFrame = global.requestAnimationFrame(
      function () {
        state.layoutFrame = 0;
        refresh();
      }
    );
  }

  function setLineNumbers(value) {
    state.lineNumbers = Boolean(value);
    writePreference(LINE_NUMBERS_KEY, state.lineNumbers);
    state.gutterKey = "";
    refreshLayoutOnly();
    return state.lineNumbers;
  }

  function setInvisibles(value) {
    state.invisiblesPreferred = Boolean(value);
    writePreference(
      INVISIBLES_KEY,
      state.invisiblesPreferred
    );

    state.invisibles =
      state.invisiblesPreferred && !state.largeFile;

    updateControls();
    scheduleInvisibles();

    return state.invisibles;
  }

  function onScroll() {
    renderGutter(false);
    syncInvisiblesScroll();
  }

  function onInput() {
    var wasLarge = state.largeFile;

    updateLineCount();
    state.largeFile = detectLargeFile();

    if (wasLarge !== state.largeFile) {
      refreshLayoutOnly();
    } else {
      state.invisibles =
        state.invisiblesPreferred && !state.largeFile;
      updateControls();
      renderGutter(true);
      scheduleInvisibles();
      updatePaint();
    }

    global.setTimeout(updatePaint, 80);
  }

  function maintenance() {
    if (!state.initialized || !editor || !stage) {
      return;
    }

    var rect = stage.getBoundingClientRect();
    var layoutChanged =
      Math.abs(rect.width - state.stageWidth) > 0.5 ||
      Math.abs(rect.height - state.stageHeight) > 0.5 ||
      !state.geometry ||
      editor.clientWidth !== state.geometry.width ||
      editor.clientHeight !== state.geometry.height ||
      editor.style.getPropertyPriority("left") !==
        "important" ||
      editor.style.getPropertyPriority("overflow-y") !==
        "important" ||
      (
        syntaxLayer &&
        syntaxLayer.style.getPropertyPriority("left") !==
          "important"
      );

    if (layoutChanged) {
      refreshLayoutOnly();
      return;
    }

    renderGutter(false);
    syncInvisiblesScroll();
    updatePaint();
  }

  function bindEvents() {
    editor.addEventListener("scroll", onScroll, {
      passive: true
    });
    editor.addEventListener("input", onInput);

    editor.addEventListener("focus", function () {
      global.setTimeout(updatePaint, 0);
    });

    editor.addEventListener("blur", function () {
      clearLegacySelection();
    });

    document.addEventListener(
      "selectionchange",
      function () {
        if (document.activeElement === editor) {
          global.setTimeout(clearLegacySelection, 0);
        }
      }
    );

    global.addEventListener("resize", scheduleRefresh, {
      passive: true
    });

    [
      "editorhighlights:refresh",
      "editor-highlights:refresh",
      "editorhighlights:updated",
      "syntax:updated"
    ].forEach(function (eventName) {
      global.addEventListener(eventName, function () {
        scheduleRefresh();
      });
    });

    if (global.ResizeObserver) {
      resizeObserver = new global.ResizeObserver(function () {
        scheduleRefresh();
      });

      resizeObserver.observe(stage);
      resizeObserver.observe(editor);
    }

    if (
      global.MutationObserver &&
      document.documentElement
    ) {
      themeObserver = new global.MutationObserver(
        function () {
          scheduleRefresh();
        }
      );

      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "data-theme"]
      });
    }

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(scheduleRefresh);
    }

    global.setInterval(maintenance, 500);
  }

  function status() {
    var gutterRect = gutter
      ? gutter.getBoundingClientRect()
      : null;

    var maxScrollTop = editor
      ? Math.max(
          0,
          editor.scrollHeight - editor.clientHeight
        )
      : 0;

    return {
      version: VERSION,
      lineNumbers: state.lineNumbers,
      invisibles: state.invisibles,
      preferredInvisibles: state.invisiblesPreferred,
      largeFile: state.largeFile,
      lineCount: state.lineCount,
      gutterWidth: state.lineNumbers ? GUTTER_WIDTH : 0,
      gutterVisible: Boolean(
        state.lineNumbers &&
          gutter &&
          gutter.style.display !== "none" &&
          gutterRect &&
          gutterRect.width > 0 &&
          gutterRect.height > 0
      ),
      nativePaint: state.nativePaint,
      selectionMode: "native-textarea-white-on-blue",
      paintSwitchingOnMouseDown: false,
      invisiblesScrollMode: "textarea-transform",
      eolPlacement: "inline-before-newline",
      atBottom: editor
        ? editor.scrollTop >= maxScrollTop - 1
        : false,
      bottomGap: editor
        ? editor.scrollHeight -
          editor.clientHeight -
          editor.scrollTop
        : 0,
      editorClientWidth: editor
        ? editor.clientWidth
        : 0,
      editorClientHeight: editor
        ? editor.clientHeight
        : 0,
      editorOffsetWidth: editor
        ? editor.offsetWidth
        : 0,
      editorOffsetHeight: editor
        ? editor.offsetHeight
        : 0,
      horizontalScrollbarHeight: editor
        ? Math.max(
            0,
            editor.offsetHeight - editor.clientHeight
          )
        : 0,
      verticalScrollbarWidth: editor
        ? Math.max(
            0,
            editor.offsetWidth - editor.clientWidth
          )
        : 0,
      geometry: state.geometry,
      wrap80: global.EditorWrap80
        ? global.EditorWrap80.status()
        : null,
      paneResize: global.EditorPaneResize
        ? global.EditorPaneResize.status()
        : null,
      module: "editor-view"
    };
  }

  function init() {
    if (state.initialized) {
      refresh();
      return;
    }

    editor = document.getElementById("editor");

    if (editor) {
      stage = editor.closest(".editor-stage");
    }

    if (!editor || !stage) {
      state.initAttempts += 1;

      if (state.initAttempts <= 200) {
        global.setTimeout(init, 50);
      }

      return;
    }

    syntaxLayer =
      stage.querySelector("pre.editor-highlights");

    removeOldDecorations();

    stage.classList.remove(
      "mre-view-v2",
      "mre-view-v3",
      "mre-view-v4",
      "mre-view-v5",
      "mre-native-selection",
      "mre-native-paint",
      "mre-large-file"
    );
    stage.classList.add("mre-view-v6");

    ensureControls();
    buildGutter();
    buildInvisibles();
    bindEvents();

    state.initialized = true;
    refresh();

    global.setTimeout(refresh, 100);
    global.setTimeout(refresh, 500);

    try {
      global.dispatchEvent(
        new CustomEvent("editorview:ready", {
          detail: status()
        })
      );
    } catch (error) {
      /* Older browsers may not construct CustomEvent this way. */
    }
  }

  global.EditorViewToolsModule = {
    version: VERSION
  };

  global.EditorViewTools = {
    version: VERSION,
    status: status,
    refresh: function () {
      refresh();
      return status();
    },
    setLineNumbers: setLineNumbers,
    getLineNumbers: function () {
      return state.lineNumbers;
    },
    setInvisibles: setInvisibles,
    getInvisibles: function () {
      return state.invisibles;
    },
    updateSelection: function () {
      clearLegacySelection();
      updatePaint();
    }
  };

  loadStylesheet();
  loadCompanion("wrap80.js", "mre-wrap80-script");
  loadCompanion(
    "pane-resize.js",
    "mre-pane-resize-script"
  );

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(window);