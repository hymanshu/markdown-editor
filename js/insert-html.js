/* Load autocomplete and report loading failures visibly. */
(function loadAutocompleteModule() {
  if (window.EditorAutocomplete || window.__offlineAutocompleteRequested) return;

  let source = document.currentScript && document.currentScript.src;

  if (!source) {
    const scriptTag = Array.from(document.scripts).find(item =>
      /\/insert-html\.js(?:[?#].*)?$/i.test(item.src)
    );
    source = scriptTag && scriptTag.src;
  }

  if (!source) return;

  window.__offlineAutocompleteRequested = true;

  const script = document.createElement("script");
  script.src = new URL("autocomplete.js", source).href;
  script.async = false;
  script.dataset.offlineAutocomplete = "true";

  script.addEventListener("error", () => {
    const message = "Autocomplete failed to load: " + script.src;
    console.error(message);

    const status = document.getElementById("status");
    if (status) status.textContent = message;
  });

  document.head.appendChild(script);
})();

(() => {
  "use strict";

  const TOOLBAR_STATE_KEY = "offline-markdown-html-toolbar-open-v1";

  let editor = null;
  let dialog = null;
  let form = null;
  let customButton = null;

  const ui = {};
  const savedSelection = {
    start: 0,
    end: 0,
    valid: false
  };

  function byId(id) {
    return document.getElementById(id);
  }

  function valueOf(control, fallback = "") {
    return control ? control.value : fallback;
  }

  function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, character => {
      return {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      }[character];
    });
  }

  function clamp(value, minimum, maximum, fallback) {
    const number = Number.parseInt(value, 10);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(maximum, Math.max(minimum, number));
  }

  function setStatus(message) {
    const status = byId("status");
    if (status) status.textContent = message;
  }

  function saveSelection() {
    if (!editor) return;

    if (document.activeElement === editor || !savedSelection.valid) {
      savedSelection.start = editor.selectionStart;
      savedSelection.end = editor.selectionEnd;
      savedSelection.valid = true;
    }
  }

  function getInsertionRange() {
    if (!editor) return { start: 0, end: 0 };

    if (document.activeElement === editor || !savedSelection.valid) {
      return {
        start: editor.selectionStart,
        end: editor.selectionEnd
      };
    }

    const length = editor.value.length;

    return {
      start: Math.min(savedSelection.start, length),
      end: Math.min(savedSelection.end, length)
    };
  }

  function dispatchEditorChange(source) {
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    editor.dispatchEvent(
      new CustomEvent("editor:change", {
        bubbles: true,
        detail: { source }
      })
    );
  }

  function insertAtRange(range, snippet, selectStartOffset, selectEndOffset) {
    if (!editor || typeof snippet !== "string") return false;

    editor.focus({ preventScroll: true });
    editor.setRangeText(snippet, range.start, range.end, "end");

    const endOfInsertion = range.start + snippet.length;
    let selectionStart = endOfInsertion;
    let selectionEnd = endOfInsertion;

    if (
      Number.isFinite(selectStartOffset) &&
      Number.isFinite(selectEndOffset)
    ) {
      selectionStart = range.start + Math.max(0, selectStartOffset);
      selectionEnd =
        range.start + Math.max(selectStartOffset, selectEndOffset);
    }

    editor.selectionStart = Math.min(selectionStart, editor.value.length);
    editor.selectionEnd = Math.min(selectionEnd, editor.value.length);

    savedSelection.start = editor.selectionStart;
    savedSelection.end = editor.selectionEnd;
    savedSelection.valid = true;

    dispatchEditorChange("html-insert");
    return true;
  }

  function insertSnippet(snippet, textToSelect = "") {
    if (typeof snippet !== "string" || !snippet) return false;

    const range = getInsertionRange();
    let selectStart;
    let selectEnd;

    if (textToSelect) {
      const index = snippet.indexOf(textToSelect);

      if (index !== -1) {
        selectStart = index;
        selectEnd = index + textToSelect.length;
      }
    }

    return insertAtRange(range, snippet, selectStart, selectEnd);
  }

  function wrapSelection(tagName, placeholder) {
    const range = getInsertionRange();
    const selected = editor.value.slice(range.start, range.end);
    const content = selected || placeholder;
    const opening = `<${tagName}>`;
    const closing = `</${tagName}>`;

    insertAtRange(
      range,
      opening + content + closing,
      opening.length,
      opening.length + content.length
    );
  }

  function insertList(tagName) {
    const range = getInsertionRange();
    const selected = editor.value.slice(range.start, range.end);
    const selectedLines = selected
      ? selected.split(/\r?\n/).filter(line => line.trim())
      : [];

    const items = selectedLines.length
      ? selectedLines
      : ["List item", "List item"];

    const snippet =
      `<${tagName}>\n` +
      items.map(item => `  <li>${item.trim()}</li>`).join("\n") +
      `\n</${tagName}>`;

    const firstText = items[0].trim();
    const firstIndex = snippet.indexOf(firstText);

    insertAtRange(
      range,
      snippet,
      firstIndex,
      firstIndex + firstText.length
    );
  }

  function insertCommonElement(type) {
    let snippet = "";
    let select = "";

    switch (type) {
      case "b":
        wrapSelection("b", "bold text");
        return;

      case "i":
        wrapSelection("i", "italic text");
        return;

      case "a": {
        const range = getInsertionRange();
        const selected = editor.value.slice(range.start, range.end);
        const text = selected || "link text";
        const prefix = '<a href="https://example.com">';

        insertAtRange(
          range,
          `${prefix}${text}</a>`,
          prefix.length,
          prefix.length + text.length
        );
        return;
      }

      case "ul":
        insertList("ul");
        return;

      case "ol":
        insertList("ol");
        return;

      case "table":
        snippet = [
          "<table>",
          "  <thead>",
          "    <tr>",
          "      <th>Heading 1</th>",
          "      <th>Heading 2</th>",
          "    </tr>",
          "  </thead>",
          "  <tbody>",
          "    <tr>",
          "      <td>Cell</td>",
          "      <td>Cell</td>",
          "    </tr>",
          "  </tbody>",
          "</table>"
        ].join("\n");
        select = "Heading 1";
        break;

      case "figure":
        snippet = [
          "<figure>",
          '  <img src="image.png" alt="Description">',
          "  <figcaption>Caption</figcaption>",
          "</figure>"
        ].join("\n");
        select = "image.png";
        break;

      case "img":
        snippet = '<img src="image.png" alt="Description">';
        select = "image.png";
        break;

      case "tr":
        snippet = [
          "<tr>",
          "  <td>Cell</td>",
          "  <td>Cell</td>",
          "</tr>"
        ].join("\n");
        select = "Cell";
        break;

      case "td":
        snippet = "<td>Cell</td>";
        select = "Cell";
        break;

      default:
        openDialog(type);
        return;
    }

    insertSnippet(snippet, select);
  }

  function buildToolbar() {
    const oldCustomButton = byId("insertHtmlBtn");
    if (!oldCustomButton || !oldCustomButton.parentElement) return;

    const host = oldCustomButton.parentElement;
    host.classList.add("html-tools-host");

    let details = host.parentElement;

    if (
      !details ||
      details.tagName !== "DETAILS" ||
      !details.classList.contains("html-tools-details")
    ) {
      details = document.createElement("details");
      details.className = "html-tools-details";
      details.id = "htmlInsertTools";

      const summary = document.createElement("summary");
      summary.textContent = "Insert HTML";

      host.parentNode.insertBefore(details, host);
      details.appendChild(summary);
      details.appendChild(host);
    }

    try {
      const saved = localStorage.getItem(TOOLBAR_STATE_KEY);
      if (saved !== null) details.open = saved === "1";
    } catch {
      // The toolbar works without localStorage.
    }

    details.addEventListener("toggle", () => {
      try {
        localStorage.setItem(
          TOOLBAR_STATE_KEY,
          details.open ? "1" : "0"
        );
      } catch {
        // Ignore storage failures.
      }
    });

    host.replaceChildren();

    const label = document.createElement("span");
    label.className = "html-tools-label";
    label.textContent = "HTML";
    host.appendChild(label);

    const definitions = [
      {
        type: "b",
        label: "b",
        title: "Insert <b>bold text</b>"
      },
      {
        type: "i",
        label: "i",
        title: "Insert <i>italic text</i>"
      },
      {
        type: "a",
        label: "a",
        title: "Insert a hyperlink"
      },
      {
        type: "ul",
        label: "ul",
        title: "Insert an unordered list"
      },
      {
        type: "ol",
        label: "ol",
        title: "Insert an ordered list"
      },
      {
        type: "table",
        id: "insertTableBtn",
        label: "table",
        title: "Insert a table"
      },
      {
        type: "figure",
        id: "insertFigureBtn",
        label: "fig",
        title: "Insert a <figure> element"
      },
      {
        type: "img",
        id: "insertImageBtn",
        label: "img",
        title: "Insert an image"
      },
      {
        type: "tr",
        label: "tr",
        title: "Insert a table row"
      },
      {
        type: "td",
        label: "td",
        title: "Insert a table cell"
      },
      {
        type: "custom",
        id: "insertHtmlBtn",
        label: "Insert HTML…",
        title: "Insert any custom HTML element",
        custom: true
      }
    ];

    for (const definition of definitions) {
      if (definition.type === "tr") {
        const separator = document.createElement("span");
        separator.className = "html-tools-separator";
        separator.setAttribute("aria-hidden", "true");
        host.appendChild(separator);
      }

      const button = document.createElement("button");
      button.type = "button";
      button.className = "html-tool-button";
      button.dataset.htmlInsert = definition.type;
      button.textContent = definition.label;
      button.title = definition.title;

      if (definition.id) button.id = definition.id;

      if (definition.custom) {
        button.classList.add("html-tool-custom");
        customButton = button;
      }

      host.appendChild(button);
    }

    const note = document.createElement("span");
    note.className = "html-tools-note";
    note.textContent =
      "Autocomplete: Ctrl+Space · ↑/↓ navigate · Tab/Enter insert · Esc close";
    host.appendChild(note);

    host.addEventListener("click", event => {
      const button = event.target.closest(
        "button[data-html-insert]"
      );

      if (!button || !host.contains(button)) return;

      const type = button.dataset.htmlInsert;

      if (type === "custom") {
        openDialog("custom");
      } else {
        insertCommonElement(type);
      }
    });
  }

  function bindDialogControls() {
    dialog = byId("insertHtmlDialog");
    form = byId("insertHtmlForm");

    if (!dialog || !form) return;

    ui.type = byId("htmlElementType");
    ui.content = byId("htmlContent");
    ui.contentLabel = byId("htmlContentLabel");
    ui.url = byId("htmlUrl");
    ui.alt = byId("htmlAlt");
    ui.className = byId("htmlClassName");
    ui.elementId = byId("htmlElementId");
    ui.custom = byId("customHtml");
    ui.rows = byId("htmlTableRows");
    ui.columns = byId("htmlTableColumns");

    ui.contentField = byId("htmlContentField");
    ui.urlField = byId("htmlUrlField");
    ui.altField = byId("htmlAltField");
    ui.classField = byId("htmlClassField");
    ui.idField = byId("htmlIdField");
    ui.customField = byId("htmlCustomField");
    ui.tableOptions = byId("htmlTableOptions");
    ui.preview = byId("htmlInsertPreview");

    if (ui.type) {
      ui.type.addEventListener("change", updateDialog);
    }

    const watched = [
      ui.content,
      ui.url,
      ui.alt,
      ui.className,
      ui.elementId,
      ui.custom,
      ui.rows,
      ui.columns
    ];

    for (const control of watched) {
      if (!control) continue;
      control.addEventListener("input", updateDialogPreview);
      control.addEventListener("change", updateDialogPreview);
    }

    form.addEventListener("submit", event => {
      event.preventDefault();

      const type = valueOf(ui.type, "p");
      const snippet = buildSnippet();

      if (type === "custom" && !snippet.trim()) {
        setStatus("Enter custom HTML before inserting.");
        if (ui.custom) ui.custom.focus();
        return;
      }

      const select = preferredDialogSelection(type);
      closeDialog();
      insertSnippet(snippet, select);
    });

    const cancel = byId("insertHtmlCancelBtn");

    if (cancel) {
      cancel.addEventListener("click", closeDialog);
    }

    dialog.addEventListener("click", event => {
      if (event.target === dialog) closeDialog();
    });

    updateDialog();
  }

  function setHidden(control, hidden) {
    if (control) control.hidden = hidden;
  }

  function setContentLabel(text) {
    if (!ui.contentLabel) return;

    const embeddedControl = ui.contentLabel.querySelector?.(
      "textarea, input"
    );

    if (!embeddedControl) {
      ui.contentLabel.textContent = text;
      return;
    }

    const textNode = Array.from(ui.contentLabel.childNodes).find(
      node => node.nodeType === Node.TEXT_NODE
    );

    if (textNode) {
      textNode.nodeValue = `${text} `;
    }
  }

  function updateDialog() {
    if (!ui.type) return;

    const type = ui.type.value;
    const custom = type === "custom";
    const voidElement = type === "br" || type === "hr";
    const table = type === "table";
    const list = type === "ul" || type === "ol";

    setHidden(
      ui.contentField,
      custom || voidElement || type === "img"
    );
    setHidden(
      ui.urlField,
      !["a", "img", "figure"].includes(type)
    );
    setHidden(
      ui.altField,
      !["img", "figure"].includes(type)
    );
    setHidden(ui.classField, custom);
    setHidden(ui.idField, custom);
    setHidden(ui.customField, !custom);
    setHidden(ui.tableOptions, !table);

    let label = "Content";

    if (table) label = "Caption (optional)";
    if (list) label = "List items — one per line";
    if (type === "a") label = "Link text";
    if (type === "figure") label = "Figure caption";
    if (type === "code" || type === "pre") label = "Code";
    if (type === "details") label = "Details content";

    setContentLabel(label);
    updateDialogPreview();
  }

  function attributeString() {
    let attributes = "";

    const className = valueOf(ui.className).trim();
    const id = valueOf(ui.elementId).trim();

    if (className) {
      attributes += ` class="${escapeHTML(className)}"`;
    }

    if (id) {
      attributes += ` id="${escapeHTML(id)}"`;
    }

    return attributes;
  }

  function buildSnippet() {
    if (!ui.type) return "";

    const type = ui.type.value;
    const rawContent = valueOf(ui.content);
    const content = rawContent.trim();
    const attributes = attributeString();

    if (type === "custom") {
      return valueOf(ui.custom);
    }

    if (type === "br" || type === "hr") {
      return `<${type}${attributes}>`;
    }

    if (type === "a") {
      const url =
        valueOf(ui.url).trim() || "https://example.com";
      const text = rawContent || "link text";

      return (
        `<a href="${escapeHTML(url)}"${attributes}>` +
        `${escapeHTML(text)}</a>`
      );
    }

    if (type === "img") {
      const url = valueOf(ui.url).trim() || "image.png";
      const alt = valueOf(ui.alt).trim() || "Description";

      return (
        `<img src="${escapeHTML(url)}" ` +
        `alt="${escapeHTML(alt)}"${attributes}>`
      );
    }

    if (type === "figure") {
      const url = valueOf(ui.url).trim() || "image.png";
      const alt = valueOf(ui.alt).trim() || "Description";
      const caption = rawContent || "Caption";

      return [
        `<figure${attributes}>`,
        `  <img src="${escapeHTML(url)}" alt="${escapeHTML(alt)}">`,
        `  <figcaption>${escapeHTML(caption)}</figcaption>`,
        "</figure>"
      ].join("\n");
    }

    if (type === "table") {
      const rows = clamp(valueOf(ui.rows), 1, 20, 2);
      const columns = clamp(valueOf(ui.columns), 1, 12, 2);
      const lines = [`<table${attributes}>`];

      if (content) {
        lines.push(
          `  <caption>${escapeHTML(rawContent)}</caption>`
        );
      }

      lines.push("  <thead>", "    <tr>");

      for (let column = 1; column <= columns; column += 1) {
        lines.push(`      <th>Heading ${column}</th>`);
      }

      lines.push("    </tr>", "  </thead>", "  <tbody>");

      for (let row = 1; row <= rows; row += 1) {
        lines.push("    <tr>");

        for (let column = 1; column <= columns; column += 1) {
          lines.push(
            `      <td>Cell ${row}-${column}</td>`
          );
        }

        lines.push("    </tr>");
      }

      lines.push("  </tbody>", "</table>");
      return lines.join("\n");
    }

    if (type === "ul" || type === "ol") {
      const lines = rawContent
        ? rawContent.split(/\r?\n/).filter(line => line.trim())
        : ["List item", "List item"];

      return [
        `<${type}${attributes}>`,
        ...lines.map(
          line => `  <li>${escapeHTML(line.trim())}</li>`
        ),
        `</${type}>`
      ].join("\n");
    }

    if (type === "li") {
      return (
        `<li${attributes}>` +
        `${escapeHTML(rawContent || "List item")}</li>`
      );
    }

    if (type === "details") {
      return [
        `<details${attributes}>`,
        "  <summary>Summary</summary>",
        "",
        `  ${escapeHTML(rawContent || "Details content")}`
          .split("\n")
          .join("\n  "),
        "</details>"
      ].join("\n");
    }

    if (type === "code" || type === "pre") {
      const fallback =
        type === "code" ? "code" : "Code block";

      return (
        `<${type}${attributes}>` +
        `${escapeHTML(rawContent || fallback)}</${type}>`
      );
    }

    const defaults = {
      p: "Text",
      h1: "Heading 1",
      h2: "Heading 2",
      h3: "Heading 3",
      div: "Content",
      section: "Content",
      span: "Text",
      blockquote: "Quote",
      strong: "Bold text",
      em: "Italic text",
      kbd: "Ctrl"
    };

    const allowed = new Set([
      "p",
      "h1",
      "h2",
      "h3",
      "div",
      "section",
      "span",
      "blockquote",
      "strong",
      "em",
      "kbd"
    ]);

    if (!allowed.has(type)) return "";

    const text = rawContent || defaults[type] || "Content";

    return (
      `<${type}${attributes}>` +
      `${escapeHTML(text)}</${type}>`
    );
  }

  function preferredDialogSelection(type) {
    if (valueOf(ui.content).trim() && type !== "table") {
      return "";
    }

    const selections = {
      a: "link text",
      img: "image.png",
      figure: "image.png",
      table: "Heading 1",
      ul: "List item",
      ol: "List item",
      li: "List item",
      p: "Text",
      h1: "Heading 1",
      h2: "Heading 2",
      h3: "Heading 3",
      div: "Content",
      section: "Content",
      span: "Text",
      blockquote: "Quote",
      code: "code",
      pre: "Code block",
      strong: "Bold text",
      em: "Italic text",
      kbd: "Ctrl"
    };

    return selections[type] || "";
  }

  function updateDialogPreview() {
    if (!ui.preview) return;

    const snippet = buildSnippet();

    if (
      "value" in ui.preview &&
      ui.preview.tagName === "TEXTAREA"
    ) {
      ui.preview.value = snippet;
    } else {
      ui.preview.textContent = snippet;
    }
  }

  function openDialog(preferredType = "custom") {
    if (!dialog || !ui.type) {
      setStatus(
        "The Insert HTML dialog is missing from index.html."
      );
      return;
    }

    saveSelection();

    if (preferredType) {
      const exists = Array.from(ui.type.options).some(
        option => option.value === preferredType
      );

      if (!exists) {
        const option = document.createElement("option");
        option.value = preferredType;
        option.textContent = preferredType;
        ui.type.appendChild(option);
      }

      ui.type.value = preferredType;
    }

    updateDialog();

    if (!dialog.open) {
      if (typeof dialog.showModal === "function") {
        dialog.showModal();
      } else {
        dialog.setAttribute("open", "");
      }
    }

    const focusTarget =
      preferredType === "custom" && ui.custom
        ? ui.custom
        : ui.type;

    window.setTimeout(() => focusTarget?.focus(), 0);
  }

  function closeDialog() {
    if (!dialog) return;

    if (typeof dialog.close === "function" && dialog.open) {
      dialog.close();
    } else {
      dialog.removeAttribute("open");
    }
  }

  function init() {
    editor = byId("editor");
    if (!editor) return;

    for (const eventName of ["keyup", "mouseup", "select"]) {
      editor.addEventListener(eventName, saveSelection);
    }

    editor.addEventListener("blur", saveSelection);

    buildToolbar();
    bindDialogControls();

    window.HTMLInserter = {
      buildSnippet,
      insertSnippet,
      insertElement: insertCommonElement,
      openDialog
    };
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, {
      once: true
    });
  } else {
    init();
  }
})();