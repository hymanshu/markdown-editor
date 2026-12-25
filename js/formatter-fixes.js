(function () {
  "use strict";

  const INDENT_KEY = "offline-markdown-format-indent-v1";
  const WIDTH_CLASSES = [
    "wrap80",
    "wrap-80",
    "preview-wrap80",
    "preview-wrap-80",
    "limit-80",
    "limit-width",
    "wrapped"
  ];

  let core = null;
  let started = false;
  let bootAttempts = 0;
  let previewObserver = null;
  let toolbarObserver = null;
  let previewTimer = null;
  let renderingPreview = false;

  function boot() {
    if (started) {
      return;
    }

    core = window.MarkdownFormatter;

    if (!core || typeof core.format !== "function") {
      bootAttempts += 1;

      if (bootAttempts <= 100) {
        window.setTimeout(boot, 50);
        return;
      }

      setStatus("Formatter fixes could not start: formatter core is unavailable.");
      return;
    }

    started = true;

    if (core.__browserFlowFixVersion === 2) {
      return;
    }

    initialize();
  }

  function initialize() {
    const originalFormat = core.format;

    core.format = function (text, indentSize) {
      const size = normalizeIndent(
        indentSize == null ? currentIndent() : indentSize
      );

      const source = text == null ? "" : String(text);
      const formatted = originalFormat.call(core, source, size);

      return normalizeMarkdownLists(String(formatted), size);
    };

    core.formatEditor = fixedFormatEditor;
    core.refreshPreview = renderPreviewNow;
    core.normalizeLists = normalizeMarkdownLists;
    core.unwrapPreviewSource = unwrapPreviewSource;
    core.__browserFlowFixVersion = 2;

    window.addEventListener(
      "keydown",
      function (event) {
        const isFormatShortcut =
          event.altKey &&
          event.shiftKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          (
            event.code === "KeyF" ||
            event.key === "F" ||
            event.key === "f"
          );

        if (!isFormatShortcut) {
          return;
        }

        event.preventDefault();
        event.stopImmediatePropagation();
        fixedFormatEditor();
      },
      true
    );

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", initializeDom, false);
    } else {
      initializeDom();
    }
  }

  function initializeDom() {
    bindToolbarButton();

    if (!toolbarObserver && document.body) {
      toolbarObserver = new MutationObserver(function () {
        bindToolbarButton();
      });

      toolbarObserver.observe(document.body, {
        childList: true,
        subtree: true
      });
    }

    installPreviewFlow();
    window.setTimeout(installPreviewFlow, 250);
  }

  function normalizeIndent(value) {
    const number = Number(value);
    return number === 2 || number === 4 ? number : 4;
  }

  function currentIndent() {
    const select = document.getElementById("formatIndentSize");
    let value = select ? select.value : null;

    if (value == null) {
      try {
        value = window.localStorage.getItem(INDENT_KEY);
      } catch (ignore) {
        value = null;
      }
    }

    return normalizeIndent(value);
  }

  function setStatus(message) {
    const status = document.getElementById("status");

    if (status) {
      status.textContent = message;
    }
  }

  function fixedFormatEditor() {
    const editor = document.getElementById("editor");

    if (!editor) {
      setStatus("Editor is not ready.");
      return;
    }

    try {
      const api = window.MarkdownEditor;
      const text = api && typeof api.getText === "function"
        ? String(api.getText())
        : String(editor.value || "");

      const size = currentIndent();
      const formatted = core.format(text, size);

      if (formatted === text) {
        setStatus("Document is already formatted.");
        return;
      }

      const selectionStart = Number(editor.selectionStart) || 0;
      const selectionEnd = Number(editor.selectionEnd) || 0;
      const hadFullSelection =
        selectionStart === 0 &&
        selectionEnd === text.length;

      const caret = Math.min(selectionStart, formatted.length);

      if (api && typeof api.setText === "function") {
        api.setText(formatted, hadFullSelection ? 0 : caret);
      } else {
        editor.value = formatted;
        editor.setSelectionRange(caret, caret);
      }

      if (
        hadFullSelection &&
        api &&
        typeof api.select === "function"
      ) {
        api.select(0, formatted.length);
      }

      editor.dispatchEvent(new Event("input", { bubbles: true }));
      editor.dispatchEvent(
        new CustomEvent("editor:change", {
          bubbles: true,
          detail: { action: "format" }
        })
      );

      const message =
        "Document formatted with " + size + "-space indentation.";

      setStatus(message);
      window.setTimeout(function () {
        setStatus(message);
      }, 0);
    } catch (error) {
      const message =
        "Formatting failed: " +
        (error && error.message ? error.message : String(error));

      setStatus(message);
      console.error(message, error);
    }
  }

  function bindToolbarButton() {
    const oldButton = document.getElementById("formatDocumentBtn");

    if (!oldButton) {
      return;
    }

    if (oldButton.getAttribute("data-browser-flow-fix") === "true") {
      return;
    }

    const button = oldButton.cloneNode(true);

    button.setAttribute("data-browser-flow-fix", "true");
    button.removeAttribute("onclick");

    button.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      fixedFormatEditor();
    });

    oldButton.parentNode.replaceChild(button, oldButton);
  }

  /* ---------------------------------------------------------------
   * Preview browser flow
   * --------------------------------------------------------------- */

  function getPreview() {
    return (
      document.getElementById("preview") ||
      document.querySelector(".preview")
    );
  }

  function installRenderWrapper() {
    const api = window.MarkdownPreview;

    if (!api || typeof api.render !== "function") {
      return false;
    }

    if (api.render.__browserFlowWrapped) {
      return true;
    }

    const originalRender = api.render;

    const wrappedRender = function (source, options) {
      const settings = {};

      if (options && typeof options === "object") {
        Object.keys(options).forEach(function (key) {
          settings[key] = options[key];
        });
      }

      settings.wrap80 = false;
      settings.wrap = false;
      settings.preview = true;
      settings.browser = true;

      const previewSource = unwrapPreviewSource(
        source == null ? "" : String(source)
      );

      return originalRender.call(api, previewSource, settings);
    };

    wrappedRender.__browserFlowWrapped = true;
    api.render = wrappedRender;

    return true;
  }

  function installPreviewFlow() {
    const wrapped = installRenderWrapper();
    const editor = document.getElementById("editor");
    const preview = getPreview();

    if (
      editor &&
      editor.getAttribute("data-browser-flow-bound") !== "true"
    ) {
      editor.setAttribute("data-browser-flow-bound", "true");
      editor.addEventListener("input", schedulePreview, false);
    }

    if (
      preview &&
      (
        !previewObserver ||
        previewObserver.__target !== preview
      )
    ) {
      if (previewObserver) {
        previewObserver.disconnect();
      }

      previewObserver = new MutationObserver(function () {
        normalizePreviewLayout();
      });

      previewObserver.__target = preview;
      previewObserver.observe(preview, {
        childList: true,
        subtree: true
      });
    }

    if (!wrapped || !editor || !preview) {
      window.setTimeout(installPreviewFlow, 100);
      return;
    }

    schedulePreview();
  }

  function schedulePreview() {
    if (previewTimer !== null) {
      return;
    }

    previewTimer = window.setTimeout(function () {
      previewTimer = null;
      renderPreviewNow();

      /* Also run after applications that render in a later frame. */
      window.setTimeout(renderPreviewNow, 60);
    }, 0);
  }

  function renderPreviewNow() {
    if (renderingPreview) {
      return;
    }

    const api = window.MarkdownPreview;
    const preview = getPreview();
    const editor = document.getElementById("editor");

    if (!api || typeof api.render !== "function" || !preview) {
      return;
    }

    let source = "";

    if (
      window.MarkdownEditor &&
      typeof window.MarkdownEditor.getText === "function"
    ) {
      source = String(window.MarkdownEditor.getText());
    } else if (editor) {
      source = String(editor.value || "");
    }

    renderingPreview = true;

    let result;

    try {
      result = api.render(source, {
        wrap80: false,
        wrap: false,
        preview: true,
        browser: true
      });
    } catch (error) {
      renderingPreview = false;
      console.error("Preview rendering failed:", error);
      return;
    }

    if (result && typeof result.then === "function") {
      result.then(
        function (html) {
          try {
            applyPreviewHtml(html);
          } finally {
            renderingPreview = false;
          }
        },
        function (error) {
          renderingPreview = false;
          console.error("Preview rendering failed:", error);
        }
      );

      return;
    }

    try {
      applyPreviewHtml(result);
    } finally {
      renderingPreview = false;
    }
  }

  function applyPreviewHtml(html) {
    const preview = getPreview();

    if (!preview) {
      return;
    }

    if (
      html &&
      typeof html === "object" &&
      typeof html.html === "string"
    ) {
      html = html.html;
    }

    if (typeof html !== "string") {
      return;
    }

    preview.innerHTML = html;
    normalizePreviewLayout();
  }

  function setImportant(element, property, value) {
    if (
      element.style.getPropertyValue(property) !== value ||
      element.style.getPropertyPriority(property) !== "important"
    ) {
      element.style.setProperty(property, value, "important");
    }
  }

  function removeWidthClasses(element) {
    if (!element.classList) {
      return;
    }

    WIDTH_CLASSES.forEach(function (className) {
      if (element.classList.contains(className)) {
        element.classList.remove(className);
      }
    });
  }

  function normalizePreviewLayout() {
    const preview = getPreview();

    if (!preview) {
      return;
    }

    removeWidthClasses(preview);

    if (preview.getAttribute("data-wrap80") === "true") {
      preview.setAttribute("data-wrap80", "false");
    }

    setImportant(preview, "width", "100%");
    setImportant(preview, "max-width", "none");
    setImportant(preview, "margin-left", "0");
    setImportant(preview, "margin-right", "0");
    setImportant(preview, "white-space", "normal");
    setImportant(preview, "column-count", "1");
    setImportant(preview, "column-width", "auto");

    const elements = preview.querySelectorAll("*");

    Array.prototype.forEach.call(elements, function (element) {
      if (element.closest && element.closest("pre")) {
        return;
      }

      removeWidthClasses(element);

      const tag = element.tagName;

      if (
        /^(P|LI|H[1-6]|BLOCKQUOTE|FIGCAPTION|DD|DT|UL|OL|FIGURE)$/.test(tag)
      ) {
        setImportant(element, "max-width", "none");
        setImportant(element, "white-space", "normal");
      }

      if (/^(DIV|SECTION|ARTICLE|MAIN)$/.test(tag)) {
        setImportant(element, "max-width", "none");

        if (
          element.style.width &&
          /(?:ch|em|rem)$/.test(element.style.width.trim())
        ) {
          setImportant(element, "width", "100%");
        }
      }
    });
  }

  function unwrapPreviewSource(source) {
    const lines = String(source)
      .replace(/\r\n?/g, "\n")
      .split("\n");

    const output = [];

    let fence = null;
    let rawTag = null;
    let frontMatter = false;
    let listOpen = false;
    let paragraphOpen = false;

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];

      if (index === 0 && line.trim() === "---") {
        frontMatter = true;
        output.push(line);
        continue;
      }

      if (frontMatter) {
        output.push(line);

        if (line.trim() === "---") {
          frontMatter = false;
        }

        continue;
      }

      if (fence) {
        output.push(line);

        if (isFenceClose(line, fence)) {
          fence = null;
        }

        continue;
      }

      if (rawTag) {
        output.push(line);

        const closePattern = new RegExp(
          "</" + rawTag + "\\s*>",
          "i"
        );

        if (closePattern.test(line)) {
          rawTag = null;
        }

        continue;
      }

      const openingFence = matchFence(line);

      if (openingFence) {
        output.push(line);
        fence = openingFence;
        paragraphOpen = false;
        continue;
      }

      const rawOpening = line.match(
        /^\s*<(pre|script|style|textarea)\b[^>]*>/i
      );

      if (rawOpening) {
        output.push(line);

        const sameLineClose = new RegExp(
          "</" + rawOpening[1] + "\\s*>",
          "i"
        );

        if (!sameLineClose.test(line)) {
          rawTag = rawOpening[1];
        }

        paragraphOpen = false;
        continue;
      }

      if (!line.trim()) {
        output.push(line);
        paragraphOpen = false;
        continue;
      }

      if (parseListMarker(line)) {
        output.push(line);
        listOpen = true;
        paragraphOpen = false;
        continue;
      }

      const previous = index > 0 ? lines[index - 1] : "";
      const hardBreak = /(?: {2,}|\\)$/.test(previous);
      const indent = leadingSpaces(line);
      const afterBlank = index > 0 && !lines[index - 1].trim();
      const blockStart = isPreviewBlockStart(line);
      const indentedCode = indent >= 4 && !listOpen;
      const tableContinuation =
        line.indexOf("|") !== -1 &&
        previous.indexOf("|") !== -1;

      if (afterBlank && indent === 0) {
        listOpen = false;
      }

      if (tableContinuation || blockStart || indentedCode) {
        output.push(line);
        paragraphOpen = false;

        if (indent === 0 && blockStart) {
          listOpen = false;
        }

        continue;
      }

      if (
        !hardBreak &&
        output.length &&
        output[output.length - 1].trim() !== "" &&
        (listOpen || paragraphOpen)
      ) {
        output[output.length - 1] =
          output[output.length - 1].replace(/[ \t]+$/, "") +
          " " +
          line.trim();

        continue;
      }

      output.push(line);
      paragraphOpen = true;
    }

    return output.join("\n");
  }

  /* ---------------------------------------------------------------
   * Markdown list correction
   * --------------------------------------------------------------- */

  function normalizeMarkdownLists(text, indentSize) {
    const source = String(text);
    const trimmed = source.trim();

    if (
      trimmed.length > 1 &&
      (
        (
          trimmed.charAt(0) === "{" &&
          trimmed.charAt(trimmed.length - 1) === "}"
        ) ||
        (
          trimmed.charAt(0) === "[" &&
          trimmed.charAt(trimmed.length - 1) === "]"
        )
      )
    ) {
      try {
        JSON.parse(trimmed);
        return source;
      } catch (ignore) {
        /* Continue as Markdown. */
      }
    }

    const lines = source.split("\n");
    const output = [];
    const frontMatterEnd = findFrontMatterEnd(lines);

    let index = 0;

    if (frontMatterEnd >= 0) {
      for (let i = 0; i <= frontMatterEnd; i += 1) {
        output.push(lines[i]);
      }

      index = frontMatterEnd + 1;
    }

    while (index < lines.length) {
      const fence = matchFence(lines[index]);

      if (fence) {
        index = copyFencedBlock(lines, index, output);
        continue;
      }

      const marker = parseListMarker(lines[index]);
      const canStartList =
        marker &&
        marker.indent <= 3 &&
        (
          marker.indent === 0 ||
          index === 0 ||
          lines[index - 1].trim() === ""
        );

      if (canStartList) {
        const collected = collectListBlock(lines, index);
        const rendered = renderListBlock(
          collected.lines,
          normalizeIndent(indentSize)
        );

        for (let i = 0; i < rendered.length; i += 1) {
          output.push(rendered[i]);
        }

        index = collected.end;
        continue;
      }

      output.push(lines[index]);
      index += 1;
    }

    return output.join("\n");
  }

  function findFrontMatterEnd(lines) {
    if (!lines.length || lines[0].trim() !== "---") {
      return -1;
    }

    for (let index = 1; index < lines.length; index += 1) {
      if (lines[index].trim() === "---") {
        return index;
      }
    }

    return -1;
  }

  function copyFencedBlock(lines, start, output) {
    const fence = matchFence(lines[start]);
    let index = start + 1;

    while (index < lines.length) {
      if (isFenceClose(lines[index], fence)) {
        index += 1;
        break;
      }

      index += 1;
    }

    for (let i = start; i < index; i += 1) {
      output.push(lines[i]);
    }

    return index;
  }

  function collectListBlock(lines, start) {
    const block = [];

    let index = start;
    let fence = null;

    while (index < lines.length) {
      const line = lines[index];

      if (fence) {
        block.push(line);

        if (isFenceClose(line, fence)) {
          fence = null;
        }

        index += 1;
        continue;
      }

      const openingFence = matchFence(line);

      if (
        openingFence &&
        block.length &&
        leadingSpaces(line) > 0
      ) {
        block.push(line);
        fence = openingFence;
        index += 1;
        continue;
      }

      if (parseListMarker(line)) {
        block.push(line);
        index += 1;
        continue;
      }

      if (!line.trim()) {
        let next = index;

        while (
          next < lines.length &&
          !lines[next].trim()
        ) {
          next += 1;
        }

        if (
          next < lines.length &&
          (
            parseListMarker(lines[next]) ||
            leadingSpaces(lines[next]) > 0
          )
        ) {
          while (index < next) {
            block.push(lines[index]);
            index += 1;
          }

          continue;
        }

        break;
      }

      if (leadingSpaces(line) > 0) {
        block.push(line);
        index += 1;
        continue;
      }

      const previous = block[block.length - 1];

      if (
        previous &&
        previous.trim() &&
        !isPreviewBlockStart(line)
      ) {
        block.push(line);
        index += 1;
        continue;
      }

      break;
    }

    return {
      lines: block,
      end: index
    };
  }

  function parseListItems(block) {
    const root = {
      children: [],
      parts: [],
      level: -1
    };

    const stack = [];

    let current = null;
    let fence = null;
    let fenceOwner = null;

    for (let index = 0; index < block.length; index += 1) {
      const raw = block[index];

      if (fence) {
        if (fenceOwner) {
          addRawLine(
            fenceOwner,
            stripIndent(raw, fenceOwner.contentIndent)
          );
        }

        if (isFenceClose(raw, fence)) {
          fence = null;
          fenceOwner = null;
        }

        continue;
      }

      const openingFence = matchFence(raw);

      if (
        openingFence &&
        current &&
        leadingSpaces(raw) > 0
      ) {
        const owner = findOwner(
          stack,
          current,
          leadingSpaces(raw)
        );

        addRawLine(
          owner,
          stripIndent(raw, owner.contentIndent)
        );

        fence = openingFence;
        fenceOwner = owner;
        continue;
      }

      const marker = parseListMarker(raw);

      if (marker) {
        let level;
        let parent;

        if (!stack.length) {
          level = 0;
          parent = root;

          stack.push({
            indent: marker.indent,
            level: 0,
            item: null,
            contentIndent: marker.contentIndent
          });
        } else {
          while (
            stack.length &&
            marker.indent < stack[stack.length - 1].indent
          ) {
            stack.pop();
          }

          if (!stack.length) {
            level = 0;
            parent = root;

            stack.push({
              indent: marker.indent,
              level: 0,
              item: null,
              contentIndent: marker.contentIndent
            });
          } else if (
            marker.indent > stack[stack.length - 1].indent
          ) {
            level = stack[stack.length - 1].level + 1;
            parent = stack[stack.length - 1].item || root;

            stack.push({
              indent: marker.indent,
              level: level,
              item: null,
              contentIndent: marker.contentIndent
            });
          } else {
            level = stack[stack.length - 1].level;

            if (level === 0) {
              parent = root;
            } else {
              parent = stack[stack.length - 2]
                ? stack[stack.length - 2].item
                : root;
            }
          }
        }

        const item = {
          marker: marker.marker,
          level: level,
          parts: [],
          children: [],
          contentIndent: marker.contentIndent
        };

        parent.children.push(item);

        stack[stack.length - 1].item = item;
        stack[stack.length - 1].contentIndent =
          marker.contentIndent;

        current = item;

        if (marker.content.trim()) {
          appendText(item, marker.content.trim());
        }

        continue;
      }

      if (!current) {
        continue;
      }

      if (!raw.trim()) {
        const blankOwner = findOwner(
          stack,
          current,
          leadingSpaces(raw)
        );

        addBlank(blankOwner);
        continue;
      }

      const indent = leadingSpaces(raw);
      const owner = findOwner(stack, current, indent);

      if (isRawListLine(raw, owner, indent)) {
        addRawLine(
          owner,
          stripIndent(raw, owner.contentIndent)
        );
      } else {
        appendText(owner, raw.trim());
      }
    }

    return root.children;
  }

  function findOwner(stack, current, indent) {
    for (let index = stack.length - 1; index >= 0; index -= 1) {
      const entry = stack[index];

      if (
        entry.item &&
        indent >= entry.contentIndent
      ) {
        return entry.item;
      }
    }

    return current;
  }

  function isRawListLine(raw, owner, indent) {
    if (indent < owner.contentIndent) {
      return false;
    }

    const text = raw.trim();

    return (
      /^<\/?[A-Za-z][^>]*>/.test(text) ||
      /^(?:\{%|\{\{)/.test(text) ||
      /^>/.test(text)
    );
  }

  function appendText(item, text) {
    if (!text) {
      return;
    }

    const last = item.parts[item.parts.length - 1];

    if (last && last.type === "text") {
      last.text += " " + text;
    } else {
      item.parts.push({
        type: "text",
        text: text
      });
    }
  }

  function addRawLine(item, line) {
    const last = item.parts[item.parts.length - 1];

    if (last && last.type === "raw") {
      last.lines.push(line);
    } else {
      item.parts.push({
        type: "raw",
        lines: [line]
      });
    }
  }

  function addBlank(item) {
    if (!item.parts.length) {
      return;
    }

    const last = item.parts[item.parts.length - 1];

    if (last.type !== "blank") {
      item.parts.push({ type: "blank" });
    }
  }

  function renderListBlock(block, indentSize) {
    const firstMarker = block.length
      ? parseListMarker(block[0])
      : null;

    const baseIndent = firstMarker
      ? firstMarker.indent
      : 0;

    const items = parseListItems(block);
    const output = [];

    renderListItems(
      items,
      baseIndent,
      indentSize,
      output
    );

    return output;
  }

  function renderListItems(
    items,
    baseIndent,
    indentSize,
    output
  ) {
    items.forEach(function (item) {
      const base = " ".repeat(
        baseIndent + item.level * indentSize
      );

      const marker = formatListMarker(
        item.marker,
        indentSize
      );

      const firstPrefix = base + marker;
      const restPrefix =
        base + " ".repeat(marker.length);

      let markerPending = true;

      item.parts.forEach(function (part) {
        if (part.type === "blank") {
          if (
            output.length &&
            output[output.length - 1] !== ""
          ) {
            output.push("");
          }

          return;
        }

        if (part.type === "text") {
          const width = Math.max(
            20,
            80 - firstPrefix.length
          );

          const wrapped = wrapText(part.text, width);

          wrapped.forEach(function (line) {
            output.push(
              markerPending
                ? firstPrefix + line
                : restPrefix + line
            );

            markerPending = false;
          });

          return;
        }

        if (markerPending) {
          output.push(
            firstPrefix.replace(/\s+$/, "")
          );

          markerPending = false;
        }

        part.lines.forEach(function (line) {
          output.push(
            line ? restPrefix + line : ""
          );
        });
      });

      if (markerPending) {
        output.push(
          firstPrefix.replace(/\s+$/, "")
        );
      }

      if (item.children.length) {
        renderListItems(
          item.children,
          baseIndent,
          indentSize,
          output
        );
      }
    });
  }

  function formatListMarker(marker, indentSize) {
    if (/^\d/.test(marker)) {
      return (
        marker +
        " ".repeat(
          Math.max(1, indentSize - marker.length)
        )
      );
    }

    return (
      "-" +
      " ".repeat(Math.max(1, indentSize - 1))
    );
  }

  function tokenizeForWrap(text) {
    const tokens = [];
    const pattern =
      /!?\[[^\]]*\]\([^)]*\)|`[^`]*`|\*\*[^*]+\*\*|__[^_]+__|<[^>]+>|https?:\/\/\S+|\S+/g;

    let match;

    while ((match = pattern.exec(text)) !== null) {
      tokens.push(match[0]);
    }

    return tokens;
  }

  function wrapText(text, width) {
    const words = tokenizeForWrap(String(text).trim());

    if (!words.length) {
      return [];
    }

    const lines = [];
    let line = words[0];

    for (let index = 1; index < words.length; index += 1) {
      const word = words[index];

      if (line.length + 1 + word.length <= width) {
        line += " " + word;
      } else {
        lines.push(line);
        line = word;
      }
    }

    lines.push(line);

    return lines;
  }

  /* ---------------------------------------------------------------
   * Shared lexical helpers
   * --------------------------------------------------------------- */

  function leadingSpaces(line) {
    let width = 0;

    for (let index = 0; index < line.length; index += 1) {
      const character = line.charAt(index);

      if (character === " ") {
        width += 1;
      } else if (character === "\t") {
        width += 4 - (width % 4);
      } else {
        break;
      }
    }

    return width;
  }

  function stripIndent(line, amount) {
    let index = 0;
    let width = 0;
    let remaining = amount;

    while (index < line.length && remaining > 0) {
      const character = line.charAt(index);

      if (character === " ") {
        width += 1;
        remaining -= 1;
        index += 1;
      } else if (character === "\t") {
        const tabWidth = 4 - (width % 4);

        width += tabWidth;
        remaining -= tabWidth;
        index += 1;
      } else {
        break;
      }
    }

    return line.slice(index);
  }

  function parseListMarker(line) {
    const match = line.match(
      /^([ \t]*)([-+*]|\d+[.)])([ \t]+)(.*)$/
    );

    if (!match) {
      return null;
    }

    const indent = leadingSpaces(match[1]);
    const gap = leadingSpaces(match[3]);

    return {
      indent: indent,
      marker: match[2],
      content: match[4],
      contentIndent:
        indent + match[2].length + gap
    };
  }

  function matchFence(line) {
    const match = line.match(
      /^[ \t]*(`{3,}|~{3,})(.*)$/
    );

    if (!match) {
      return null;
    }

    return {
      character: match[1].charAt(0),
      length: match[1].length
    };
  }

  function isFenceClose(line, fence) {
    if (!fence) {
      return false;
    }

    const match = line.match(
      /^[ \t]*(`{3,}|~{3,})[ \t]*$/
    );

    return Boolean(
      match &&
      match[1].charAt(0) === fence.character &&
      match[1].length >= fence.length
    );
  }

  function isPreviewBlockStart(line) {
    const text = line.trim();

    if (!text) {
      return false;
    }

    return (
      /^(?:#{1,6}(?:\s|$)|>|`{3,}|~{3,}|<\/?[A-Za-z][^>]*>|\{%|\{\{|\[[^\]]+\]:)/.test(text) ||
      /^(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(text) ||
      /^\|/.test(text) ||
      /^(?:=+|-+)\s*$/.test(text)
    );
  }

  boot();
})();