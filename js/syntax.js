(() => {
  "use strict";

  const editor = document.getElementById("editor");
  const code = document.querySelector(".editor-highlights code");

  if (!editor || !code) return;

  const JS_KEYWORDS = new Set([
    "as",
    "async",
    "await",
    "break",
    "case",
    "catch",
    "class",
    "const",
    "continue",
    "debugger",
    "default",
    "delete",
    "do",
    "else",
    "export",
    "extends",
    "finally",
    "for",
    "from",
    "function",
    "get",
    "if",
    "import",
    "in",
    "instanceof",
    "let",
    "new",
    "of",
    "return",
    "set",
    "static",
    "super",
    "switch",
    "this",
    "throw",
    "try",
    "typeof",
    "var",
    "void",
    "while",
    "with",
    "yield"
  ]);

  const JS_CONSTANTS = new Set([
    "true",
    "false",
    "null",
    "undefined",
    "NaN",
    "Infinity"
  ]);

  const JS_BUILTINS = new Set([
    "Array",
    "Boolean",
    "console",
    "Date",
    "document",
    "Error",
    "JSON",
    "Map",
    "Math",
    "Number",
    "Object",
    "Promise",
    "Reflect",
    "RegExp",
    "Set",
    "String",
    "Symbol",
    "window"
  ]);

  let frame = 0;
  let observer;

  function add(tokens, text, className) {
    if (!text) return;

    const previous = tokens[tokens.length - 1];

    if (previous && previous.className === className) {
      previous.text += text;
    } else {
      tokens.push({ text, className });
    }
  }

  function append(tokens, additions) {
    for (const token of additions) {
      add(tokens, token.text, token.className);
    }
  }

  function jsLikeTokens(line, language) {
    const tokens = [];

    const pattern =
      /(\s+)|(\/\/.*$|\/\*.*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(-?(?:0x[\da-f]+|\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)|([A-Za-z_$][\w$]*)|([{}()\[\],.;:])|([=+\-*\/%!<>?&|^~]+)|([\s\S])/gi;

    let match;

    while ((match = pattern.exec(line))) {
      if (match[1]) {
        add(tokens, match[0], "");
      } else if (match[2]) {
        add(tokens, match[0], "tok-comment");
      } else if (match[3]) {
        const isProperty = /^\s*:/.test(
          line.slice(pattern.lastIndex)
        );

        add(
          tokens,
          match[0],
          isProperty
            ? "tok-property"
            : "tok-string"
        );
      } else if (match[4]) {
        add(tokens, match[0], "tok-number");
      } else if (match[5]) {
        const word = match[0];
        const lower = word.toLowerCase();

        if (language === "json") {
          add(
            tokens,
            word,
            /^(?:true|false|null)$/i.test(word)
              ? "tok-keyword"
              : ""
          );
        } else if (JS_KEYWORDS.has(lower)) {
          add(tokens, word, "tok-keyword");
        } else if (JS_CONSTANTS.has(word)) {
          add(tokens, word, "tok-constant");
        } else if (JS_BUILTINS.has(word)) {
          add(tokens, word, "tok-builtin");
        } else if (
          /^\s*\(/.test(line.slice(pattern.lastIndex))
        ) {
          add(tokens, word, "tok-function");
        } else if (/^[A-Z]/.test(word)) {
          add(tokens, word, "tok-builtin");
        } else {
          add(tokens, word, "");
        }
      } else if (match[6]) {
        add(tokens, match[0], "tok-punctuation");
      } else if (match[7]) {
        add(tokens, match[0], "tok-operator");
      } else {
        add(tokens, match[0], "");
      }
    }

    return tokens;
  }

  function attributeTokens(source) {
    const tokens = [];

    const pattern =
      /(\s+)|("[^"]*"|'[^']*')|(=)|(\/)|([^\s=/>]+)/g;

    let match;
    let afterEquals = false;

    while ((match = pattern.exec(source))) {
      if (match[1]) {
        add(tokens, match[0], "");
      } else if (match[2]) {
        add(tokens, match[0], "tok-string");
        afterEquals = false;
      } else if (match[3]) {
        add(tokens, match[0], "tok-operator");
        afterEquals = true;
      } else if (match[4]) {
        add(tokens, match[0], "tok-punctuation");
      } else {
        add(
          tokens,
          match[0],
          afterEquals
            ? "tok-string"
            : "tok-attr"
        );

        afterEquals = false;
      }
    }

    return tokens;
  }

  function htmlTokens(source) {
    const tokens = [];
    let index = 0;

    while (index < source.length) {
      if (source.startsWith("<!--", index)) {
        const close = source.indexOf("-->", index + 4);
        const end = close === -1
          ? source.length
          : close + 3;

        add(
          tokens,
          source.slice(index, end),
          "tok-comment"
        );

        index = end;
        continue;
      }

      if (source[index] === "<") {
        const rest = source.slice(index);

        let match = /^<!doctype\s+[^>]*>/i.exec(rest);

        if (match) {
          add(tokens, match[0], "tok-keyword");
          index += match[0].length;
          continue;
        }

        match =
          /^<(\/?)([A-Za-z][\w:-]*)([\s\S]*?)(\/?)>/.exec(rest);

        if (match) {
          add(tokens, "<", "tok-punctuation");

          if (match[1]) {
            add(tokens, "/", "tok-punctuation");
          }

          add(tokens, match[2], "tok-tag");
          append(tokens, attributeTokens(match[3]));

          if (match[4]) {
            add(tokens, "/", "tok-punctuation");
          }

          add(tokens, ">", "tok-punctuation");
          index += match[0].length;
          continue;
        }
      }

      if (source[index] === "&") {
        const entity =
          /^&(?:#\d+|#x[\da-f]+|[a-z][\w]+);/i.exec(
            source.slice(index)
          );

        if (entity) {
          add(tokens, entity[0], "tok-entity");
          index += entity[0].length;
          continue;
        }
      }

      let end = index + 1;

      while (
        end < source.length &&
        source[end] !== "<" &&
        source[end] !== "&"
      ) {
        end++;
      }

      add(tokens, source.slice(index, end), "");
      index = end;
    }

    return tokens;
  }

  function inlineMarkdownTokens(source) {
    const tokens = [];

    let plain = "";
    let index = 0;

    const flushPlain = () => {
      add(tokens, plain, "");
      plain = "";
    };

    while (index < source.length) {
      const rest = source.slice(index);
      let match;

      if (
        source[index] === "\\" &&
        index + 1 < source.length
      ) {
        flushPlain();

        add(
          tokens,
          source.slice(index, index + 2),
          "tok-escape"
        );

        index += 2;
        continue;
      }

      if (source[index] === "`") {
        const end = source.indexOf("`", index + 1);

        if (end !== -1) {
          flushPlain();

          add(
            tokens,
            source.slice(index, end + 1),
            "tok-code"
          );

          index = end + 1;
          continue;
        }
      }

      match =
        /^(!?)\[([^\]]*)\]\(([^)\s]+)([^)]*)\)/.exec(rest);

      if (match) {
        flushPlain();
        add(
          tokens,
          match[1] + "[",
          "tok-md-marker"
        );
        add(tokens, match[2], "tok-link");
        add(tokens, "](", "tok-punctuation");
        add(tokens, match[3], "tok-url");
        add(
          tokens,
          match[4] + ")",
          "tok-punctuation"
        );

        index += match[0].length;
        continue;
      }

      match = /^<(?:https?:\/\/|mailto:)[^>]+>/.exec(rest);

      if (match) {
        flushPlain();
        add(tokens, match[0], "tok-url");
        index += match[0].length;
        continue;
      }

      match =
        /^<!--[\s\S]*?-->/.exec(rest) ||
        /^<\/?[A-Za-z][^>]*>/.exec(rest);

      if (match) {
        flushPlain();
        append(tokens, htmlTokens(match[0]));
        index += match[0].length;
        continue;
      }

      if (source.startsWith("{{", index)) {
        const end = source.indexOf("}}", index + 2);

        if (end !== -1) {
          flushPlain();

          add(
            tokens,
            source.slice(index, end + 2),
            "tok-template"
          );

          index = end + 2;
          continue;
        }
      }

      if (source.startsWith("{%", index)) {
        const end = source.indexOf("%}", index + 2);

        if (end !== -1) {
          flushPlain();

          add(
            tokens,
            source.slice(index, end + 2),
            "tok-template"
          );

          index = end + 2;
          continue;
        }
      }

      if (
        source.startsWith("**", index) ||
        source.startsWith("__", index)
      ) {
        const marker = source.slice(index, index + 2);
        const end = source.indexOf(marker, index + 2);

        if (end !== -1) {
          flushPlain();

          add(
            tokens,
            source.slice(index, end + 2),
            "tok-strong"
          );

          index = end + 2;
          continue;
        }
      }

      if (source.startsWith("~~", index)) {
        const end = source.indexOf("~~", index + 2);

        if (end !== -1) {
          flushPlain();

          add(
            tokens,
            source.slice(index, end + 2),
            "tok-strike"
          );

          index = end + 2;
          continue;
        }
      }

      if (
        source[index] === "*" ||
        source[index] === "_"
      ) {
        const marker = source[index];
        const end = source.indexOf(marker, index + 1);

        if (end > index + 1) {
          flushPlain();

          add(
            tokens,
            source.slice(index, end + 1),
            "tok-emphasis"
          );

          index = end + 1;
          continue;
        }
      }

      match =
        /^&(?:#\d+|#x[\da-f]+|[a-z][\w]+);/i.exec(rest);

      if (match) {
        flushPlain();
        add(tokens, match[0], "tok-entity");
        index += match[0].length;
        continue;
      }

      if (source[index] === "|") {
        flushPlain();
        add(tokens, "|", "tok-punctuation");
        index++;
        continue;
      }

      plain += source[index];
      index++;
    }

    flushPlain();
    return tokens;
  }

  function markdownTokens(line) {
    let match;

    if (!line) return [];

    match = /^(\s{0,3})(#{1,6})([ \t]+)(.*)$/.exec(line);

    if (match) {
      return [
        {
          text: match[1],
          className: ""
        },
        {
          text: match[2],
          className: "tok-md-marker"
        },
        {
          text: match[3],
          className: ""
        },
        {
          text: match[4],
          className: "tok-heading"
        }
      ];
    }

    if (
      /^\s{0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/
        .test(line)
    ) {
      return [
        {
          text: line,
          className: "tok-md-marker"
        }
      ];
    }

    match = /^(\s*>+\s?)(.*)$/.exec(line);

    if (match) {
      const tokens = [
        {
          text: match[1],
          className: "tok-md-marker"
        }
      ];

      append(tokens, inlineMarkdownTokens(match[2]));
      return tokens;
    }

    match = /^(\s*)([-+*]|\d+[.)])([ \t]+)(.*)$/.exec(line);

    if (match) {
      const tokens = [
        {
          text: match[1],
          className: ""
        },
        {
          text: match[2],
          className: "tok-md-marker"
        },
        {
          text: match[3],
          className: ""
        }
      ];

      append(tokens, inlineMarkdownTokens(match[4]));
      return tokens;
    }

    if (/^\s{0,3}(?:=+|-+)\s*$/.test(line)) {
      return [
        {
          text: line,
          className: "tok-heading"
        }
      ];
    }

    if (
      line.includes("|") &&
      /^\s*\|?[\s:|-]+\|?\s*$/.test(line)
    ) {
      return [
        {
          text: line,
          className: "tok-md-marker"
        }
      ];
    }

    return inlineMarkdownTokens(line);
  }

  function normalizeLanguage(language) {
    const value = (language || "").toLowerCase();

    if (
      [
        "js",
        "javascript",
        "jsx",
        "mjs",
        "cjs",
        "node",
        "ts"
      ].includes(value)
    ) {
      return "js";
    }

    if (["json", "jsonc", "json5"].includes(value)) {
      return "json";
    }

    if (
      ["html", "htm", "xml", "svg", "xhtml"].includes(value)
    ) {
      return "html";
    }

    return "text";
  }

  function codeTokens(line, language) {
    if (language === "js" || language === "json") {
      return jsLikeTokens(line, language);
    }

    if (language === "html") {
      return htmlTokens(line);
    }

    return line
      ? [
          {
            text: line,
            className: "tok-code"
          }
        ]
      : [];
  }

  function buildRanges(text) {
    const ranges = [];
    const lines = text.split("\n");

    let offset = 0;
    let fence = null;

    for (const line of lines) {
      let tokens;

      const opening = !fence
        ? /^\s{0,3}(`{3,}|~{3,})[ \t]*([^\s`~]+)?/.exec(line)
        : null;

      if (opening) {
        fence = {
          marker: opening[1][0],
          size: opening[1].length,
          language: normalizeLanguage(opening[2])
        };

        tokens = [
          {
            text: line,
            className: "tok-code-fence"
          }
        ];
      } else if (fence) {
        const closing =
          /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(line);

        if (
          closing &&
          closing[1][0] === fence.marker &&
          closing[1].length >= fence.size
        ) {
          tokens = [
            {
              text: line,
              className: "tok-code-fence"
            }
          ];

          fence = null;
        } else {
          tokens = codeTokens(line, fence.language);
        }
      } else {
        tokens = markdownTokens(line);
      }

      let column = 0;

      for (const token of tokens) {
        const end = column + token.text.length;

        if (token.className && end > column) {
          ranges.push({
            start: offset + column,
            end: offset + end,
            className: token.className
          });
        }

        column = end;
      }

      offset += line.length + 1;
    }

    return ranges;
  }

  function processBackdrop() {
    const ranges = buildRanges(code.textContent);

    const walker = document.createTreeWalker(
      code,
      NodeFilter.SHOW_TEXT
    );

    const nodes = [];

    while (walker.nextNode()) {
      nodes.push(walker.currentNode);
    }

    let offset = 0;
    let rangeCursor = 0;

    for (const node of nodes) {
      const start = offset;
      const end = start + node.data.length;

      offset = end;

      if (
        !node.data ||
        node.parentElement?.closest(".syntax-token")
      ) {
        continue;
      }

      while (
        rangeCursor < ranges.length &&
        ranges[rangeCursor].end <= start
      ) {
        rangeCursor++;
      }

      const active = [];

      for (
        let index = rangeCursor;
        index < ranges.length &&
        ranges[index].start < end;
        index++
      ) {
        if (ranges[index].end > start) {
          active.push(ranges[index]);
        }
      }

      if (!active.length) continue;

      const points = new Set([
        0,
        node.data.length
      ]);

      for (const range of active) {
        points.add(
          Math.max(0, range.start - start)
        );

        points.add(
          Math.min(node.data.length, range.end - start)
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
        const globalStart = start + from;
        const globalEnd = start + to;

        const range = active.find(item =>
          item.start <= globalStart &&
          item.end >= globalEnd
        );

        if (range) {
          const span = document.createElement("span");

          span.className =
            `syntax-token ${range.className}`;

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

    document.body.classList.add("syntax-ready");
  }

  function run() {
    frame = 0;
    observer.disconnect();

    try {
      processBackdrop();
    } catch (error) {
      console.error(
        "Syntax highlighting failed:",
        error
      );

      document.body.classList.remove("syntax-ready");

      for (const span of code.querySelectorAll(
        ".syntax-token"
      )) {
        span.replaceWith(
          document.createTextNode(span.textContent)
        );
      }
    } finally {
      observer.observe(code, {
        childList: true,
        subtree: true
      });
    }
  }

  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(run);
  }

  observer = new MutationObserver(schedule);

  observer.observe(code, {
    childList: true,
    subtree: true
  });

  editor.addEventListener("input", schedule);
  window.addEventListener("editor:change", schedule);

  schedule();
})();