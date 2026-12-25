(function () {
  "use strict";

  if (
    window.EditorSelectionSync &&
    window.EditorSelectionSync.version === 1
  ) {
    return;
  }

  const HIGHLIGHT_NAME = "editor-selection-sync";
  const CONTEXT_LENGTH = 120;
  const MAX_QUERY_LENGTH = 3000;
  const MAX_MATCHES = 500;

  let editor = null;
  let preview = null;
  let shell = null;

  let sourceOverlay = null;
  let previewOverlay = null;
  let customHighlight = null;

  let sourceCache = {
    value: null,
    data: null
  };

  let activeDirection = null;
  let sourceRange = null;
  let lastPane = null;

  let timer = 0;
  let pendingDirection = null;
  let bootAttempts = 0;

  function boot() {
    editor = document.getElementById("editor");
    preview = document.getElementById("preview");
    shell = document.getElementById("editorShell");

    if (!editor || !preview || !shell) {
      bootAttempts += 1;

      if (bootAttempts <= 200) {
        window.setTimeout(boot, 50);
      }

      return;
    }

    bindEvents();

    window.EditorSelectionSync = {
      version: 1,
      refresh: refresh,
      clear: clearAll,
      syncFromSource: syncFromSource,
      syncFromPreview: syncFromPreview
    };
  }

  function bindEvents() {
    editor.addEventListener("pointerdown", function () {
      lastPane = "source";
    }, true);

    preview.addEventListener("pointerdown", function () {
      lastPane = "preview";
    }, true);

    editor.addEventListener("keydown", function () {
      lastPane = "source";
    }, true);

    preview.addEventListener("keydown", function () {
      lastPane = "preview";
    }, true);

    editor.addEventListener("select", function () {
      schedule("source");
    }, false);

    editor.addEventListener("mouseup", function () {
      schedule("source");
    }, false);

    editor.addEventListener("keyup", function (event) {
      if (event.key === "Escape") {
        clearAll();
        return;
      }

      schedule("source");
    }, false);

    preview.addEventListener("mouseup", function () {
      schedule("preview");
    }, false);

    preview.addEventListener("keyup", function (event) {
      if (event.key === "Escape") {
        clearAll();
        return;
      }

      schedule("preview");
    }, false);

    editor.addEventListener("input", function () {
      sourceCache = {
        value: null,
        data: null
      };

      clearAll();
    }, false);

    editor.addEventListener("scroll", function () {
      if (activeDirection === "preview" && sourceRange) {
        nextFrame(drawSourceHighlight);
      }
    }, { passive: true });

    document.addEventListener(
      "selectionchange",
      onSelectionChange,
      false
    );

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        clearAll();
      }
    }, false);

    window.addEventListener("resize", function () {
      if (activeDirection) {
        schedule(activeDirection);
      }
    }, false);
  }

  function onSelectionChange() {
    if (!editor || !preview) {
      return;
    }

    const selection = window.getSelection();

    const previewSelected = Boolean(
      selection &&
      selection.rangeCount > 0 &&
      !selection.isCollapsed &&
      preview.contains(selection.anchorNode) &&
      preview.contains(selection.focusNode)
    );

    if (lastPane === "preview" && previewSelected) {
      schedule("preview");
      return;
    }

    if (
      lastPane === "source" &&
      document.activeElement === editor &&
      editor.selectionStart !== editor.selectionEnd
    ) {
      schedule("source");
      return;
    }

    if (previewSelected) {
      schedule("preview");
      return;
    }

    if (document.activeElement === editor) {
      if (editor.selectionStart !== editor.selectionEnd) {
        schedule("source");
        return;
      }

      if (activeDirection === "source") {
        clearPreviewHighlight();
        activeDirection = null;
      }
    }

    if (
      activeDirection === "preview" &&
      (!selection || selection.isCollapsed)
    ) {
      clearSourceHighlight();
      activeDirection = null;
    }
  }

  function schedule(direction) {
    pendingDirection = direction;

    if (timer) {
      window.clearTimeout(timer);
    }

    timer = window.setTimeout(function () {
      timer = 0;

      const nextDirection = pendingDirection;
      pendingDirection = null;

      if (nextDirection === "source") {
        syncFromSource();
      } else if (nextDirection === "preview") {
        syncFromPreview();
      }
    }, 60);
  }

  function syncFromSource() {
    if (!editor || !preview) {
      return;
    }

    const start = editor.selectionStart;
    const end = editor.selectionEnd;

    activeDirection = "source";
    clearSourceHighlight();

    if (start === end) {
      clearPreviewHighlight();
      return;
    }

    const sourceData = getSourceData();
    const selected = mapSelection(sourceData, start, end);

    if (
      !selected ||
      !selected.text ||
      selected.text.length > MAX_QUERY_LENGTH
    ) {
      clearPreviewHighlight();
      return;
    }

    const previewData = buildPreviewData();
    const match = findBestMatch(previewData, selected);

    if (!match) {
      clearPreviewHighlight();
      return;
    }

    const rawStart = previewData.starts[match.start];
    const rawEnd = previewData.ends[match.end - 1];

    const range = createDomRange(
      previewData.nodes,
      rawStart,
      rawEnd
    );

    if (!range) {
      clearPreviewHighlight();
      return;
    }

    showPreviewRange(range);
  }

  function syncFromPreview() {
    if (!editor || !preview) {
      return;
    }

    const selection = window.getSelection();

    if (
      !selection ||
      selection.rangeCount === 0 ||
      selection.isCollapsed
    ) {
      if (activeDirection === "preview") {
        clearSourceHighlight();
        activeDirection = null;
      }

      return;
    }

    if (
      !preview.contains(selection.anchorNode) ||
      !preview.contains(selection.focusNode)
    ) {
      return;
    }

    const selectionRange = selection.getRangeAt(0);

    if (!preview.contains(selectionRange.commonAncestorContainer)) {
      return;
    }

    const rawRange = getRawSelectionRange(selectionRange);
    const previewData = buildPreviewData();

    const selected = mapSelection(
      previewData,
      rawRange.start,
      rawRange.end
    );

    activeDirection = "preview";
    clearPreviewHighlight();

    if (
      !selected ||
      !selected.text ||
      selected.text.length > MAX_QUERY_LENGTH
    ) {
      clearSourceHighlight();
      return;
    }

    const sourceData = getSourceData();
    const match = findBestMatch(sourceData, selected);

    if (!match) {
      clearSourceHighlight();
      return;
    }

    const start = sourceData.starts[match.start];
    const end = sourceData.ends[match.end - 1];

    if (end <= start) {
      clearSourceHighlight();
      return;
    }

    sourceRange = {
      start: start,
      end: end
    };

    drawSourceHighlight();
  }

  function getRawSelectionRange(range) {
    const before = document.createRange();

    before.selectNodeContents(preview);
    before.setEnd(range.startContainer, range.startOffset);

    const start = before.toString().length;
    const selectedText = range.toString();

    return {
      start: start,
      end: start + selectedText.length
    };
  }

  function mapSelection(data, start, end) {
    if (
      !data ||
      !data.compact ||
      end <= start
    ) {
      return null;
    }

    let first = -1;
    let last = -1;

    for (let index = 0; index < data.compact.length; index += 1) {
      const overlaps =
        data.ends[index] > start &&
        data.starts[index] < end;

      if (overlaps) {
        if (first === -1) {
          first = index;
        }

        last = index;
      } else if (
        first !== -1 &&
        data.starts[index] >= end
      ) {
        break;
      }
    }

    if (first === -1) {
      return null;
    }

    return {
      text: data.compact.slice(first, last + 1),
      before: data.compact.slice(
        Math.max(0, first - CONTEXT_LENGTH),
        first
      ),
      after: data.compact.slice(
        last + 1,
        last + 1 + CONTEXT_LENGTH
      ),
      ratio: data.compact.length
        ? first / data.compact.length
        : 0
    };
  }

  function findBestMatch(target, selected) {
    const query = selected.text;
    const haystack = target.compact;

    if (
      !query ||
      !haystack ||
      query.length > haystack.length
    ) {
      return null;
    }

    const matches = [];
    let at = haystack.indexOf(query);

    while (at !== -1 && matches.length < MAX_MATCHES) {
      matches.push(at);

      at = haystack.indexOf(
        query,
        at + Math.max(1, query.length)
      );
    }

    if (!matches.length) {
      return null;
    }

    if (matches.length === 1) {
      return {
        start: matches[0],
        end: matches[0] + query.length
      };
    }

    let best = null;
    let bestScore = -Infinity;

    matches.forEach(function (matchStart) {
      const before = haystack.slice(
        Math.max(0, matchStart - selected.before.length),
        matchStart
      );

      const after = haystack.slice(
        matchStart + query.length,
        matchStart + query.length + selected.after.length
      );

      const beforeScore = commonSuffix(
        selected.before,
        before
      );

      const afterScore = commonPrefix(
        selected.after,
        after
      );

      const matchRatio = haystack.length
        ? matchStart / haystack.length
        : 0;

      const positionScore =
        1 -
        Math.min(
          1,
          Math.abs(matchRatio - selected.ratio)
        );

      let score =
        beforeScore * 4 +
        afterScore * 4 +
        positionScore;

      if (
        selected.before &&
        beforeScore === selected.before.length
      ) {
        score += 10;
      }

      if (
        selected.after &&
        afterScore === selected.after.length
      ) {
        score += 10;
      }

      if (query.length <= 2) {
        score += positionScore * 20;
      }

      if (score > bestScore) {
        bestScore = score;

        best = {
          start: matchStart,
          end: matchStart + query.length
        };
      }
    });

    return best;
  }

  function commonSuffix(left, right) {
    let leftIndex = left.length - 1;
    let rightIndex = right.length - 1;
    let count = 0;

    while (
      leftIndex >= 0 &&
      rightIndex >= 0 &&
      left[leftIndex] === right[rightIndex]
    ) {
      count += 1;
      leftIndex -= 1;
      rightIndex -= 1;
    }

    return count;
  }

  function commonPrefix(left, right) {
    const length = Math.min(left.length, right.length);
    let count = 0;

    while (
      count < length &&
      left[count] === right[count]
    ) {
      count += 1;
    }

    return count;
  }

  function getSourceData() {
    const value = editor.value;

    if (
      sourceCache.value !== value ||
      !sourceCache.data
    ) {
      sourceCache = {
        value: value,
        data: buildSourceData(value)
      };
    }

    return sourceCache.data;
  }

  function buildSourceData(source) {
    const builder = {
      chars: [],
      starts: [],
      ends: []
    };

    const lines = splitLines(source);

    let fence = null;
    let inFrontMatter =
      lines.length > 0 &&
      lines[0].text.trim() === "---";

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      const lineText = line.text;

      if (inFrontMatter) {
        if (
          index > 0 &&
          lineText.trim() === "---"
        ) {
          inFrontMatter = false;
        }

        continue;
      }

      if (fence) {
        if (isFenceClose(lineText, fence)) {
          fence = null;
        } else {
          appendRawSegment(
            builder,
            lineText,
            line.start,
            0,
            lineText.length
          );

          appendMappedChar(
            builder,
            "\n",
            line.start + lineText.length,
            line.start + lineText.length + 1
          );
        }

        continue;
      }

      const openingFence = matchFence(lineText);

      if (openingFence) {
        fence = openingFence;
        continue;
      }

      if (
        !lineText.trim() ||
        isThematicBreak(lineText) ||
        isLinkDefinition(lineText) ||
        isSetextUnderline(lineText) ||
        isTableDelimiter(lineText)
      ) {
        appendMappedChar(
          builder,
          "\n",
          line.start + lineText.length,
          line.start + lineText.length + 1
        );

        continue;
      }

      let contentStart = 0;
      let match;

      while (
        (
          match = lineText
            .slice(contentStart)
            .match(/^[ \t]{0,3}>[ \t]?/)
        )
      ) {
        contentStart += match[0].length;
      }

      let heading = false;

      match = lineText
        .slice(contentStart)
        .match(/^[ \t]{0,3}#{1,6}[ \t]+/);

      if (match) {
        heading = true;
        contentStart += match[0].length;
      }

      match = lineText
        .slice(contentStart)
        .match(/^[ \t]*(?:[-+*]|\d+[.)])[ \t]+/);

      if (match) {
        contentStart += match[0].length;
      }

      match = lineText
        .slice(contentStart)
        .match(/^\[[ xX]\][ \t]+/);

      if (match) {
        contentStart += match[0].length;
      }

      let contentEnd = lineText.length;

      if (heading) {
        const closing = lineText
          .slice(contentStart)
          .match(/[ \t]+#+[ \t]*$/);

        if (closing) {
          contentEnd -= closing[0].length;
        }
      }

      if (
        /^[ \t]*\|/.test(
          lineText.slice(contentStart)
        )
      ) {
        appendTableRow(
          builder,
          lineText,
          line.start,
          contentStart,
          contentEnd
        );
      } else {
        appendInlineSegment(
          builder,
          lineText,
          line.start,
          contentStart,
          contentEnd
        );
      }

      appendMappedChar(
        builder,
        "\n",
        line.start + lineText.length,
        line.start + lineText.length + 1
      );
    }

    return compactBuilder(builder);
  }

  function splitLines(source) {
    const lines = [];
    let start = 0;

    for (let index = 0; index < source.length; index += 1) {
      if (source.charAt(index) !== "\n") {
        continue;
      }

      let end = index;

      if (
        end > start &&
        source.charAt(end - 1) === "\r"
      ) {
        end -= 1;
      }

      lines.push({
        text: source.slice(start, end),
        start: start
      });

      start = index + 1;
    }

    let end = source.length;

    if (
      end > start &&
      source.charAt(end - 1) === "\r"
    ) {
      end -= 1;
    }

    lines.push({
      text: source.slice(start, end),
      start: start
    });

    return lines;
  }

  function appendInlineSegment(
    builder,
    text,
    base,
    start,
    end
  ) {
    let index = start;

    while (index < end) {
      const character = text.charAt(index);

      if (character === "\\") {
        if (index + 1 >= end) {
          index += 1;
          continue;
        }

        const next = text.charAt(index + 1);

        if (/[\\`*{}\[\]()#+\-.!_>~|]/.test(next)) {
          appendMappedChar(
            builder,
            next,
            base + index + 1,
            base + index + 2
          );

          index += 2;
        } else {
          appendMappedChar(
            builder,
            character,
            base + index,
            base + index + 1
          );

          index += 1;
        }

        continue;
      }

      if (character === "`") {
        let runEnd = index + 1;

        while (
          runEnd < end &&
          text.charAt(runEnd) === "`"
        ) {
          runEnd += 1;
        }

        const runLength = runEnd - index;
        const close = findBacktickClose(
          text,
          runEnd,
          end,
          runLength
        );

        if (close !== -1) {
          appendRawSegment(
            builder,
            text,
            base,
            runEnd,
            close
          );

          index = close + runLength;
        } else {
          appendRawSegment(
            builder,
            text,
            base,
            index,
            runEnd
          );

          index = runEnd;
        }

        continue;
      }

      if (
        character === "!" &&
        index + 1 < end &&
        text.charAt(index + 1) === "["
      ) {
        const image = parseLink(
          text,
          index + 1,
          end
        );

        if (image) {
          appendRawSegment(
            builder,
            text,
            base,
            image.labelStart,
            image.labelEnd
          );

          index = image.end;
          continue;
        }
      }

      if (character === "[") {
        const link = parseLink(text, index, end);

        if (link) {
          appendInlineSegment(
            builder,
            text,
            base,
            link.labelStart,
            link.labelEnd
          );

          index = link.end;
          continue;
        }
      }

      if (character === "<") {
        const tagEnd = findTagEnd(text, index + 1, end);

        if (tagEnd !== -1) {
          const inside = text.slice(index + 1, tagEnd);

          if (
            /^(?:[a-z][a-z0-9+.-]{1,31}:|mailto:)[^\s<>]*$/i.test(inside) ||
            /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(inside)
          ) {
            appendRawSegment(
              builder,
              text,
              base,
              index + 1,
              tagEnd
            );
          }

          index = tagEnd + 1;
          continue;
        }
      }

      if (character === "&") {
        const entityMatch = text
          .slice(index, end)
          .match(
            /^&(?:#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/
          );

        if (entityMatch) {
          const decoded = decodeEntity(entityMatch[0]);

          for (
            let decodedIndex = 0;
            decodedIndex < decoded.length;
            decodedIndex += 1
          ) {
            appendMappedChar(
              builder,
              decoded.charAt(decodedIndex),
              base + index,
              base + index + entityMatch[0].length
            );
          }

          index += entityMatch[0].length;
          continue;
        }
      }

      if (
        character === "*" ||
        character === "_" ||
        character === "~"
      ) {
        let runEnd = index + 1;

        while (
          runEnd < end &&
          text.charAt(runEnd) === character
        ) {
          runEnd += 1;
        }

        if (
          isDelimiterRun(
            text,
            index,
            runEnd,
            end,
            character
          )
        ) {
          index = runEnd;
        } else {
          appendRawSegment(
            builder,
            text,
            base,
            index,
            runEnd
          );

          index = runEnd;
        }

        continue;
      }

      appendMappedChar(
        builder,
        character,
        base + index,
        base + index + 1
      );

      index += 1;
    }
  }

  function parseLink(text, bracketIndex, end) {
    const close = findClosingBracket(
      text,
      bracketIndex,
      end
    );

    if (close === -1) {
      return null;
    }

    const after = close + 1;
    let linkEnd = -1;

    if (
      after < end &&
      text.charAt(after) === "("
    ) {
      const parenthesis = findClosingParenthesis(
        text,
        after,
        end
      );

      if (parenthesis !== -1) {
        linkEnd = parenthesis + 1;
      }
    } else if (
      after < end &&
      text.charAt(after) === "["
    ) {
      const reference = findClosingBracket(
        text,
        after,
        end
      );

      if (reference !== -1) {
        linkEnd = reference + 1;
      }
    }

    if (linkEnd === -1) {
      return null;
    }

    return {
      labelStart: bracketIndex + 1,
      labelEnd: close,
      end: linkEnd
    };
  }

  function findClosingBracket(text, open, end) {
    let depth = 0;

    for (let index = open; index < end; index += 1) {
      if (text.charAt(index) === "\\") {
        index += 1;
        continue;
      }

      if (text.charAt(index) === "[") {
        depth += 1;
      } else if (text.charAt(index) === "]") {
        depth -= 1;

        if (depth === 0) {
          return index;
        }
      }
    }

    return -1;
  }

  function findClosingParenthesis(text, open, end) {
    let depth = 0;

    for (let index = open; index < end; index += 1) {
      if (text.charAt(index) === "\\") {
        index += 1;
        continue;
      }

      if (text.charAt(index) === "(") {
        depth += 1;
      } else if (text.charAt(index) === ")") {
        depth -= 1;

        if (depth === 0) {
          return index;
        }
      }
    }

    return -1;
  }

  function findBacktickClose(
    text,
    from,
    end,
    runLength
  ) {
    let index = from;

    while (index < end) {
      const found = text.indexOf("`", index);

      if (found === -1 || found >= end) {
        return -1;
      }

      let runEnd = found + 1;

      while (
        runEnd < end &&
        text.charAt(runEnd) === "`"
      ) {
        runEnd += 1;
      }

      if (runEnd - found === runLength) {
        return found;
      }

      index = runEnd;
    }

    return -1;
  }

  function findTagEnd(text, from, end) {
    let quote = null;

    for (let index = from; index < end; index += 1) {
      const character = text.charAt(index);

      if (quote) {
        if (character === quote) {
          quote = null;
        }

        continue;
      }

      if (
        character === "\"" ||
        character === "'"
      ) {
        quote = character;
        continue;
      }

      if (character === ">") {
        return index;
      }
    }

    return -1;
  }

  function isDelimiterRun(
    text,
    start,
    runEnd,
    end,
    character
  ) {
    const runLength = runEnd - start;

    if (
      character === "~" &&
      runLength !== 2
    ) {
      return false;
    }

    const before = start > 0
      ? text.charAt(start - 1)
      : "";

    const after = runEnd < end
      ? text.charAt(runEnd)
      : "";

    if (
      character === "_" &&
      before &&
      after &&
      /[\p{L}\p{N}]/u.test(before) &&
      /[\p{L}\p{N}]/u.test(after)
    ) {
      return false;
    }

    const canOpen =
      after && !/\s/u.test(after);

    const canClose =
      before && !/\s/u.test(before);

    return Boolean(canOpen || canClose);
  }

  let entityDecoder = null;

  function decodeEntity(entity) {
    if (!entityDecoder) {
      entityDecoder = document.createElement("textarea");
    }

    entityDecoder.innerHTML = entity;

    return entityDecoder.value;
  }

  function appendTableRow(
    builder,
    line,
    lineStart,
    start,
    end
  ) {
    let index = start;

    while (
      index < end &&
      /\s/u.test(line.charAt(index))
    ) {
      index += 1;
    }

    if (line.charAt(index) === "|") {
      index += 1;
    }

    let cellStart = index;
    let cellCount = 0;

    while (index <= end) {
      const separator =
        index === end ||
        (
          line.charAt(index) === "|" &&
          (
            index === 0 ||
            line.charAt(index - 1) !== "\\"
          )
        );

      if (separator) {
        if (index > cellStart) {
          if (cellCount > 0) {
            appendMappedChar(
              builder,
              " ",
              lineStart + index,
              lineStart + index
            );
          }

          appendInlineSegment(
            builder,
            line,
            lineStart,
            cellStart,
            index
          );

          cellCount += 1;
        }

        index += 1;
        cellStart = index;
      } else {
        index += 1;
      }
    }
  }

  function appendRawSegment(
    builder,
    text,
    base,
    start,
    end
  ) {
    for (let index = start; index < end; index += 1) {
      appendMappedChar(
        builder,
        text.charAt(index),
        base + index,
        base + index + 1
      );
    }
  }

  function appendMappedChar(
    builder,
    character,
    start,
    end
  ) {
    builder.chars.push(character);
    builder.starts.push(start);
    builder.ends.push(end);
  }

  function compactBuilder(builder) {
    const chars = [];
    const starts = [];
    const ends = [];

    for (
      let index = 0;
      index < builder.chars.length;
      index += 1
    ) {
      const character = builder.chars[index];

      if (isIgnoredWhitespace(character)) {
        continue;
      }

      chars.push(character);
      starts.push(builder.starts[index]);
      ends.push(builder.ends[index]);
    }

    return {
      compact: chars.join(""),
      starts: starts,
      ends: ends
    };
  }

  function buildPreviewData() {
    const nodes = [];
    let raw = "";

    const walker = document.createTreeWalker(
      preview,
      NodeFilter.SHOW_TEXT
    );

    while (walker.nextNode()) {
      const node = walker.currentNode;
      const value = node.nodeValue || "";
      const start = raw.length;

      raw += value;

      nodes.push({
        node: node,
        start: start,
        end: raw.length
      });
    }

    const compact = compactText(raw);

    return {
      raw: raw,
      nodes: nodes,
      compact: compact.compact,
      starts: compact.starts,
      ends: compact.ends
    };
  }

  function compactText(raw) {
    const chars = [];
    const starts = [];
    const ends = [];

    for (let index = 0; index < raw.length; index += 1) {
      const character = raw.charAt(index);

      if (isIgnoredWhitespace(character)) {
        continue;
      }

      chars.push(character);
      starts.push(index);
      ends.push(index + 1);
    }

    return {
      compact: chars.join(""),
      starts: starts,
      ends: ends
    };
  }

  function isIgnoredWhitespace(character) {
    return (
      /\s/u.test(character) ||
      character === "\u200b" ||
      character === "\ufeff"
    );
  }

  function createDomRange(nodes, start, end) {
    if (!nodes.length || end <= start) {
      return null;
    }

    const startPoint = pointInTextNodes(
      nodes,
      start
    );

    const endPoint = pointInTextNodes(
      nodes,
      end
    );

    if (!startPoint || !endPoint) {
      return null;
    }

    const range = document.createRange();

    try {
      range.setStart(
        startPoint.node,
        startPoint.offset
      );

      range.setEnd(
        endPoint.node,
        endPoint.offset
      );
    } catch (ignore) {
      return null;
    }

    return range;
  }

  function pointInTextNodes(nodes, offset) {
    if (!nodes.length) {
      return null;
    }

    if (offset <= 0) {
      return {
        node: nodes[0].node,
        offset: 0
      };
    }

    for (let index = 0; index < nodes.length; index += 1) {
      const item = nodes[index];

      if (offset < item.start) {
        return {
          node: item.node,
          offset: 0
        };
      }

      if (offset <= item.end) {
        return {
          node: item.node,
          offset: Math.max(
            0,
            Math.min(
              item.node.nodeValue.length,
              offset - item.start
            )
          )
        };
      }
    }

    const last = nodes[nodes.length - 1];

    return {
      node: last.node,
      offset: last.node.nodeValue.length
    };
  }

  function showPreviewRange(range) {
    clearPreviewHighlight();

    if (
      typeof window.Highlight === "function" &&
      window.CSS &&
      CSS.highlights &&
      typeof CSS.highlights.set === "function"
    ) {
      try {
        customHighlight = new Highlight(range);
        CSS.highlights.set(
          HIGHLIGHT_NAME,
          customHighlight
        );

        return;
      } catch (ignore) {
        customHighlight = null;
      }
    }

    ensurePreviewOverlay();
    previewOverlay.textContent = "";

    const rects = Array.prototype.slice.call(
      range.getClientRects()
    );

    if (!rects.length) {
      return;
    }

    const previewRect = preview.getBoundingClientRect();
    const originLeft =
      previewRect.left + preview.clientLeft;
    const originTop =
      previewRect.top + preview.clientTop;

    const fragment = document.createDocumentFragment();

    rects.forEach(function (rect) {
      if (rect.width <= 0 || rect.height <= 0) {
        return;
      }

      const element = document.createElement("div");

      element.className = "selection-sync-rect";
      element.style.left =
        rect.left -
        originLeft +
        preview.scrollLeft +
        "px";

      element.style.top =
        rect.top -
        originTop +
        preview.scrollTop +
        "px";

      element.style.width = rect.width + "px";
      element.style.height = rect.height + "px";

      fragment.appendChild(element);
    });

    previewOverlay.appendChild(fragment);
  }

  function ensurePreviewOverlay() {
    if (
      previewOverlay &&
      previewOverlay.isConnected
    ) {
      return;
    }

    previewOverlay = document.createElement("div");
    previewOverlay.id = "previewSelectionSyncOverlay";
    previewOverlay.setAttribute("aria-hidden", "true");
    preview.appendChild(previewOverlay);
  }

  function clearPreviewHighlight() {
    if (
      window.CSS &&
      CSS.highlights &&
      typeof CSS.highlights.delete === "function"
    ) {
      try {
        CSS.highlights.delete(HIGHLIGHT_NAME);
      } catch (ignore) {
        /* Ignore unsupported highlight implementations. */
      }
    }

    customHighlight = null;

    if (previewOverlay) {
      previewOverlay.textContent = "";
    }
  }

  function drawSourceHighlight() {
    if (!sourceRange) {
      clearSourceOverlay();
      return;
    }

    clearSourceOverlay();

    const rects = getSourceRects(
      sourceRange.start,
      sourceRange.end
    );

    if (!rects.length) {
      return;
    }

    ensureSourceOverlay();
    sourceOverlay.textContent = "";

    const shellRect = shell.getBoundingClientRect();
    const originLeft =
      shellRect.left + shell.clientLeft;
    const originTop =
      shellRect.top + shell.clientTop;

    const fragment = document.createDocumentFragment();

    rects.forEach(function (rect) {
      if (rect.width <= 0 || rect.height <= 0) {
        return;
      }

      const element = document.createElement("div");

      element.className = "selection-sync-rect";
      element.style.left =
        rect.left - originLeft + "px";

      element.style.top =
        rect.top - originTop + "px";

      element.style.width = rect.width + "px";
      element.style.height = rect.height + "px";

      fragment.appendChild(element);
    });

    sourceOverlay.appendChild(fragment);
  }

  function getSourceRects(start, end) {
    const root =
      shell.querySelector(".editor-highlights code") ||
      shell.querySelector(".editor-highlights");

    if (root) {
      const index = indexTextNodes(root);

      if (index.total >= end) {
        const range = rangeFromOffsets(
          index.nodes,
          index.total,
          start,
          end
        );

        if (range) {
          const rects = Array.prototype.slice.call(
            range.getClientRects()
          ).filter(function (rect) {
            return rect.width > 0 && rect.height > 0;
          });

          if (rects.length) {
            return rects;
          }
        }
      }
    }

    return measureSourceWithMirror(start, end);
  }

  function measureSourceWithMirror(start, end) {
    const mirror = document.createElement("div");
    const computed = window.getComputedStyle(editor);

    const properties = [
      "fontFamily",
      "fontSize",
      "fontWeight",
      "fontStyle",
      "lineHeight",
      "letterSpacing",
      "wordSpacing",
      "textTransform",
      "textIndent",
      "textAlign",
      "direction",
      "paddingTop",
      "paddingRight",
      "paddingBottom",
      "paddingLeft",
      "tabSize",
      "overflowWrap",
      "wordBreak"
    ];

    properties.forEach(function (property) {
      mirror.style[property] = computed[property];
    });

    mirror.style.position = "absolute";
    mirror.style.left = "0";
    mirror.style.top = "0";
    mirror.style.zIndex = "-1";
    mirror.style.visibility = "hidden";
    mirror.style.pointerEvents = "none";
    mirror.style.boxSizing = "border-box";
    mirror.style.width = editor.clientWidth + "px";
    mirror.style.height = editor.clientHeight + "px";
    mirror.style.margin = "0";
    mirror.style.border = "0";
    mirror.style.overflow = "hidden";
    mirror.style.whiteSpace =
      editor.wrap === "off" ? "pre" : "pre-wrap";

    mirror.textContent = editor.value;
    shell.appendChild(mirror);

    mirror.scrollTop = editor.scrollTop;
    mirror.scrollLeft = editor.scrollLeft;

    let rects = [];

    try {
      const index = indexTextNodes(mirror);
      const range = rangeFromOffsets(
        index.nodes,
        index.total,
        start,
        end
      );

      if (range) {
        rects = Array.prototype.slice.call(
          range.getClientRects()
        );
      }
    } finally {
      mirror.remove();
    }

    return rects;
  }

  function indexTextNodes(root) {
    const nodes = [];
    let total = 0;

    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_TEXT
    );

    while (walker.nextNode()) {
      const node = walker.currentNode;
      const length = node.nodeValue.length;

      nodes.push({
        node: node,
        start: total,
        end: total + length
      });

      total += length;
    }

    return {
      nodes: nodes,
      total: total
    };
  }

  function rangeFromOffsets(
    nodes,
    total,
    start,
    end
  ) {
    if (
      !nodes.length ||
      start < 0 ||
      end > total ||
      end <= start
    ) {
      return null;
    }

    const startPoint = pointInTextNodes(
      nodes,
      start
    );

    const endPoint = pointInTextNodes(
      nodes,
      end
    );

    if (!startPoint || !endPoint) {
      return null;
    }

    const range = document.createRange();

    try {
      range.setStart(
        startPoint.node,
        startPoint.offset
      );

      range.setEnd(
        endPoint.node,
        endPoint.offset
      );
    } catch (ignore) {
      return null;
    }

    return range;
  }

  function ensureSourceOverlay() {
    if (
      sourceOverlay &&
      sourceOverlay.isConnected
    ) {
      return;
    }

    sourceOverlay = document.createElement("div");
    sourceOverlay.id = "sourceSelectionSyncOverlay";
    sourceOverlay.setAttribute("aria-hidden", "true");
    shell.appendChild(sourceOverlay);
  }

  function clearSourceOverlay() {
    if (sourceOverlay) {
      sourceOverlay.textContent = "";
    }
  }

  function clearSourceHighlight() {
    sourceRange = null;
    clearSourceOverlay();
  }

  function clearAll() {
    if (timer) {
      window.clearTimeout(timer);
      timer = 0;
    }

    pendingDirection = null;
    activeDirection = null;
    sourceRange = null;

    clearPreviewHighlight();
    clearSourceOverlay();
  }

  function refresh() {
    if (activeDirection === "source") {
      syncFromSource();
    } else if (activeDirection === "preview") {
      syncFromPreview();
    }
  }

  function matchFence(line) {
    const match = line.match(
      /^[ \t]{0,3}(`{3,}|~{3,})/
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
    const match = line.match(
      /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/
    );

    return Boolean(
      match &&
      match[1].charAt(0) === fence.character &&
      match[1].length >= fence.length
    );
  }

  function isThematicBreak(line) {
    const text = line.trim();

    return /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(
      text
    );
  }

  function isLinkDefinition(line) {
    return /^[ \t]{0,3}\[[^\]]+\]:[ \t]*\S+/.test(
      line
    );
  }

  function isSetextUnderline(line) {
    return /^[ \t]{0,3}(?:=+|-+)[ \t]*$/.test(
      line
    );
  }

  function isTableDelimiter(line) {
    return /^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/.test(
      line
    );
  }

  function nextFrame(callback) {
    if (
      typeof window.requestAnimationFrame === "function"
    ) {
      window.requestAnimationFrame(callback);
    } else {
      window.setTimeout(callback, 0);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      boot,
      { once: true }
    );
  } else {
    boot();
  }
})();