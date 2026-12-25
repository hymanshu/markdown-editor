(() => {
  "use strict";

  const STORAGE_KEY = "offline-markdown-format-indent-v1";
  const WRAP_WIDTH = 80;
  const MIN_WRAP_WIDTH = 20;

  const VOID_TAGS = new Set([
    "area", "base", "br", "col", "embed", "hr", "img",
    "input", "link", "meta", "param", "source", "track", "wbr"
  ]);

  const INLINE_TAGS = new Set([
    "a", "abbr", "b", "bdi", "bdo", "cite", "code", "data",
    "dfn", "em", "i", "kbd", "label", "mark", "q", "s",
    "samp", "small", "span", "strong", "sub", "sup", "time",
    "u", "var"
  ]);

  const RAW_TAGS = new Set([
    "pre", "script", "style", "textarea"
  ]);

  const BLOCK_TAGS = new Set([
    "address", "article", "aside", "audio", "blockquote", "canvas",
    "dd", "details", "dialog", "div", "dl", "dt", "fieldset",
    "figcaption", "figure", "footer", "form", "h1", "h2", "h3",
    "h4", "h5", "h6", "header", "hgroup", "hr", "iframe", "img",
    "li", "main", "nav", "ol", "p", "pre", "script", "section",
    "style", "table", "tbody", "td", "textarea", "tfoot", "th",
    "thead", "tr", "ul", "video"
  ]);

  const $ = id => document.getElementById(id);

  function spaces(count) {
    return " ".repeat(Math.max(0, count));
  }

  function splitLeading(line, tabSize = 4) {
    const prefix = (line.match(/^[ \t]*/) || [""])[0];
    let columns = 0;

    for (const character of prefix) {
      if (character === "\t") {
        columns += tabSize - (columns % tabSize);
      } else {
        columns += 1;
      }
    }

    return {
      columns,
      text: line.slice(prefix.length)
    };
  }

  function dedentLines(lines, tabSize) {
    const prepared = lines.map(line => {
      if (!line.trim()) return null;

      const parsed = splitLeading(line, tabSize);

      return {
        columns: parsed.columns,
        text: parsed.text.replace(/[ \t]+$/g, "")
      };
    });

    const columns = prepared
      .filter(Boolean)
      .map(item => item.columns);

    const minimum = columns.length ? Math.min(...columns) : 0;

    return prepared.map(item => {
      if (!item) return "";

      return (
        spaces(Math.max(0, item.columns - minimum)) +
        item.text
      );
    });
  }

  function wrapTokens(text) {
    return String(text).match(
      /`[^`\n]*`|!?\[[^\]\n]*\]\([^)\n]*\)|<[^>\n]+>|\{\{[^}\n]+\}\}|\{%[^%\n]+%\}|\S+/g
    ) || [];
  }

  function wrapWords(text, firstWidth, nextWidth) {
    const words = wrapTokens(String(text).trim());

    if (!words.length) return [""];

    let width = Math.max(MIN_WRAP_WIDTH, firstWidth);
    const followingWidth = Math.max(MIN_WRAP_WIDTH, nextWidth);
    const lines = [];
    let current = "";

    for (const word of words) {
      if (!current) {
        current = word;
        continue;
      }

      if (current.length + 1 + word.length <= width) {
        current += " " + word;
      } else {
        lines.push(current);
        current = word;
        width = followingWidth;
      }
    }

    if (current) lines.push(current);

    return lines;
  }

  function getFence(text) {
    const match = text.match(/^(`{3,}|~{3,})(.*)$/);

    if (!match) return null;

    return {
      marker: match[1],
      character: match[1][0],
      length: match[1].length,
      info: match[2].trim()
    };
  }

  function isFenceClose(text, opening) {
    const match = text.trim().match(/^(`{3,}|~{3,})\s*$/);

    return Boolean(
      match &&
      match[1][0] === opening.character &&
      match[1].length >= opening.length
    );
  }

  function collectFence(lines, start) {
    const opening = getFence(
      splitLeading(lines[start]).text.trim()
    );

    if (!opening) {
      return { end: start + 1, opening: null };
    }

    let end = start + 1;

    while (end < lines.length) {
      const text = splitLeading(lines[end]).text;

      if (isFenceClose(text, opening)) {
        end += 1;
        break;
      }

      end += 1;
    }

    return { end, opening };
  }

  function normalizeLanguage(info) {
    let value = (info || "").trim().split(/\s+/)[0] || "";

    value = value
      .replace(/^\{/, "")
      .replace(/\}$/, "")
      .replace(/^\./, "")
      .replace(/^language-/i, "")
      .toLowerCase();

    const aliases = {
      js: "javascript",
      jsx: "javascript",
      mjs: "javascript",
      cjs: "javascript",
      node: "javascript",
      ts: "typescript",
      jsonc: "json",
      json5: "json",
      yml: "yaml",
      htm: "html",
      xhtml: "html",
      xml: "html",
      svg: "html",
      md: "markdown",
      "c++": "cpp",
      cs: "csharp"
    };

    return aliases[value] || value;
  }

  function scanCodeLine(text, state) {
    let delta = 0;
    let index = 0;

    while (index < text.length) {
      const character = text[index];
      const next = text[index + 1];

      if (state.blockComment) {
        if (character === "*" && next === "/") {
          state.blockComment = false;
          index += 2;
        } else {
          index += 1;
        }
        continue;
      }

      if (state.template) {
        if (character === "\\") {
          index += 2;
          continue;
        }

        if (character === "`") {
          state.template = false;
        }

        index += 1;
        continue;
      }

      if (character === "/" && next === "/") {
        break;
      }

      if (character === "/" && next === "*") {
        state.blockComment = true;
        index += 2;
        continue;
      }

      if (character === "'" || character === '"') {
        const quote = character;
        index += 1;

        while (index < text.length) {
          if (text[index] === "\\") {
            index += 2;
            continue;
          }

          if (text[index] === quote) {
            index += 1;
            break;
          }

          index += 1;
        }

        continue;
      }

      if (character === "`") {
        state.template = true;
        index += 1;
        continue;
      }

      if (
        character === "(" ||
        character === "[" ||
        character === "{"
      ) {
        delta += 1;
      } else if (
        character === ")" ||
        character === "]" ||
        character === "}"
      ) {
        delta -= 1;
      }

      index += 1;
    }

    return delta;
  }

  function formatBraceCode(lines, indentSize, baseIndent) {
    const source = dedentLines(lines, indentSize);
    const state = {
      blockComment: false,
      template: false
    };

    const output = [];
    let depth = 0;
    let caseOpen = false;

    for (const raw of source) {
      if (!raw.trim()) {
        output.push("");
        continue;
      }

      const trimmed = raw.trim();

      if (state.template || state.blockComment) {
        output.push(
          spaces(baseIndent) +
          raw.replace(/[ \t]+$/g, "")
        );
        scanCodeLine(trimmed, state);
        continue;
      }

      const isCase =
        /^(?:case\b[\s\S]*:|default:)/.test(trimmed);

      if (isCase && caseOpen) {
        depth = Math.max(0, depth - 1);
        caseOpen = false;
      }

      if (caseOpen && /^[)\]}]/.test(trimmed)) {
        depth = Math.max(0, depth - 1);
        caseOpen = false;
      }

      const leadingClosers =
        (trimmed.match(/^[)\]}]+/) || [""])[0].length;

      const outputDepth = Math.max(
        0,
        depth - leadingClosers
      );

      output.push(
        spaces(baseIndent + outputDepth * indentSize) +
        trimmed
      );

      const delta = scanCodeLine(trimmed, state);
      depth = Math.max(0, depth + delta);

      if (isCase) {
        depth += 1;
        caseOpen = true;
      }
    }

    return output;
  }

  function isYamlBlockScalar(text) {
    return (
      /:\s*[|>][+-]?(?:\s+#.*)?\s*$/.test(text) ||
      /^-\s*[|>][+-]?(?:\s+#.*)?\s*$/.test(text)
    );
  }

  function formatYaml(lines, indentSize, baseIndent) {
    const source = dedentLines(lines, indentSize);
    const output = [];

    let stack = [];
    let previous = null;
    let indentless = null;

    for (let index = 0; index < source.length; index += 1) {
      const raw = source[index];

      if (!raw.trim()) {
        output.push("");
        continue;
      }

      const parsed = splitLeading(raw, indentSize);
      const columns = parsed.columns;
      let text = parsed.text.replace(/[ \t]+$/g, "");

      if (!text) {
        output.push("");
        continue;
      }

      if (/^(?:---|\.\.\.)\s*$/.test(text)) {
        stack = [];
        previous = null;
        indentless = null;
        output.push(spaces(baseIndent) + text.trim());
        continue;
      }

      const isComment = text.startsWith("#");
      let level;

      if (indentless) {
        if (columns === indentless.parentRaw) {
          if (/^-(?:\s+|$)/.test(text)) {
            level = indentless.level;
          } else {
            indentless = null;
          }
        } else if (columns > indentless.parentRaw) {
          const extra = Math.max(
            1,
            Math.round(
              (columns - indentless.parentRaw) / indentSize
            )
          );
          level = indentless.level + extra;
        } else {
          indentless = null;
        }
      }

      if (level === undefined) {
        if (!stack.length) {
          stack.push({ raw: columns, level: 0 });
          level = 0;
        } else {
          let top = stack[stack.length - 1];

          if (columns > top.raw) {
            level = top.level + 1;
            stack.push({ raw: columns, level });
          } else if (columns === top.raw) {
            level = top.level;
          } else {
            while (
              stack.length > 1 &&
              columns < stack[stack.length - 1].raw
            ) {
              stack.pop();
            }

            top = stack[stack.length - 1];

            if (columns === top.raw) {
              level = top.level;
            } else if (columns > top.raw) {
              level = top.level + 1;
              stack.push({ raw: columns, level });
            } else {
              stack = [{ raw: columns, level: 0 }];
              level = 0;
            }
          }
        }
      }

      if (
        !isComment &&
        previous &&
        columns === previous.columns &&
        previous.text.endsWith(":") &&
        /^-(?:\s+|$)/.test(text)
      ) {
        level = previous.level + 1;
        indentless = {
          parentRaw: columns,
          level
        };
        stack = [{
          raw: previous.columns,
          level: previous.level
        }];
      }

      text = text
        .replace(/^-(?=\S)/, "- ")
        .replace(/^-\s+/, "- ");

      output.push(
        spaces(baseIndent + level * indentSize) + text
      );

      if (!isComment) {
        previous = {
          columns,
          level,
          text
        };
      }

      if (!isComment && isYamlBlockScalar(text)) {
        const parentRaw = columns;
        const content = [];
        let nextIndex = index + 1;

        while (nextIndex < source.length) {
          if (!source[nextIndex].trim()) {
            content.push("");
            nextIndex += 1;
            continue;
          }

          const next = splitLeading(
            source[nextIndex],
            indentSize
          );

          if (next.columns <= parentRaw) break;

          content.push(source[nextIndex]);
          nextIndex += 1;
        }

        if (content.length) {
          const nonblank = content.filter(line => line.trim());
          const minimum = nonblank.length
            ? Math.min(
                ...nonblank.map(
                  line => splitLeading(line, indentSize).columns
                )
              )
            : parentRaw + indentSize;

          for (const line of content) {
            if (!line.trim()) {
              output.push("");
              continue;
            }

            const contentLine = splitLeading(line, indentSize);

            output.push(
              spaces(
                baseIndent +
                (level + 1) * indentSize +
                Math.max(0, contentLine.columns - minimum)
              ) +
              contentLine.text.replace(/[ \t]+$/g, "")
            );
          }

          index = nextIndex - 1;
        }
      }

      if (
        !isComment &&
        /^-\s+[^:]+:\s*$/.test(text)
      ) {
        stack.push({
          raw: columns + 2,
          level: level + 1
        });
      }
    }

    return output;
  }

  function formatJson(lines, indentSize, baseIndent) {
    const source = dedentLines(lines, indentSize);

    try {
      const value = JSON.parse(source.join("\n"));

      return JSON.stringify(value, null, indentSize)
        .split("\n")
        .map(line => spaces(baseIndent) + line);
    } catch {
      return formatBraceCode(source, indentSize, baseIndent);
    }
  }

  function getBlockHtmlTag(text) {
    const match = text.match(
      /^<([A-Za-z][\w:-]*)\b[^>]*>/
    );

    if (!match) return null;

    const tag = match[1].toLowerCase();
    return BLOCK_TAGS.has(tag) ? tag : null;
  }

  function collectHtmlBlock(lines, start) {
    const first = splitLeading(lines[start]).text.trim();
    const tag = getBlockHtmlTag(first);

    if (!tag) return start + 1;

    if (
      VOID_TAGS.has(tag) ||
      /\/\s*>$/.test(first)
    ) {
      return start + 1;
    }

    if (RAW_TAGS.has(tag)) {
      const closing = new RegExp(
        `</${tag}\\s*>`,
        "i"
      );

      for (let index = start + 1; index < lines.length; index += 1) {
        if (closing.test(lines[index])) {
          return index + 1;
        }
      }
    }

    let limit = start + 1;

    while (
      limit < lines.length &&
      lines[limit].trim()
    ) {
      limit += 1;
    }

    let depth = 0;
    const tokenPattern = new RegExp(
      `<\\/?${tag}\\b[^>]*>`,
      "gi"
    );

    for (let index = start; index < limit; index += 1) {
      const text = splitLeading(lines[index]).text
        .replace(/<!--[\s\S]*?-->/g, "");

      const tokens = text.match(tokenPattern) || [];

      for (const token of tokens) {
        if (/^<\//.test(token)) {
          depth -= 1;
        } else if (!/\/\s*>$/.test(token)) {
          depth += 1;
        }
      }

      if (depth <= 0) {
        return index + 1;
      }
    }

    return limit;
  }

  function htmlTokens(text) {
    const cleaned = text
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<!doctype[^>]*>/gi, "");

    const tokens = [];
    const pattern =
      /<\/?([A-Za-z][\w:-]*)(?:\s[^<>]*?)?(\/?)>/g;

    let match;

    while ((match = pattern.exec(cleaned))) {
      tokens.push({
        tag: match[1].toLowerCase(),
        closing: match[0].startsWith("</"),
        selfClosing: Boolean(match[2])
      });
    }

    return tokens;
  }

  function formatHtmlBlock(lines, indentSize, baseIndent) {
    const source = dedentLines(lines, indentSize);
    const output = [];
    const stack = [];

    function closeTag(tag) {
      for (let index = stack.length - 1; index >= 0; index -= 1) {
        if (stack[index] === tag) {
          stack.length = index;
          return true;
        }
      }
      return false;
    }

    function optionalClose(tag) {
      const top = () => stack[stack.length - 1];

      if (tag === "li") {
        while (top() === "li") stack.pop();
      } else if (tag === "dt" || tag === "dd") {
        while (top() === "dt" || top() === "dd") stack.pop();
      } else if (tag === "p") {
        if (top() === "p") stack.pop();
      } else if (tag === "td" || tag === "th") {
        while (top() === "td" || top() === "th") stack.pop();
      } else if (tag === "tr") {
        while (
          top() === "td" ||
          top() === "th" ||
          top() === "tr"
        ) {
          stack.pop();
        }
      } else if (tag === "option") {
        if (top() === "option") stack.pop();
      }
    }

    for (let index = 0; index < source.length; index += 1) {
      const raw = source[index];

      if (!raw.trim()) {
        output.push("");
        continue;
      }

      const text = raw.trim();

      const rawOpen = text.match(
        /^<([A-Za-z][\w:-]*)\b[^>]*>$/
      );

      if (rawOpen) {
        const rawTag = rawOpen[1].toLowerCase();
        const alreadyClosed = new RegExp(
          `</${rawTag}\\s*>`,
          "i"
        ).test(text);

        if (RAW_TAGS.has(rawTag) && !alreadyClosed) {
          const closing = new RegExp(
            `</${rawTag}\\s*>`,
            "i"
          );

          let endIndex = index + 1;

          while (
            endIndex < source.length &&
            !closing.test(source[endIndex])
          ) {
            endIndex += 1;
          }

          if (endIndex < source.length) {
            const openDepth = stack.length;

            output.push(
              spaces(baseIndent + openDepth * indentSize) +
              text
            );

            const content = source.slice(index + 1, endIndex);

            if (rawTag === "script" || rawTag === "style") {
              output.push(
                ...formatBraceCode(
                  content,
                  indentSize,
                  baseIndent + (openDepth + 1) * indentSize
                )
              );
            } else {
              const preserved = dedentLines(content, indentSize);

              for (const line of preserved) {
                output.push(
                  line
                    ? spaces(
                        baseIndent +
                        (openDepth + 1) * indentSize
                      ) + line
                    : ""
                );
              }
            }

            output.push(
              spaces(baseIndent + openDepth * indentSize) +
              source[endIndex].trim()
            );

            index = endIndex;
            continue;
          }
        }
      }

      let rest = text;
      const leadingClosing =
        /^<\/([A-Za-z][\w:-]*)\s*>\s*/;

      while (true) {
        const match = rest.match(leadingClosing);
        if (!match) break;

        const tag = match[1].toLowerCase();

        if (!INLINE_TAGS.has(tag)) {
          closeTag(tag);
        }

        rest = rest.slice(match[0].length);
      }

      const firstOpen = rest.match(
        /^<([A-Za-z][\w:-]*)\b/
      );

      if (firstOpen) {
        const tag = firstOpen[1].toLowerCase();

        if (!INLINE_TAGS.has(tag) && !VOID_TAGS.has(tag)) {
          optionalClose(tag);
        }
      }

      output.push(
        spaces(baseIndent + stack.length * indentSize) +
        text
      );

      for (const token of htmlTokens(rest)) {
        if (
          INLINE_TAGS.has(token.tag) ||
          VOID_TAGS.has(token.tag)
        ) {
          continue;
        }

        if (token.closing) {
          closeTag(token.tag);
        } else if (!token.selfClosing) {
          optionalClose(token.tag);
          stack.push(token.tag);
        }
      }
    }

    return output;
  }

  function parseTemplateTag(text) {
    const value = text.trim();
    let match = value.match(
      /^\{\{\s*([#/^]?)([A-Za-z][\w-]*)([\s\S]*?)\s*\}\}$/
    );

    if (match) {
      const sigil = match[1];
      const name = match[2].toLowerCase();

      if (sigil === "#" || sigil === "^") {
        return {
          type: "open",
          name,
          style: "handlebars"
        };
      }

      if (sigil === "/") {
        return {
          type: "close",
          name,
          style: "handlebars"
        };
      }

      if (name === "else") {
        return {
          type: "else",
          name,
          style: "handlebars"
        };
      }

      return null;
    }

    match = value.match(
      /^\{%[-+]?\s*([A-Za-z]+)([\s\S]*?)\s*[-+]?%\}$/
    );

    if (!match) return null;

    const name = match[1].toLowerCase();

    if (
      name === "else" ||
      name === "elsif" ||
      name === "elif" ||
      name === "when"
    ) {
      return {
        type: "else",
        name,
        style: "liquid"
      };
    }

    if (name.startsWith("end")) {
      return {
        type: "close",
        name: name.slice(3),
        style: "liquid"
      };
    }

    const openNames = new Set([
      "if", "unless", "for", "case", "capture", "block",
      "macro", "call", "filter", "autoescape", "embed",
      "trans", "spaceless", "verbatim", "apply", "cache",
      "sandbox", "with", "raw", "tablerow"
    ]);

    if (openNames.has(name)) {
      return {
        type: "open",
        name,
        style: "liquid"
      };
    }

    return null;
  }

  function collectTemplateBlock(lines, start, openTag) {
    if (openTag.name === "verbatim" || openTag.name === "raw") {
      const closing = openTag.name === "verbatim"
        ? /^\{%[-+]?\s*endverbatim\s*[-+]?%\}$/
        : /^\{%[-+]?\s*endraw\s*[-+]?%\}$/;

      for (let index = start + 1; index < lines.length; index += 1) {
        if (closing.test(splitLeading(lines[index]).text.trim())) {
          return {
            end: index,
            elseIndices: []
          };
        }
      }

      return null;
    }

    let depth = 1;
    const elseIndices = [];

    for (let index = start + 1; index < lines.length; index += 1) {
      const tag = parseTemplateTag(
        splitLeading(lines[index]).text
      );

      if (!tag) continue;

      if (tag.type === "open") {
        depth += 1;
      } else if (tag.type === "close") {
        depth -= 1;

        if (depth === 0) {
          return {
            end: index,
            elseIndices
          };
        }
      } else if (tag.type === "else" && depth === 1) {
        elseIndices.push(index);
      }
    }

    return null;
  }

  function formatTemplateBlock(
    lines,
    start,
    end,
    elseIndices,
    indentSize,
    baseIndent,
    openTag
  ) {
    const opening = splitLeading(lines[start]).text.trim();
    const closing = splitLeading(lines[end]).text.trim();
    const output = [spaces(baseIndent) + opening];

    if (openTag.name === "verbatim" || openTag.name === "raw") {
      const content = dedentLines(
        lines.slice(start + 1, end),
        indentSize
      );

      for (const line of content) {
        output.push(
          line ? spaces(baseIndent) + line : ""
        );
      }

      output.push(spaces(baseIndent) + closing);
      return output;
    }

    const boundaries = [...elseIndices, end];
    let segmentStart = start + 1;

    for (const boundary of boundaries) {
      output.push(
        ...formatBlocks(
          lines.slice(segmentStart, boundary),
          indentSize,
          baseIndent + indentSize
        )
      );

      if (boundary < end) {
        output.push(
          spaces(baseIndent) +
          splitLeading(lines[boundary]).text.trim()
        );
      }

      segmentStart = boundary + 1;
    }

    output.push(spaces(baseIndent) + closing);
    return output;
  }

  function parseListItem(text) {
    let match = text.match(
      /^(\d+)([.)])[ \t]+(.*)$/
    );

    if (match) {
      return {
        ordered: true,
        number: match[1],
        delimiter: match[2],
        content: match[3]
      };
    }

    match = text.match(
      /^([-+*])(?:[ \t]+(.*))?$/
    );

    if (match) {
      return {
        ordered: false,
        number: "",
        delimiter: "",
        content: match[2] || ""
      };
    }

    return null;
  }

  function listLevel(indent, stack) {
    if (!stack.length) {
      stack.push({ indent, level: 0 });
      return 0;
    }

    let top = stack[stack.length - 1];

    if (indent > top.indent) {
      const level = top.level + 1;
      stack.push({ indent, level });
      return level;
    }

    if (indent === top.indent) {
      return top.level;
    }

    while (
      stack.length > 1 &&
      indent < stack[stack.length - 1].indent
    ) {
      stack.pop();
    }

    top = stack[stack.length - 1];

    if (indent === top.indent) {
      return top.level;
    }

    if (indent > top.indent) {
      const level = top.level + 1;
      stack.push({ indent, level });
      return level;
    }

    stack.push({
      indent,
      level: top.level + 1
    });

    return top.level + 1;
  }

  function isHorizontalRule(text) {
    const compact = text.replace(/\s+/g, "");

    return /^(?:\*{3,}|-{3,}|_{3,})$/.test(compact);
  }

  function isNoWrapBlock(text) {
    return (
      /^\|/.test(text) ||
      /^>/.test(text) ||
      /^\[[^\]]+\]:/.test(text) ||
      /^<[\s\S]*>/.test(text) ||
      /^=+\s*$/.test(text) ||
      /^(?:\{\{| \{%| \{%)[\s\S]*(?:\}\}|%\})$/.test(text)
    );
  }

  function startsBlock(text) {
    return Boolean(
      getFence(text) ||
      parseTemplateTag(text) ||
      isHorizontalRule(text) ||
      /^#{1,6}\s+/.test(text) ||
      parseListItem(text) ||
      getBlockHtmlTag(text) ||
      isNoWrapBlock(text)
    );
  }

  function collectListBlock(lines, start) {
    const base = splitLeading(lines[start]).columns;
    let index = start + 1;

    while (index < lines.length) {
      if (!lines[index].trim()) {
        let next = index;

        while (
          next < lines.length &&
          !lines[next].trim()
        ) {
          next += 1;
        }

        if (next >= lines.length) break;

        const nextLine = splitLeading(lines[next]);
        const nextItem = parseListItem(
          nextLine.text.trim()
        );

        if (
          nextLine.columns > base ||
          (nextItem && nextLine.columns >= base)
        ) {
          index = next;
          continue;
        }

        break;
      }

      const parsed = splitLeading(lines[index]);
      const text = parsed.text.trim();

      if (parseListItem(text)) {
        index += 1;
        continue;
      }

      if (parsed.columns > base) {
        index += 1;
        continue;
      }

      if (
        !startsBlock(text) &&
        index > start &&
        lines[index - 1].trim()
      ) {
        index += 1;
        continue;
      }

      break;
    }

    return index;
  }

  function formatListBlock(lines, indentSize, baseIndent) {
    const items = [];
    const levelStack = [];

    let current = null;
    let pendingBlank = false;

    for (let index = 0; index < lines.length; index += 1) {
      const raw = lines[index];

      if (!raw.trim()) {
        if (current) {
          const last = current.extras[current.extras.length - 1];

          if (!last || last.type !== "blank") {
            current.extras.push({ type: "blank" });
          }
        }

        pendingBlank = true;
        continue;
      }

      const parsed = splitLeading(raw, indentSize);
      const text = parsed.text.trim();
      const itemMatch = parseListItem(text);

      if (itemMatch) {
        current = {
          level: listLevel(parsed.columns, levelStack),
          ordered: itemMatch.ordered,
          number: itemMatch.number,
          delimiter: itemMatch.delimiter,
          text: itemMatch.content.trim(),
          extras: []
        };

        items.push(current);
        pendingBlank = false;
        continue;
      }

      if (!current) continue;

      const fence = getFence(text);

      if (fence) {
        const block = [raw];
        let endIndex = index + 1;

        for (; endIndex < lines.length; endIndex += 1) {
          block.push(lines[endIndex]);

          if (
            isFenceClose(
              splitLeading(lines[endIndex]).text,
              fence
            )
          ) {
            break;
          }
        }

        current.extras.push({
          type: "fence",
          lines: block
        });

        index = endIndex;
        pendingBlank = false;
        continue;
      }

      current.extras.push({
        type: "text",
        text,
        hadBlankBefore: pendingBlank
      });

      pendingBlank = false;
    }

    const output = [];
    const levelBases = [baseIndent];

    let previousLevel = 0;
    let previousContentIndent = baseIndent;

    for (const item of items) {
      let itemBase;

      if (item.level === 0) {
        itemBase = baseIndent;
        levelBases[0] = baseIndent;
      } else if (item.level > previousLevel) {
        itemBase = previousContentIndent;
        levelBases[item.level] = itemBase;
      } else {
        itemBase = levelBases[item.level] ?? baseIndent;
      }

      let prefix;
      let contentIndent;
      let continuationIndent;

      if (item.ordered) {
        const marker = item.number + item.delimiter;

        prefix =
          spaces(itemBase) +
          marker +
          spaces(indentSize);

        contentIndent =
          itemBase + marker.length + indentSize;

        continuationIndent = contentIndent;
      } else {
        prefix =
          spaces(itemBase) +
          "-" +
          spaces(indentSize);

        contentIndent = itemBase + 1 + indentSize;

        /*
         * With four-space indentation this produces:
         * -    Text
         *       continuation
         * matching the supplied example's six-space continuation.
         */
        continuationIndent = contentIndent + 1;
      }

      let mainText = item.text;
      let extraIndex = 0;
      const leadingParts = [];

      while (
        extraIndex < item.extras.length &&
        item.extras[extraIndex].type === "text" &&
        !item.extras[extraIndex].hadBlankBefore
      ) {
        leadingParts.push(item.extras[extraIndex].text);
        extraIndex += 1;
      }

      if (leadingParts.length) {
        mainText = [mainText, ...leadingParts]
          .filter(Boolean)
          .join(" ");
      }

      if (!mainText) {
        output.push(
          spaces(itemBase) +
          (item.ordered
            ? item.number + item.delimiter
            : "-")
        );
      } else {
        const wrapped = wrapWords(
          mainText,
          WRAP_WIDTH - prefix.length,
          WRAP_WIDTH - continuationIndent
        );

        output.push(prefix + wrapped[0]);

        for (let index = 1; index < wrapped.length; index += 1) {
          output.push(
            spaces(continuationIndent) + wrapped[index]
          );
        }
      }

      let paragraph = [];

      const flushParagraph = () => {
        if (!paragraph.length) return;

        const wrapped = wrapWords(
          paragraph.join(" "),
          WRAP_WIDTH - continuationIndent,
          WRAP_WIDTH - continuationIndent
        );

        for (const line of wrapped) {
          output.push(spaces(continuationIndent) + line);
        }

        paragraph = [];
      };

      for (; extraIndex < item.extras.length; extraIndex += 1) {
        const extra = item.extras[extraIndex];

        if (extra.type === "blank") {
          flushParagraph();

          if (
            output.length &&
            output[output.length - 1] !== ""
          ) {
            output.push("");
          }

          continue;
        }

        if (extra.type === "fence") {
          flushParagraph();
          output.push(
            ...formatFence(
              extra.lines,
              indentSize,
              continuationIndent
            )
          );
          continue;
        }

        if (extra.hadBlankBefore) {
          flushParagraph();

          if (
            output.length &&
            output[output.length - 1] !== ""
          ) {
            output.push("");
          }
        }

        if (isNoWrapBlock(extra.text)) {
          flushParagraph();
          output.push(
            spaces(continuationIndent) + extra.text
          );
        } else {
          paragraph.push(extra.text);
        }
      }

      flushParagraph();

      previousLevel = item.level;
      previousContentIndent = contentIndent;
    }

    return output;
  }

  function formatFence(fenceLines, indentSize, baseIndent) {
    const source = dedentLines(fenceLines, indentSize);

    if (!source.length) return [];

    const opening = getFence(source[0].trim());

    if (!opening) {
      return source.map(line =>
        line ? spaces(baseIndent) + line : ""
      );
    }

    let closeIndex = -1;

    for (let index = source.length - 1; index > 0; index -= 1) {
      if (isFenceClose(source[index], opening)) {
        closeIndex = index;
        break;
      }
    }

    const contentEnd =
      closeIndex === -1 ? source.length : closeIndex;

    const content = source.slice(1, contentEnd);
    const language = normalizeLanguage(opening.info);

    let formatted;

    if (language === "json") {
      formatted = formatJson(
        content,
        indentSize,
        baseIndent
      );
    } else if (language === "yaml") {
      formatted = formatYaml(
        content,
        indentSize,
        baseIndent
      );
    } else if (language === "html") {
      formatted = formatHtmlBlock(
        content,
        indentSize,
        baseIndent
      );
    } else if (language === "markdown") {
      formatted = formatBlocks(
        content,
        indentSize,
        baseIndent
      );
    } else if (
      [
        "javascript", "typescript", "css", "java", "c",
        "cpp", "csharp", "go", "rust", "php"
      ].includes(language)
    ) {
      formatted = formatBraceCode(
        content,
        indentSize,
        baseIndent
      );
    } else {
      formatted = content.map(line =>
        line ? spaces(baseIndent) + line : ""
      );
    }

    const output = [
      spaces(baseIndent) + source[0].trim(),
      ...formatted
    ];

    if (closeIndex !== -1) {
      output.push(
        spaces(baseIndent) + source[closeIndex].trim()
      );
    }

    return output;
  }

  function formatBlocks(lines, indentSize, baseIndent) {
    const output = [];
    let index = 0;

    while (index < lines.length) {
      const raw = lines[index];

      if (!raw.trim()) {
        if (
          output.length &&
          output[output.length - 1] !== ""
        ) {
          output.push("");
        }

        index += 1;
        continue;
      }

      const text = splitLeading(
        raw,
        indentSize
      ).text.trim();

      if (
        baseIndent === 0 &&
        output.length === 0 &&
        text === "---"
      ) {
        let closingIndex = -1;

        for (
          let search = 1;
          search < lines.length;
          search += 1
        ) {
          const candidate = splitLeading(
            lines[search],
            indentSize
          ).text.trim();

          if (/^(?:---|\.\.\.)$/.test(candidate)) {
            closingIndex = search;
            break;
          }
        }

        if (closingIndex !== -1) {
          output.push(spaces(baseIndent) + "---");
          output.push(
            ...formatYaml(
              lines.slice(1, closingIndex),
              indentSize,
              baseIndent
            )
          );
          output.push(
            spaces(baseIndent) +
            splitLeading(lines[closingIndex]).text.trim()
          );

          index = closingIndex + 1;
          continue;
        }
      }

      if (getFence(text)) {
        const block = collectFence(lines, index);

        output.push(
          ...formatFence(
            lines.slice(index, block.end),
            indentSize,
            baseIndent
          )
        );

        index = block.end;
        continue;
      }

      const templateTag = parseTemplateTag(text);

      if (templateTag?.type === "open") {
        const block = collectTemplateBlock(
          lines,
          index,
          templateTag
        );

        if (block) {
          output.push(
            ...formatTemplateBlock(
              lines,
              index,
              block.end,
              block.elseIndices,
              indentSize,
              baseIndent,
              templateTag
            )
          );

          index = block.end + 1;
          continue;
        }
      }

      const heading = text.match(
        /^(#{1,6})\s+(.*?)\s*$/
      );

      if (heading) {
        const content = heading[2].replace(
          /\s+#+\s*$/,
          ""
        );

        output.push(
          spaces(baseIndent) +
          heading[1] +
          " " +
          content
        );

        index += 1;
        continue;
      }

      if (isHorizontalRule(text)) {
        output.push(spaces(baseIndent) + text);
        index += 1;
        continue;
      }

      if (parseListItem(text)) {
        const end = collectListBlock(lines, index);

        output.push(
          ...formatListBlock(
            lines.slice(index, end),
            indentSize,
            baseIndent
          )
        );

        index = end;
        continue;
      }

      if (getBlockHtmlTag(text)) {
        const end = collectHtmlBlock(lines, index);

        output.push(
          ...formatHtmlBlock(
            lines.slice(index, end),
            indentSize,
            baseIndent
          )
        );

        index = end;
        continue;
      }

      if (isNoWrapBlock(text)) {
        output.push(spaces(baseIndent) + text);
        index += 1;
        continue;
      }

      const paragraph = [text];
      let nextIndex = index + 1;

      while (nextIndex < lines.length) {
        if (!lines[nextIndex].trim()) break;

        const nextText = splitLeading(
          lines[nextIndex],
          indentSize
        ).text.trim();

        if (startsBlock(nextText)) break;

        paragraph.push(nextText);
        nextIndex += 1;
      }

      const wrapped = wrapWords(
        paragraph.join(" "),
        WRAP_WIDTH - baseIndent,
        WRAP_WIDTH - baseIndent
      );

      for (const line of wrapped) {
        output.push(spaces(baseIndent) + line);
      }

      index = nextIndex;
    }

    while (
      output.length &&
      output[output.length - 1] === ""
    ) {
      output.pop();
    }

    return output;
  }

  function looksLikeStandaloneYaml(lines) {
    let significant = 0;
    let mappings = 0;
    let sequences = 0;
    let indented = false;

    for (const raw of lines) {
      if (!raw.trim() || /^\s*#/.test(raw)) continue;

      const parsed = splitLeading(raw, 4);
      const text = parsed.text.trim();

      if (/^(?:---|\.\.\.)$/.test(text)) continue;

      if (
        /^#{1,6}\s+/.test(text) ||
        /^(?:```|~~~)/.test(text) ||
        /^>/.test(text) ||
        /^\|/.test(text)
      ) {
        return false;
      }

      significant += 1;

      if (parsed.columns > 0) indented = true;

      if (/^[^:#][^:]*:(?:\s|$)/.test(text)) {
        mappings += 1;
      } else if (/^-\s+/.test(text)) {
        sequences += 1;
      } else {
        return false;
      }
    }

    return (
      significant >= 2 &&
      mappings >= 1 &&
      (mappings >= 2 || indented || sequences > 0)
    );
  }

  function looksLikeStandaloneJavaScript(lines) {
    const significant = lines.filter(
      line => line.trim() && !/^\s*\/\//.test(line)
    );

    if (!significant.length) return false;

    const first = splitLeading(significant[0]).text.trim();

    if (
      !/^(?:const|let|var|function|class|import|export|async|return)\b/.test(
        first
      )
    ) {
      return false;
    }

    return /[{};]/.test(significant.join("\n"));
  }

  function isWholeJson(lines) {
    const text = lines.join("\n").trim();

    if (!/^(?:\{|\[)/.test(text)) return false;

    try {
      JSON.parse(text);
      return true;
    } catch {
      return false;
    }
  }

  function formatDocumentText(text, requestedIndent) {
    const indentSize = Number(requestedIndent) === 2 ? 2 : 4;
    const normalized = String(text ?? "")
      .replace(/\r\n?/g, "\n");

    const finalNewline = normalized.endsWith("\n");
    const lines = normalized.split("\n");

    if (finalNewline) lines.pop();

    if (lines.length === 1 && lines[0] === "") {
      return normalized;
    }

    let result;

    if (isWholeJson(lines)) {
      const value = JSON.parse(lines.join("\n"));
      result = JSON.stringify(value, null, indentSize);
    } else if (looksLikeStandaloneYaml(lines)) {
      result = formatYaml(
        lines,
        indentSize,
        0
      ).join("\n");
    } else if (looksLikeStandaloneJavaScript(lines)) {
      result = formatBraceCode(
        lines,
        indentSize,
        0
      ).join("\n");
    } else {
      result = formatBlocks(
        lines,
        indentSize,
        0
      ).join("\n");
    }

    if (finalNewline && result) {
      result += "\n";
    }

    return result;
  }

  function loadStyles() {
    if ($("markdownFormatterStyles")) return;

    const link = document.createElement("link");
    const currentScript = document.currentScript;

    link.id = "markdownFormatterStyles";
    link.rel = "stylesheet";
    link.href = currentScript?.src
      ? new URL(
          "../css/formatter.css",
          currentScript.src
        ).href
      : "css/formatter.css";

    document.head.appendChild(link);
  }

  function addToolbarControls() {
    if ($("formatDocumentBtn")) return;

    const toolbar = document.querySelector(".toolbar");
    if (!toolbar) return;

    const group = document.createElement("div");

    group.className =
      "toolbar-group formatter-toolbar";
    group.setAttribute(
      "aria-label",
      "Document formatting"
    );

    group.innerHTML = `
      <button
        type="button"
        id="formatDocumentBtn"
        title="Format document (Alt+Shift+F)"
      >Format</button>
      <label
        class="formatter-indent-label"
        for="formatIndentSize"
      >Indent</label>
      <select
        id="formatIndentSize"
        aria-label="Formatting indentation"
        title="Spaces per indentation level"
      >
        <option value="2">2 spaces</option>
        <option value="4">4 spaces</option>
      </select>
    `;

    toolbar.appendChild(group);
  }

  function setStatus(message, state = "") {
    const status = $("status");
    if (!status) return;

    status.textContent = message;

    if (state) {
      status.dataset.state = state;
    } else {
      delete status.dataset.state;
    }
  }

  function selectedIndentSize() {
    return Number($("formatIndentSize")?.value) === 2 ? 2 : 4;
  }

  function formatEditor() {
    const editor = $("editor");
    if (!editor) return;

    const original = editor.value;
    const indentSize = selectedIndentSize();
    let formatted;

    try {
      formatted = formatDocumentText(
        original,
        indentSize
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : String(error);

      setStatus(
        `Formatting failed: ${message}`,
        "error"
      );
      return;
    }

    if (formatted === original) {
      setStatus(
        "Document is already formatted.",
        "success"
      );
      return;
    }

    const selectionStart = editor.selectionStart;
    const selectionEnd = editor.selectionEnd;
    const hadFullSelection =
      selectionStart === 0 &&
      selectionEnd === original.length;

    editor.focus({ preventScroll: true });

    editor.setRangeText(
      formatted,
      0,
      original.length,
      "preserve"
    );

    if (hadFullSelection) {
      editor.setSelectionRange(0, formatted.length);
    } else {
      editor.setSelectionRange(
        Math.min(selectionStart, formatted.length),
        Math.min(selectionEnd, formatted.length)
      );
    }

    editor.dispatchEvent(
      new Event("input", { bubbles: true })
    );

    editor.dispatchEvent(
      new CustomEvent("editor:change", {
        bubbles: true,
        detail: { source: "formatter" }
      })
    );

    setStatus(
      `Document formatted with ${indentSize}-space indentation.`,
      "success"
    );
  }

  function init() {
    const editor = $("editor");
    if (!editor) return;

    loadStyles();
    addToolbarControls();

    const indentControl = $("formatIndentSize");

    if (indentControl) {
      try {
        const saved = localStorage.getItem(STORAGE_KEY);

        if (saved === "2" || saved === "4") {
          indentControl.value = saved;
        } else {
          indentControl.value = "4";
        }
      } catch {
        indentControl.value = "4";
      }

      indentControl.addEventListener("change", () => {
        try {
          localStorage.setItem(
            STORAGE_KEY,
            indentControl.value
          );
        } catch {
          // Formatting still works without persistence.
        }
      });
    }

    $("formatDocumentBtn")?.addEventListener(
      "click",
      formatEditor
    );

    document.addEventListener("keydown", event => {
      if (
        event.altKey &&
        event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        event.code === "KeyF"
      ) {
        event.preventDefault();
        formatEditor();
      }
    });

    window.MarkdownFormatter = {
      version: 1,
      format: formatDocumentText,
      formatEditor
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