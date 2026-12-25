(() => {
  "use strict";

  const STORAGE_KEY = "offline-markdown-editor-v5";
  const WRAP_KEY = "offline-markdown-wrap80-v1";
  const MAX_FILE_SIZE = 5 * 1024 * 1024;

  const $ = id => document.getElementById(id);

  const editor = $("editor");
  const preview = $("preview");
  const statusElement = $("status");
  const statsElement = $("stats");
  const fileInput = $("fileInput");

  if (!editor || !preview) {
    if (statusElement) {
      statusElement.textContent =
        "Editor startup failed: required editor elements are missing.";
      statusElement.dataset.state = "error";
    }
    return;
  }

  let documentName = "document";
  let draftTimer = 0;

  function setStatus(message, state = "") {
    if (!statusElement) return;

    statusElement.textContent = message;

    if (state) {
      statusElement.dataset.state = state;
    } else {
      delete statusElement.dataset.state;
    }
  }

  function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
  }

  function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, character => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[character]);
  }

  function getWrapControl() {
    return $("wrap80") || $("wrapToggle") || null;
  }

  function isWrap80Enabled() {
    const control = getWrapControl();
    return Boolean(control && control.checked);
  }

  function applyWrapPreference() {
    const enabled = isWrap80Enabled();

    editor.wrap = enabled ? "soft" : "off";
    editor.classList.toggle("wrap-80", enabled);

    editor
      .closest(".editor-stage")
      ?.classList.toggle("wrap-80", enabled);
  }

  function restoreWrapPreference() {
    const control = getWrapControl();

    if (control) {
      try {
        const saved = localStorage.getItem(WRAP_KEY);

        if (saved !== null) {
          control.checked = saved === "true";
        }
      } catch {
        // Storage may be unavailable for local files or private windows.
      }
    }

    applyWrapPreference();
  }

  function updateStats() {
    if (!statsElement) return;

    const text = editor.value;
    const trimmed = text.trim();
    const words = trimmed ? trimmed.split(/\s+/u).length : 0;
    const lines = text.split("\n").length;

    statsElement.textContent =
      `${words.toLocaleString()} words · ` +
      `${text.length.toLocaleString()} characters · ` +
      `${lines.toLocaleString()} lines`;
  }

  function renderPreview() {
    try {
      if (
        !window.MarkdownPreview ||
        typeof window.MarkdownPreview.render !== "function"
      ) {
        throw new Error(
          "markdown.js did not load or did not expose " +
          "MarkdownPreview.render()."
        );
      }

      const rendered = window.MarkdownPreview.render(editor.value, {
        allowHtml: true,
        sanitize: true,
        wrap80: isWrap80Enabled()
      });

      if (typeof rendered !== "string") {
        throw new Error(
          "The Markdown renderer returned an invalid result."
        );
      }

      preview.innerHTML = rendered;
    } catch (error) {
      const message = document.createElement("p");

      message.className = "preview-error";
      message.style.color = "var(--danger, #cf222e)";
      message.textContent =
        `Preview could not be rendered: ${errorMessage(error)}`;

      preview.replaceChildren(message);
    }

    updateStats();
  }

  function saveDraftNow() {
    try {
      localStorage.setItem(STORAGE_KEY, editor.value);
    } catch {
      // Continue editing even when local storage is unavailable.
    }
  }

  function queueDraftSave() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraftNow, 200);
  }

  function refresh() {
    renderPreview();
    queueDraftSave();
  }

  function clampPosition(position) {
    return Math.max(
      0,
      Math.min(editor.value.length, Number(position) || 0)
    );
  }

  function selectRange(start, end = start) {
    const from = clampPosition(start);
    const to = Math.max(from, clampPosition(end));

    editor.focus();
    editor.setSelectionRange(from, to);
  }

  function getText() {
    return editor.value;
  }

  function getSelection() {
    const start = editor.selectionStart;
    const end = editor.selectionEnd;

    return {
      start,
      end,
      from: start,
      to: end,
      text: editor.value.slice(start, end)
    };
  }

  function setText(text, caret) {
    editor.value = String(text ?? "");
    refresh();

    if (Number.isFinite(caret)) {
      selectRange(caret, caret);
    }
  }

  function replaceRange(start, end, text, caret) {
    const value = editor.value;
    const from = clampPosition(start);
    const to = Math.max(from, clampPosition(end));
    const replacement = String(text ?? "");

    editor.value =
      value.slice(0, from) +
      replacement +
      value.slice(to);

    refresh();

    const nextCaret = Number.isFinite(caret)
      ? caret
      : from + replacement.length;

    selectRange(nextCaret, nextCaret);
  }

  function wrapSelection(before, after, placeholder) {
    const value = editor.value;
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    const selected = value.slice(start, end) || placeholder;
    const replacement = before + selected + after;

    editor.value =
      value.slice(0, start) +
      replacement +
      value.slice(end);

    refresh();

    const contentStart = start + before.length;

    selectRange(
      contentStart,
      contentStart + selected.length
    );
  }

  function transformSelectedLines(transform, placeholder) {
    const value = editor.value;
    const selectionStart = editor.selectionStart;
    const selectionEnd = editor.selectionEnd;

    const lineStart = selectionStart === 0
      ? 0
      : value.lastIndexOf("\n", selectionStart - 1) + 1;

    let lineEnd = value.indexOf("\n", selectionEnd);

    if (lineEnd === -1) {
      lineEnd = value.length;
    }

    const source =
      value.slice(lineStart, lineEnd) || placeholder;

    const transformed = source
      .split("\n")
      .map(transform)
      .join("\n");

    editor.value =
      value.slice(0, lineStart) +
      transformed +
      value.slice(lineEnd);

    refresh();
    selectRange(lineStart, lineStart + transformed.length);
  }

  function insertBlock(block) {
    const value = editor.value;
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    const before = value.slice(0, start);
    const after = value.slice(end);

    const leading =
      start === 0 || before.endsWith("\n\n")
        ? ""
        : before.endsWith("\n")
          ? "\n"
          : "\n\n";

    const trailing =
      end === value.length || after.startsWith("\n\n")
        ? ""
        : after.startsWith("\n")
          ? "\n"
          : "\n\n";

    const insertion = leading + block + trailing;

    editor.value = before + insertion + after;

    refresh();

    const caret = start + leading.length + block.length;
    selectRange(caret, caret);
  }

  const commands = {
    bold: () => {
      wrapSelection("**", "**", "bold text");
    },

    italic: () => {
      wrapSelection("*", "*", "italic text");
    },

    strike: () => {
      wrapSelection("~~", "~~", "strikethrough text");
    },

    h1: () => {
      transformSelectedLines(
        line => "# " + line.replace(/^#{1,6}\s+/, ""),
        "Heading 1"
      );
    },

    h2: () => {
      transformSelectedLines(
        line => "## " + line.replace(/^#{1,6}\s+/, ""),
        "Heading 2"
      );
    },

    h3: () => {
      transformSelectedLines(
        line => "### " + line.replace(/^#{1,6}\s+/, ""),
        "Heading 3"
      );
    },

    code: () => {
      wrapSelection("`", "`", "code");
    },

    codeBlock: () => {
      insertBlock("```text\ncode\n```");
    },

    link: () => {
      wrapSelection(
        "[",
        "](https://example.com)",
        "link text"
      );
    },

    ul: () => {
      transformSelectedLines(
        line => "- " + line.replace(/^[-*+]\s+/, ""),
        "List item"
      );
    },

    ol: () => {
      let number = 0;

      transformSelectedLines(line => {
        number++;
        return `${number}. ` + line.replace(/^\d+\.\s+/, "");
      }, "List item");
    },

    quote: () => {
      transformSelectedLines(
        line => "> " + line.replace(/^>\s?/, ""),
        "Quote"
      );
    },

    hr: () => {
      insertBlock("---");
    },

    table: () => {
      insertBlock(
        "| Column 1 | Column 2 |\n" +
        "| --- | --- |\n" +
        "| Value 1 | Value 2 |"
      );
    },

    figure: () => {
      insertBlock(
        "<figure>\n" +
        '  <img src="https://example.com/image.png" ' +
        'alt="Description">\n' +
        "  <figcaption>Figure caption</figcaption>\n" +
        "</figure>"
      );
    },

    image: () => {
      insertBlock(
        "![Description](https://example.com/image.png)"
      );
    },

    if: () => {
      insertBlock(
        "{{#if condition}}\n" +
        "  Content\n" +
        "{{/if}}"
      );
    },

    each: () => {
      insertBlock(
        "{{#each items}}\n" +
        "  {{this}}\n" +
        "{{/each}}"
      );
    },

    variable: () => {
      wrapSelection("{{", "}}", "variable");
    }
  };

  function safeFileBase() {
    return (
      (documentName || "document")
        .replace(/\.[^.]+$/, "")
        .replace(/[\\/:*?"<>|]+/g, "-")
        .trim() || "document"
    );
  }

  function downloadFile(content, type, filename) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = filename;

    document.body.append(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function newDocument() {
    if (
      editor.value &&
      !window.confirm(
        "Replace the current document with a new empty document?"
      )
    ) {
      return;
    }

    documentName = "document";
    setText("", 0);
    saveDraftNow();
    setStatus("New document created.", "success");
  }

  function openDocument() {
    fileInput?.click();
  }

  function saveMarkdown() {
    downloadFile(
      editor.value,
      "text/markdown;charset=utf-8",
      `${safeFileBase()}.md`
    );

    saveDraftNow();
    setStatus("Markdown file saved.", "success");
  }

  function exportHTML() {
    try {
      if (
        !window.MarkdownPreview ||
        typeof window.MarkdownPreview.render !== "function"
      ) {
        throw new Error(
          "MarkdownPreview.render() is unavailable."
        );
      }

      const body = window.MarkdownPreview.render(editor.value, {
        allowHtml: true,
        sanitize: true,
        wrap80: isWrap80Enabled()
      });

      const documentHTML =
        "<!doctype html>\n" +
        '<html lang="en">\n' +
        "<head>\n" +
        '  <meta charset="utf-8">\n' +
        '  <meta name="viewport" ' +
        'content="width=device-width, initial-scale=1">\n' +
        `  <title>${escapeHTML(safeFileBase())}</title>\n` +
        "</head>\n" +
        "<body>\n" +
        body + "\n" +
        "</body>\n" +
        "</html>\n";

      downloadFile(
        documentHTML,
        "text/html;charset=utf-8",
        `${safeFileBase()}.html`
      );

      setStatus("HTML exported.", "success");
    } catch (error) {
      setStatus(
        `HTML export failed: ${errorMessage(error)}`,
        "error"
      );
    }
  }

  function fallbackCopy(text) {
    const temporary = document.createElement("textarea");

    temporary.value = text;
    temporary.style.position = "fixed";
    temporary.style.opacity = "0";
    temporary.style.pointerEvents = "none";

    document.body.append(temporary);
    temporary.select();

    const copied = document.execCommand("copy");

    temporary.remove();

    if (!copied) {
      throw new Error(
        "The browser rejected the copy operation."
      );
    }
  }

  async function copyMarkdown() {
    try {
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(editor.value);
        } catch {
          fallbackCopy(editor.value);
        }
      } else {
        fallbackCopy(editor.value);
      }

      setStatus(
        "Markdown copied to the clipboard.",
        "success"
      );
    } catch (error) {
      setStatus(
        `Copy failed: ${errorMessage(error)}`,
        "error"
      );
    }
  }

  const actions = {
    new: newDocument,
    open: openDocument,
    save: saveMarkdown,
    export: exportHTML,
    copy: copyMarkdown
  };

  fileInput?.addEventListener("change", async () => {
    const file = fileInput.files?.[0];

    if (!file) return;

    if (file.size > MAX_FILE_SIZE) {
      setStatus(
        "The file is larger than the 5 MB limit.",
        "error"
      );
      fileInput.value = "";
      return;
    }

    try {
      const text = await file.text();

      documentName =
        file.name.replace(/\.[^.]+$/, "") || "document";

      setText(text, 0);
      setStatus(`Opened ${file.name}.`, "success");
    } catch (error) {
      setStatus(
        `Could not open the file: ${errorMessage(error)}`,
        "error"
      );
    }

    fileInput.value = "";
  });

  editor.addEventListener("input", refresh);

  document.addEventListener("click", event => {
    const button = event.target.closest?.("button");

    if (!button) return;

    const action = button.dataset.action;
    const command = button.dataset.command;

    if (
      action &&
      Object.prototype.hasOwnProperty.call(actions, action)
    ) {
      event.preventDefault();
      actions[action]();
      return;
    }

    if (
      command &&
      Object.prototype.hasOwnProperty.call(commands, command)
    ) {
      event.preventDefault();
      commands[command]();
    }
  });

  document.addEventListener("keydown", event => {
    if (
      !(event.ctrlKey || event.metaKey) ||
      event.altKey
    ) {
      return;
    }

    const key = event.key.toLowerCase();

    if (key === "s") {
      event.preventDefault();
      saveMarkdown();
      return;
    }

    if (document.activeElement !== editor) {
      return;
    }

    if (key === "b") {
      event.preventDefault();
      commands.bold();
    } else if (key === "i") {
      event.preventDefault();
      commands.italic();
    } else if (key === "k") {
      event.preventDefault();
      commands.link();
    }
  });

  const wrapControl = getWrapControl();

  wrapControl?.addEventListener("change", () => {
    applyWrapPreference();

    try {
      localStorage.setItem(
        WRAP_KEY,
        String(isWrap80Enabled())
      );
    } catch {
      // Ignore unavailable storage.
    }

    refresh();
    window.dispatchEvent(new Event("resize"));
  });

  window.addEventListener("beforeunload", saveDraftNow);

  window.MarkdownEditor = {
    getText,
    getSelection,
    setText,
    replaceRange,
    select: selectRange,
    refresh
  };

  let restoredDraft = false;

  try {
    const draft = localStorage.getItem(STORAGE_KEY);

    if (draft !== null) {
      editor.value = draft;
      restoredDraft = true;
    }
  } catch {
    // Start with an empty editor if storage is unavailable.
  }

  restoreWrapPreference();
  refresh();

  setStatus(
    restoredDraft ? "Local draft restored." : "Ready.",
    restoredDraft ? "success" : ""
  );

  /*
   * Load the separate formatting module. Keeping the loader here means
   * index.html does not need another script tag.
   */
  function loadFormatterModule() {
    if (
      window.MarkdownFormatter ||
      window.__markdownFormatterRequested
    ) {
      return;
    }

    const currentScript = document.currentScript;

    if (!currentScript || !currentScript.src) {
      return;
    }

    window.__markdownFormatterRequested = true;

    const script = document.createElement("script");

    script.src = new URL(
      "formatter.js",
      currentScript.src
    ).href;
    script.async = false;
    script.dataset.markdownFormatter = "true";

    script.addEventListener("error", () => {
      setStatus(
        `Could not load: ${script.src}`,
        "error"
      );
    });

    document.head.appendChild(script);
  }

  loadFormatterModule();
})();