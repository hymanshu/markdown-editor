(() => {
  "use strict";

  const editor = document.getElementById("editor");
  const preview = document.getElementById("preview");
  const highlightCode = document.querySelector(
    ".editor-highlights code"
  );

  if (!editor) return;

  const TAG_SOURCE = String.raw`(?:\{\{~?\s*(?:#if\b[^}]*|#unless\b[^}]*|#for\b[^}]*|\/if|\/unless|\/for|else(?:\s+if\b[^}]*)?)\s*~?\}\}|\{%[-]?\s*(?:if\b[^%]*|unless\b[^%]*|for\b[^%]*|case\b[^%]*|elsif\b[^%]*|elif\b[^%]*|else|when\b[^%]*|endif|endunless|endfor|endcase)\s*[-]?%\})`;

  let editorFrame = 0;
  let previewFrame = 0;
  let editorObserver = null;
  let previewObserver = null;

  function classifyTag(tag) {
    let body;

    if (tag.startsWith("{{")) {
      body = tag
        .replace(/^\{\{~?\s*/, "")
        .replace(/\s*~?\}\}$/, "")
        .trim();
    } else {
      body = tag
        .replace(/^\{%[-]?\s*/, "")
        .replace(/\s*[-]?%\}$/, "")
        .trim();
    }

    const name = (
      body.match(/^([^\s]+)/)?.[1] || ""
    ).toLowerCase();

    if (
      name === "#if" ||
      name === "#unless" ||
      name === "#for" ||
      name === "if" ||
      name === "unless" ||
      name === "for" ||
      name === "case"
    ) {
      return "open";
    }

    if (
      name === "else" ||
      name === "elsif" ||
      name === "elif" ||
      name === "when"
    ) {
      return "branch";
    }

    if (
      name === "/if" ||
      name === "/unless" ||
      name === "/for" ||
      name === "endif" ||
      name === "endunless" ||
      name === "endfor" ||
      name === "endcase"
    ) {
      return "close";
    }

    return "other";
  }

  function buildConditionRanges(text) {
    const ranges = [];
    const stack = [];
    const lines = text.split("\n");

    let offset = 0;
    let fence = null;

    for (const line of lines) {
      const fenceMatch = line.match(
        /^\s{0,3}(`{3,}|~{3,})/
      );

      if (fence) {
        if (
          fenceMatch &&
          fenceMatch[1][0] === fence.character &&
          fenceMatch[1].length >= fence.size
        ) {
          fence = null;
        }

        offset += line.length + 1;
        continue;
      }

      if (fenceMatch) {
        fence = {
          character: fenceMatch[1][0],
          size: fenceMatch[1].length
        };

        offset += line.length + 1;
        continue;
      }

      const regex = new RegExp(TAG_SOURCE, "gi");
      let match;

      while ((match = regex.exec(line))) {
        const kind = classifyTag(match[0]);

        if (kind === "other") continue;

        let depth = 0;
        let bad = false;

        if (kind === "open") {
          depth = stack.length;
          stack.push({ depth });
        } else if (kind === "branch") {
          if (stack.length) {
            depth = stack[stack.length - 1].depth;
          } else {
            bad = true;
          }
        } else if (kind === "close") {
          if (stack.length) {
            depth = stack.pop().depth;
          } else {
            bad = true;
          }
        }

        ranges.push({
          start: offset + match.index,
          end: offset + match.index + match[0].length,
          depth: depth % 6,
          bad
        });
      }

      offset += line.length + 1;
    }

    return ranges;
  }

  function decorateEditor() {
    editorFrame = 0;

    if (!highlightCode || !editorObserver) return;

    const ranges = buildConditionRanges(editor.value);

    editorObserver.disconnect();

    try {
      const walker = document.createTreeWalker(
        highlightCode,
        NodeFilter.SHOW_TEXT
      );

      const nodes = [];

      while (walker.nextNode()) {
        nodes.push(walker.currentNode);
      }

      let offset = 0;

      for (const node of nodes) {
        const nodeStart = offset;
        const nodeEnd = nodeStart + node.data.length;

        offset = nodeEnd;

        if (
          !node.data ||
          node.parentElement?.closest(".condition-tag")
        ) {
          continue;
        }

        const active = ranges.filter(range =>
          range.start < nodeEnd &&
          range.end > nodeStart
        );

        if (!active.length) continue;

        const points = new Set([
          0,
          node.data.length
        ]);

        for (const range of active) {
          points.add(
            Math.max(0, range.start - nodeStart)
          );

          points.add(
            Math.min(
              node.data.length,
              range.end - nodeStart
            )
          );
        }

        const boundaries = [...points].sort(
          (a, b) => a - b
        );

        const fragment = document.createDocumentFragment();

        for (
          let index = 0;
          index < boundaries.length - 1;
          index++
        ) {
          const from = boundaries[index];
          const to = boundaries[index + 1];

          if (to <= from) continue;

          const value = node.data.slice(from, to);
          const globalStart = nodeStart + from;
          const globalEnd = nodeStart + to;

          const range = active.find(item =>
            item.start <= globalStart &&
            item.end >= globalEnd
          );

          if (range) {
            const span = document.createElement("span");

            span.className =
              `condition-tag cond-depth-${range.depth}` +
              (range.bad ? " condition-tag-bad" : "");

            span.textContent = value;
            fragment.append(span);
          } else {
            fragment.append(
              document.createTextNode(value)
            );
          }
        }

        node.replaceWith(fragment);
      }
    } catch (error) {
      console.error(
        "Condition highlighting failed:",
        error
      );
    } finally {
      editorObserver.observe(highlightCode, {
        childList: true,
        subtree: true
      });
    }
  }

  function previewDepth(element) {
    for (let depth = 1; depth <= 6; depth++) {
      if (element.classList.contains(`if-depth-${depth}`)) {
        return depth - 1;
      }
    }

    for (let depth = 0; depth <= 5; depth++) {
      if (
        element.classList.contains(`cond-depth-${depth}`)
      ) {
        return depth;
      }
    }

    return 0;
  }

  function parsePreviewTag(tag) {
    let body;

    if (tag.startsWith("{{")) {
      body = tag
        .replace(/^\{\{~?\s*/, "")
        .replace(/\s*~?\}\}$/, "")
        .trim();
    } else {
      body = tag
        .replace(/^\{%[-]?\s*/, "")
        .replace(/\s*[-]?%\}$/, "")
        .trim();
    }

    const match = body.match(
      /^([^\s]+)(?:\s+([\s\S]*))?$/
    );

    const keyword = (match?.[1] || "").toLowerCase();
    let expression = match?.[2] || "";
    let label = keyword.toUpperCase();

    if (keyword === "#if" || keyword === "if") {
      label = "IF";
    } else if (
      keyword === "#unless" ||
      keyword === "unless"
    ) {
      label = "UNLESS";
    } else if (
      keyword === "#for" ||
      keyword === "for"
    ) {
      label = "FOR";
    } else if (
      keyword === "/if" ||
      keyword === "endif"
    ) {
      label = "ENDIF";
      expression = "";
    } else if (
      keyword === "/unless" ||
      keyword === "endunless"
    ) {
      label = "ENDUNLESS";
      expression = "";
    } else if (
      keyword === "/for" ||
      keyword === "endfor"
    ) {
      label = "ENDFOR";
      expression = "";
    } else if (keyword === "else") {
      if (/^if\b/i.test(expression)) {
        label = "ELSE IF";
        expression = expression.replace(/^if\b/i, "").trim();
      } else {
        label = "ELSE";
      }
    } else if (keyword === "elsif" || keyword === "elif") {
      label = keyword.toUpperCase();
    }

    return {
      body,
      label,
      expression
    };
  }

  function isStandaloneTag(tag) {
    const parent = tag.parentElement;

    if (!parent || parent.tagName !== "P") {
      return false;
    }

    if (
      parent.textContent.trim() !==
      tag.textContent.trim()
    ) {
      return false;
    }

    return Array.from(parent.childNodes).every(node =>
      node === tag ||
      (
        node.nodeType === Node.TEXT_NODE &&
        !node.textContent.trim()
      )
    );
  }

  function decoratePreview() {
    previewFrame = 0;

    if (!preview || !previewObserver) return;

    previewObserver.disconnect();

    try {
      const tags = Array.from(
        preview.querySelectorAll(".preview-if-tag")
      );

      for (const tag of tags) {
        const raw = tag.textContent;
        const depth = previewDepth(tag);
        const info = parsePreviewTag(raw);
        const standalone = isStandaloneTag(tag);

        if (standalone) {
          const parent = tag.parentElement;
          const block = document.createElement("div");

          block.className =
            `preview-condition preview-cond-${depth} ` +
            `cond-depth-${depth}`;

          const label = document.createElement("strong");
          label.textContent = info.label;

          const expression = document.createElement("span");
          expression.textContent = info.expression;

          block.append(label, expression);
          parent.replaceWith(block);
        } else {
          tag.className =
            `preview-inline-condition condition-inline ` +
            `cond-depth-${depth}`;

          tag.textContent = info.body;
        }
      }
    } catch (error) {
      console.error(
        "Preview condition styling failed:",
        error
      );
    } finally {
      previewObserver.observe(preview, {
        childList: true,
        subtree: true
      });
    }
  }

  function scheduleEditor() {
    if (editorFrame) return;
    editorFrame = requestAnimationFrame(decorateEditor);
  }

  function schedulePreview() {
    if (previewFrame) return;
    previewFrame = requestAnimationFrame(decoratePreview);
  }

  if (highlightCode) {
    editorObserver = new MutationObserver(scheduleEditor);

    editorObserver.observe(highlightCode, {
      childList: true,
      subtree: true
    });
  }

  if (preview) {
    previewObserver = new MutationObserver(schedulePreview);

    previewObserver.observe(preview, {
      childList: true,
      subtree: true
    });
  }

  editor.addEventListener("input", () => {
    scheduleEditor();
    schedulePreview();
  });

  window.addEventListener("editor:change", () => {
    scheduleEditor();
    schedulePreview();
  });

  scheduleEditor();
  schedulePreview();
})();