(function (global) {
  "use strict";

  var VERSION = 2;
  var STORAGE_KEY = "offline-markdown-wrap80-v1";
  var DEFAULT_WIDTH = 80;

  var editor = null;
  var control = null;
  var enabled = readPreference(false);
  var applying = false;
  var initialized = false;
  var initAttempts = 0;
  var applyTimer = 0;

  var state = {
    lastAppliedAt: 0,
    lastChanged: false,
    lastError: ""
  };

  function readPreference(fallback) {
    try {
      var value = global.localStorage.getItem(STORAGE_KEY);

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

  function writePreference(value) {
    try {
      global.localStorage.setItem(
        STORAGE_KEY,
        value ? "1" : "0"
      );
    } catch (error) {
      /* Storage can be unavailable in restricted file:// contexts. */
    }
  }

  function spaces(count) {
    return new Array(Math.max(0, count) + 1).join(" ");
  }

  function leadingIndent(line) {
    var match = line.match(/^ */);
    return match ? match[0].length : 0;
  }

  function isFenceStart(line) {
    return /^\s{0,3}(`{3,}|~{3,})/.test(line);
  }

  function isSkippableLine(line, ignoreIndent) {
    if (isFenceStart(line)) {
      return true;
    }

    if (!ignoreIndent && /^(?: {4}|\t)/.test(line)) {
      return true;
    }

    if (/^\s{0,3}#{1,6}(?:\s|$)/.test(line)) {
      return true;
    }

    if (/^\s*\|/.test(line)) {
      return true;
    }

    if (/^\s*</.test(line)) {
      return true;
    }

    if (/^\s*\{[@/]/.test(line)) {
      return true;
    }

    if (/^\s*\[[^\]]+\]:\s+\S+/.test(line)) {
      return true;
    }

    if (
      /^\s{0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(
        line
      )
    ) {
      return true;
    }

    if (/^\s{0,3}(?:=+|-+)\s*$/.test(line)) {
      return true;
    }

    return false;
  }

  function matchListLine(line) {
    var match = line.match(
      /^(\s*)((?:[-+*]|\d+[.)])(\s+))(\[[ xX]\]\s+)?(.*)$/
    );

    if (!match) {
      return null;
    }

    var prefix = match[1] + match[2] + (match[4] || "");

    return {
      firstPrefix: prefix,
      nextPrefix: spaces(prefix.length),
      content: match[5],
      contentColumn: prefix.length,
      isList: true,
      isQuote: false
    };
  }

  function matchQuoteLine(line) {
    var match = line.match(/^(\s*(?:>\s*)+)(.*)$/);

    if (!match) {
      return null;
    }

    return {
      prefix: match[1],
      content: match[2]
    };
  }

  function matchPlainLine(line) {
    var match = line.match(/^( *)/);
    var indent = match ? match[1].length : 0;

    if (indent >= 4) {
      return null;
    }

    return {
      firstPrefix: match[1],
      nextPrefix: match[1],
      content: line.slice(indent),
      contentColumn: indent,
      isList: false,
      isQuote: false
    };
  }

  /*
   * Split into words, but keep inline code spans as single tokens so spaces
   * inside backticks are preserved.
   */
  function tokenize(content) {
    var tokens = [];
    var current = "";
    var inCode = false;
    var index;
    var ch;

    for (index = 0; index < content.length; index += 1) {
      ch = content.charAt(index);

      if (ch === "`") {
        inCode = !inCode;
        current += ch;
        continue;
      }

      if (!inCode && /\s/.test(ch)) {
        if (current) {
          tokens.push(current);
          current = "";
        }

        continue;
      }

      current += ch;
    }

    if (current) {
      tokens.push(current);
    }

    return tokens;
  }

  /*
   * Greedy wrap over token arrays. A token longer than the width is never
   * split; it gets its own line and may overflow past the width. This keeps
   * URLs and paths intact, with their trailing punctuation attached.
   */
  function wrapTokenArrays(tokens, firstPrefixLen, nextPrefixLen, width) {
    var lines = [];
    var current = [];
    var currentLength = firstPrefixLen;

    tokens.forEach(function (token) {
      var added = current.length === 0
        ? token.length
        : 1 + token.length;

      if (current.length > 0 && currentLength + added > width) {
        lines.push(current);
        current = [token];
        currentLength = nextPrefixLen + token.length;
      } else {
        current.push(token);
        currentLength += added;
      }
    });

    if (current.length) {
      lines.push(current);
    }

    return lines;
  }

  /*
   * Avoid a final line containing only one small word: if possible, move the
   * last word of the previous line down, as long as it still fits the width.
   */
  function balanceTokenLines(lines, nextPrefixLen, width) {
    var guard = 0;

    while (lines.length >= 2 && guard < 1000) {
      guard += 1;

      var last = lines[lines.length - 1];
      var previous = lines[lines.length - 2];

      if (last.length !== 1 || previous.length < 2) {
        break;
      }

      var moved = previous[previous.length - 1];
      var newLastLength =
        nextPrefixLen + moved.length + 1 + last[0].length;

      if (newLastLength > width) {
        break;
      }

      previous.pop();
      last.unshift(moved);
    }

    return lines;
  }

  function renderTokenLines(lines, firstPrefix, nextPrefix) {
    return lines.map(function (tokens, index) {
      var prefix = index === 0 ? firstPrefix : nextPrefix;
      return prefix + tokens.join(" ");
    });
  }

  function collectQuoteBlock(lines, start) {
    var first = matchQuoteLine(lines[start]);

    var info = {
      firstPrefix: first.prefix,
      nextPrefix: first.prefix,
      content: first.content,
      contentColumn: first.prefix.length,
      isList: false,
      isQuote: true
    };

    var block = {
      info: info,
      lines: [lines[start]],
      end: start + 1
    };

    while (block.end < lines.length) {
      var line = lines[block.end];

      if (!line.trim()) {
        break;
      }

      var quote = matchQuoteLine(line);

      if (!quote) {
        break;
      }

      if (!quote.content.trim()) {
        break;
      }

      if (
        isSkippableLine(quote.content, true) ||
        matchListLine(quote.content)
      ) {
        break;
      }

      block.lines.push(line);
      block.end += 1;
    }

    return block;
  }

  function collectListBlock(lines, start, firstInfo) {
    var block = {
      info: firstInfo,
      lines: [lines[start]],
      end: start + 1
    };

    while (block.end < lines.length) {
      var line = lines[block.end];

      if (!line.trim()) {
        break;
      }

      if (isSkippableLine(line, true)) {
        break;
      }

      if (matchListLine(line)) {
        break;
      }

      if (/^\s*>/.test(line) || /^\t/.test(line)) {
        break;
      }

      var indent = leadingIndent(line);

      /*
       * Inside a list item, a line indented to at least content column + 4
       * is an indented code block; leave it untouched. Anything between the
       * content column and that point is a continuation of the item
       * paragraph and is reflowed with the item.
       */
      if (indent >= firstInfo.contentColumn + 4) {
        break;
      }

      if (indent < firstInfo.contentColumn) {
        break;
      }

      block.lines.push(line);
      block.end += 1;
    }

    return block;
  }

  function collectPlainBlock(lines, start) {
    var first = matchPlainLine(lines[start]);

    var block = {
      info: first,
      lines: [lines[start]],
      end: start + 1
    };

    while (block.end < lines.length) {
      var line = lines[block.end];

      if (!line.trim()) {
        break;
      }

      if (isSkippableLine(line, false)) {
        break;
      }

      if (matchListLine(line)) {
        break;
      }

      if (/^\s*>/.test(line)) {
        break;
      }

      block.lines.push(line);
      block.end += 1;
    }

    return block;
  }

  /*
   * Reflow one paragraph block: join all of its lines, split into words, and
   * re-wrap to the width. Hard breaks (two trailing spaces) split the block
   * into segments that are wrapped separately and keep their trailing
   * two spaces on the last line of the segment.
   */
  function reflowBlock(block, width) {
    var info = block.info;
    var segments = [];
    var hardFlags = [];
    var current = [];

    block.lines.forEach(function (blockLine, index) {
      var content;

      if (index === 0) {
        content = info.content;
      } else if (info.isQuote) {
        var quote = matchQuoteLine(blockLine);
        content = quote
          ? quote.content
          : blockLine.replace(/^\s+/, "");
      } else {
        content = blockLine.replace(/^\s+/, "");
      }

      var hardBreak = / {2,}$/.test(content);

      if (hardBreak) {
        content = content.replace(/ {2,}$/, "");
      }

      var tokens = tokenize(content);
      var tokenIndex;

      for (tokenIndex = 0; tokenIndex < tokens.length; tokenIndex += 1) {
        current.push(tokens[tokenIndex]);
      }

      if (hardBreak || index === block.lines.length - 1) {
        if (current.length) {
          segments.push(current);
          hardFlags.push(hardBreak);
        }

        current = [];
      }
    });

    var output = [];

    segments.forEach(function (tokens, segmentIndex) {
      var isFirst = segmentIndex === 0;
      var firstPrefix = isFirst
        ? info.firstPrefix
        : info.nextPrefix;
      var firstPrefixLen = firstPrefix.length;
      var nextPrefixLen = info.nextPrefix.length;

      var tokenLines = wrapTokenArrays(
        tokens,
        firstPrefixLen,
        nextPrefixLen,
        width
      );

      tokenLines = balanceTokenLines(
        tokenLines,
        nextPrefixLen,
        width
      );

      var rendered = renderTokenLines(
        tokenLines,
        firstPrefix,
        info.nextPrefix
      );

      if (hardFlags[segmentIndex] && rendered.length) {
        rendered[rendered.length - 1] += "  ";
      }

      output.push.apply(output, rendered);
    });

    return output;
  }

  function wrapMarkdownSource(source, width) {
    width = Math.max(20, Number(width) || DEFAULT_WIDTH);

    var newline =
      source.indexOf("\r\n") !== -1 ? "\r\n" : "\n";
    var lines = source.split(/\r?\n/);
    var output = [];
    var fence = null;
    var inFrontMatter = false;
    var inHtmlComment = false;
    var index = 0;
    var line;
    var match;
    var quote;
    var list;
    var block;

    while (index < lines.length) {
      line = lines[index];

      if (index === 0 && line.trim() === "---") {
        inFrontMatter = true;
        output.push(line);
        index += 1;
        continue;
      }

      if (inFrontMatter) {
        output.push(line);

        if (
          index > 0 &&
          (/^\s*---\s*$/.test(line) ||
            /^\s*\.\.\.\s*$/.test(line))
        ) {
          inFrontMatter = false;
        }

        index += 1;
        continue;
      }

      if (inHtmlComment) {
        output.push(line);

        if (line.indexOf("-->") !== -1) {
          inHtmlComment = false;
        }

        index += 1;
        continue;
      }

      if (
        line.indexOf("<!--") !== -1 &&
        line.indexOf("-->") === -1
      ) {
        inHtmlComment = true;
        output.push(line);
        index += 1;
        continue;
      }

      if (fence) {
        output.push(line);

        if (
          new RegExp(
            "^\\s{0,3}[" +
              fence.character +
              "]{" +
              fence.length +
              ",}\\s*$"
          ).test(line)
        ) {
          fence = null;
        }

        index += 1;
        continue;
      }

      match = line.match(/^\s{0,3}(`{3,}|~{3,})/);

      if (match) {
        fence = {
          character: match[1].charAt(0),
          length: match[1].length
        };

        output.push(line);
        index += 1;
        continue;
      }

      if (!line.trim() || isSkippableLine(line, false)) {
        output.push(line);
        index += 1;
        continue;
      }

      quote = matchQuoteLine(line);

      if (quote) {
        if (
          isSkippableLine(quote.content, true) ||
          matchListLine(quote.content)
        ) {
          output.push(line);
          index += 1;
          continue;
        }

        block = collectQuoteBlock(lines, index);
        output.push.apply(output, reflowBlock(block, width));
        index = block.end;
        continue;
      }

      list = matchListLine(line);

      if (list) {
        block = collectListBlock(lines, index, list);
        output.push.apply(output, reflowBlock(block, width));
        index = block.end;
        continue;
      }

      block = collectPlainBlock(lines, index);
      output.push.apply(output, reflowBlock(block, width));
      index = block.end;
    }

    return output.join(newline);
  }

  function findControl() {
    var element =
      document.getElementById("wrap80") ||
      document.getElementById("wrap80Toggle") ||
      document.getElementById("wrap80Checkbox") ||
      document.querySelector('input[name="wrap80"]') ||
      document.querySelector('input[data-setting="wrap80"]');

    if (element) {
      return element;
    }

    var labels = document.querySelectorAll("label");
    var index;
    var text;

    for (index = 0; index < labels.length; index += 1) {
      text = labels[index].textContent || "";

      if (/wrap/i.test(text) && /80/.test(text)) {
        element = labels[index].querySelector(
          'input[type="checkbox"]'
        );

        if (element) {
          return element;
        }
      }
    }

    return null;
  }

  function attachControl() {
    var found = findControl();

    if (found === control) {
      return Boolean(control);
    }

    control = found;

    if (!control) {
      return false;
    }

    control.checked = enabled;

    control.addEventListener("change", function () {
      enabled = Boolean(control.checked);
      writePreference(enabled);

      if (enabled) {
        scheduleApply(0);
      }
    });

    return true;
  }

  function isFormatTrigger(target) {
    if (!target || !target.closest) {
      return false;
    }

    var element = target.closest(
      "#formatBtn, button, [role='button']"
    );

    if (!element) {
      return false;
    }

    if (
      element.id === "formatBtn" ||
      element.id === "formatButton" ||
      element.getAttribute("data-action") === "format"
    ) {
      return true;
    }

    return (
      element.tagName === "BUTTON" &&
      /^\s*format\s*$/i.test(element.textContent || "")
    );
  }

  function bindFormatTriggers() {
    document.addEventListener(
      "click",
      function (event) {
        if (enabled && isFormatTrigger(event.target)) {
          scheduleApply(50);
        }
      },
      true
    );

    document.addEventListener(
      "keydown",
      function (event) {
        if (
          enabled &&
          event.altKey &&
          event.shiftKey &&
          String(event.key || "").toLowerCase() === "f"
        ) {
          scheduleApply(60);
        }
      },
      true
    );
  }

  function positionAt(text, offset) {
    var lines = text.slice(0, offset).split("\n");

    return {
      line: lines.length - 1,
      column: lines[lines.length - 1].length
    };
  }

  function offsetAt(text, line, column) {
    var lines = text.split("\n");
    var index;
    var offset = 0;

    line = Math.max(0, Math.min(line, lines.length - 1));

    for (index = 0; index < line; index += 1) {
      offset += lines[index].length + 1;
    }

    return offset + Math.min(column, lines[line].length);
  }

  function commit(text) {
    var oldText = editor.value;
    var wasFocused = document.activeElement === editor;
    var oldStart = editor.selectionStart;
    var oldEnd = editor.selectionEnd;
    var startPosition;
    var endPosition;
    var newStart = oldStart;
    var newEnd = oldEnd;

    if (wasFocused) {
      startPosition = positionAt(oldText, oldStart);
      endPosition = positionAt(oldText, oldEnd);

      newStart = offsetAt(
        text,
        startPosition.line,
        startPosition.column
      );
      newEnd = offsetAt(
        text,
        endPosition.line,
        endPosition.column
      );
    }

    editor.value = text;

    if (wasFocused) {
      try {
        editor.setSelectionRange(newStart, newEnd);
      } catch (error) {
        /* Selection restoration is best-effort. */
      }
    }

    try {
      editor.dispatchEvent(
        new Event("input", {
          bubbles: true
        })
      );
    } catch (error) {
      var fallbackEvent = document.createEvent("Event");
      fallbackEvent.initEvent("input", true, false);
      editor.dispatchEvent(fallbackEvent);
    }

    if (
      global.MarkdownEditor &&
      typeof global.MarkdownEditor.refresh === "function"
    ) {
      global.MarkdownEditor.refresh();
    }

    if (
      global.EditorHighlights &&
      typeof global.EditorHighlights.refresh === "function"
    ) {
      global.EditorHighlights.refresh();
    }

    if (
      global.EditorViewTools &&
      typeof global.EditorViewTools.refresh === "function"
    ) {
      global.EditorViewTools.refresh();
    }
  }

  function apply(force) {
    if (
      applying ||
      !editor ||
      (!enabled && force !== true)
    ) {
      return false;
    }

    try {
      applying = true;

      var oldText = editor.value;
      var newText = wrapMarkdownSource(
        oldText,
        DEFAULT_WIDTH
      );

      state.lastChanged = newText !== oldText;
      state.lastAppliedAt = Date.now();
      state.lastError = "";

      if (state.lastChanged) {
        commit(newText);
      }

      return state.lastChanged;
    } catch (error) {
      state.lastError = String(error);
      return false;
    } finally {
      applying = false;
    }
  }

  function scheduleApply(delay) {
    if (applyTimer) {
      global.clearTimeout(applyTimer);
    }

    applyTimer = global.setTimeout(function () {
      applyTimer = 0;
      apply(false);
    }, delay || 0);
  }

  function setEnabled(value, formatNow) {
    enabled = Boolean(value);
    writePreference(enabled);

    if (control) {
      control.checked = enabled;
    }

    if (enabled && formatNow) {
      scheduleApply(0);
    }

    return enabled;
  }

  function status() {
    return {
      version: VERSION,
      enabled: enabled,
      width: DEFAULT_WIDTH,
      controlFound: Boolean(control),
      controlId: control ? control.id : "",
      controlChecked: control ? control.checked : null,
      mode: "paragraph-reflow",
      visualSoftWrap: false,
      orphanBalancing: true,
      codeSpanPreserving: true,
      lastAppliedAt: state.lastAppliedAt,
      lastChanged: state.lastChanged,
      lastError: state.lastError
    };
  }

  function init() {
    if (initialized) {
      attachControl();
      return;
    }

    editor = document.getElementById("editor");

    if (!editor) {
      initAttempts += 1;

      if (initAttempts <= 200) {
        global.setTimeout(init, 50);
      }

      return;
    }

    initialized = true;
    attachControl();
    bindFormatTriggers();

    global.setTimeout(attachControl, 250);
    global.setTimeout(attachControl, 1000);

    if (global.MutationObserver) {
      var observer = new global.MutationObserver(function () {
        if (!control) {
          attachControl();
        }
      });

      observer.observe(document.documentElement, {
        childList: true,
        subtree: true
      });
    }
  }

  global.EditorWrap80 = {
    version: VERSION,
    apply: function () {
      return apply(true);
    },
    format: function () {
      return apply(true);
    },
    setEnabled: setEnabled,
    isEnabled: function () {
      return enabled;
    },
    wrapText: function (text) {
      return wrapMarkdownSource(text, DEFAULT_WIDTH);
    },
    status: status
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(window);