(function () {
  "use strict";

  const formatter = window.MarkdownFormatter;

  if (!formatter || typeof formatter.format !== "function") {
    console.error(
      "List paragraph formatter could not start: " +
      "MarkdownFormatter is unavailable."
    );
    return;
  }

  if (formatter.__listParagraphFixVersion === 1) {
    return;
  }

  const previousFormat = formatter.format;
  const tokenPrefix = "MDFORMATTERLISTPLACEHOLDER";

  formatter.format = function (text, indentSize) {
    const source = text == null ? "" : String(text);
    const size = normalizeIndent(indentSize);

    if (shouldBypass(source)) {
      return previousFormat.call(formatter, source, size);
    }

    const protectedDocument = protectLists(source, size);

    if (!protectedDocument.blocks.length) {
      return previousFormat.call(formatter, source, size);
    }

    let formatted;

    try {
      formatted = previousFormat.call(
        formatter,
        protectedDocument.text,
        size
      );
    } catch (error) {
      console.error(
        "Generic formatter failed; restoring protected list blocks.",
        error
      );

      formatted = protectedDocument.text;
    }

    return restoreLists(
      String(formatted),
      protectedDocument.blocks
    );
  };

  formatter.formatListBlock = formatListBlock;
  formatter.__listParagraphFixVersion = 1;

  function normalizeIndent(value) {
    const number = Number(value);
    return number === 2 || number === 4 ? number : 4;
  }

  function shouldBypass(source) {
    const text = source.trim();

    if (!text) {
      return false;
    }

    if (text.charAt(0) === "{" || text.charAt(0) === "[") {
      try {
        JSON.parse(text);
        return true;
      } catch (ignore) {
        /* Continue with document detection. */
      }
    }

    const lines = text.split("\n");
    let first = "";

    for (let index = 0; index < lines.length; index += 1) {
      if (lines[index].trim()) {
        first = lines[index].trim();
        break;
      }
    }

    if (first === "---") {
      return false;
    }

    if (/^<(?:!doctype|html|head|body)\b/i.test(first)) {
      return true;
    }

    const markdownSignals =
      /!?\[[^\]]*\]\([^)]*\)/.test(text) ||
      /\*\*[^*]+\*\*|__[^_]+__/.test(text) ||
      /`{3,}|~{3,}/.test(text) ||
      /^\s*>\s+/m.test(text);

    if (
      /^[A-Za-z_][\w.-]*\s*:/.test(first) &&
      !markdownSignals
    ) {
      return true;
    }

    if (first.charAt(0) === "<" && !markdownSignals) {
      return true;
    }

    return false;
  }

  function protectLists(source, indentSize) {
    const lines = source
      .replace(/\r\n?/g, "\n")
      .split("\n");

    const output = [];
    const blocks = [];

    let index = 0;

    if (lines.length && lines[0].trim() === "---") {
      output.push(lines[0]);
      index = 1;

      while (index < lines.length) {
        const line = lines[index];

        output.push(line);
        index += 1;

        if (line.trim() === "---") {
          break;
        }
      }
    }

    let fence = null;
    let rawTag = null;

    while (index < lines.length) {
      const line = lines[index];

      if (fence) {
        output.push(line);

        if (isFenceClose(line, fence)) {
          fence = null;
        }

        index += 1;
        continue;
      }

      const openingFence = matchFence(line);

      if (openingFence) {
        output.push(line);
        fence = openingFence;
        index += 1;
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

        index += 1;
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

        index += 1;
        continue;
      }

      if (isTopLevelListStart(line)) {
        const end = findListBlockEnd(lines, index);
        const rendered = formatListBlock(
          lines.slice(index, end),
          indentSize
        );

        if (rendered.length) {
          const token = tokenPrefix + blocks.length + "X";

          if (
            output.length &&
            output[output.length - 1].trim() !== ""
          ) {
            output.push("");
          }

          output.push(token);

          blocks.push({
            token: token,
            lines: rendered
          });

          index = end;

          if (
            index < lines.length &&
            lines[index].trim() !== ""
          ) {
            output.push("");
          }

          continue;
        }
      }

      output.push(line);
      index += 1;
    }

    return {
      text: output.join("\n"),
      blocks: blocks
    };
  }

  function findListBlockEnd(lines, start) {
    let index = start + 1;
    let fence = null;

    while (index < lines.length) {
      const line = lines[index];

      if (fence) {
        index += 1;

        if (isFenceClose(line, fence)) {
          fence = null;
        }

        continue;
      }

      const openingFence = matchFence(line);

      if (
        openingFence &&
        leadingWhitespaceWidth(line) > 0
      ) {
        fence = openingFence;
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

        if (next < lines.length) {
          const nextMarker = parseListMarker(lines[next]);

          if (
            (
              nextMarker &&
              !isHorizontalRule(lines[next])
            ) ||
            leadingWhitespaceWidth(lines[next]) > 0
          ) {
            index = next;
            continue;
          }
        }

        break;
      }

      const marker = parseListMarker(line);

      if (marker && !isHorizontalRule(line)) {
        index += 1;
        continue;
      }

      if (leadingWhitespaceWidth(line) > 0) {
        index += 1;
        continue;
      }

      const previous = lines[index - 1];

      if (
        previous &&
        previous.trim() &&
        !isBlockStart(line)
      ) {
        index += 1;
        continue;
      }

      break;
    }

    return index;
  }

  function parseListBlock(lines) {
    const root = {
      type: "list",
      items: [],
      baseIndent: null
    };

    const stack = [];

    let currentItem = null;
    let pendingBlank = false;
    let openFence = null;

    for (let index = 0; index < lines.length; index += 1) {
      const raw = lines[index];

      if (openFence) {
        openFence.block.lines.push(
          stripVisualIndent(
            raw,
            openFence.contentIndent
          )
        );

        if (isFenceClose(raw, openFence.fence)) {
          openFence = null;
        }

        continue;
      }

      if (!raw.trim()) {
        pendingBlank = true;
        continue;
      }

      const marker = parseListMarker(raw);

      if (marker && !isHorizontalRule(raw)) {
        if (stack.length === 0) {
          if (root.baseIndent === null) {
            root.baseIndent = marker.indent;
          }

          stack.push({
            indent: marker.indent,
            contentIndent: marker.contentIndent,
            list: root,
            item: null,
            level: 0
          });
        } else if (
          marker.indent >
          stack[stack.length - 1].indent
        ) {
          const parentContext = stack[stack.length - 1];
          const parentItem = parentContext.item;

          let childList;

          if (parentItem) {
            const lastBlock =
              parentItem.blocks[
                parentItem.blocks.length - 1
              ];

            if (
              lastBlock &&
              lastBlock.type === "list" &&
              lastBlock.baseIndent === marker.indent &&
              !pendingBlank
            ) {
              childList = lastBlock;
            } else {
              childList = {
                type: "list",
                items: [],
                baseIndent: marker.indent,
                leadingBlank: pendingBlank
              };

              parentItem.blocks.push(childList);
            }
          } else {
            childList = {
              type: "list",
              items: [],
              baseIndent: marker.indent,
              leadingBlank: pendingBlank
            };
          }

          stack.push({
            indent: marker.indent,
            contentIndent: marker.contentIndent,
            list: childList,
            item: null,
            level: parentContext.level + 1
          });

          pendingBlank = false;
        } else {
          while (
            stack.length &&
            marker.indent <
              stack[stack.length - 1].indent
          ) {
            stack.pop();
          }

          if (stack.length === 0) {
            stack.push({
              indent: marker.indent,
              contentIndent: marker.contentIndent,
              list: root,
              item: null,
              level: 0
            });
          } else if (
            marker.indent >
            stack[stack.length - 1].indent
          ) {
            const parentContext =
              stack[stack.length - 1];

            const childList = {
              type: "list",
              items: [],
              baseIndent: marker.indent,
              leadingBlank: pendingBlank
            };

            if (parentContext.item) {
              parentContext.item.blocks.push(childList);
            }

            stack.push({
              indent: marker.indent,
              contentIndent: marker.contentIndent,
              list: childList,
              item: null,
              level: parentContext.level + 1
            });

            pendingBlank = false;
          }
        }

        const context = stack[stack.length - 1];

        const item = {
          ordered: /^\d/.test(marker.marker),
          number: "",
          delimiter: "",
          blocks: [],
          leadingBlank: false
        };

        if (item.ordered) {
          item.number = marker.marker.slice(0, -1);
          item.delimiter = marker.marker.slice(-1);
        }

        if (pendingBlank) {
          item.leadingBlank = true;
        }

        pendingBlank = false;

        context.list.items.push(item);
        context.item = item;
        context.contentIndent = marker.contentIndent;
        currentItem = item;

        if (marker.content.trim()) {
          item.blocks.push({
            type: "paragraph",
            text: marker.content.trim(),
            leadingBlank: false
          });
        }

        continue;
      }

      if (stack.length === 0) {
        break;
      }

      const indent = leadingWhitespaceWidth(raw);
      let ownerIndex = -1;

      for (
        let stackIndex = stack.length - 1;
        stackIndex >= 0;
        stackIndex -= 1
      ) {
        if (
          indent >=
          stack[stackIndex].contentIndent
        ) {
          ownerIndex = stackIndex;
          break;
        }
      }

      if (ownerIndex < 0) {
        const top = stack[stack.length - 1];

        const lazyContinuation =
          currentItem &&
          !pendingBlank &&
          indent < top.contentIndent &&
          !isBlockStart(raw);

        if (!lazyContinuation) {
          break;
        }

        ownerIndex = stack.length - 1;
      }

      stack.length = ownerIndex + 1;

      const context = stack[ownerIndex];
      currentItem = context.item;

      const content = stripVisualIndent(
        raw,
        context.contentIndent
      );

      const relativeIndent =
        indent - context.contentIndent;

      const trimmed = raw.trim();
      const fenceStart = matchFence(trimmed);

      if (fenceStart) {
        const block = {
          type: "raw",
          lines: [content],
          leadingBlank: pendingBlank,
          fence: true
        };

        currentItem.blocks.push(block);

        openFence = {
          block: block,
          fence: fenceStart,
          contentIndent: context.contentIndent
        };

        pendingBlank = false;
        continue;
      }

      const startsParagraph = shouldStartParagraph(
        lines,
        index,
        context,
        indent
      );

      const newBlock =
        pendingBlank || startsParagraph;

      if (
        relativeIndent >= 4 ||
        isRawBlock(trimmed)
      ) {
        const lastBlock =
          currentItem.blocks[
            currentItem.blocks.length - 1
          ];

        if (
          lastBlock &&
          lastBlock.type === "raw" &&
          !newBlock &&
          !lastBlock.fence
        ) {
          lastBlock.lines.push(content);
        } else {
          currentItem.blocks.push({
            type: "raw",
            lines: [content],
            leadingBlank: pendingBlank
          });
        }

        pendingBlank = false;
        continue;
      }

      const lastBlock =
        currentItem.blocks[
          currentItem.blocks.length - 1
        ];

      if (
        newBlock ||
        !lastBlock ||
        lastBlock.type !== "paragraph"
      ) {
        currentItem.blocks.push({
          type: "paragraph",
          text: trimmed,
          leadingBlank: newBlock
        });
      } else {
        lastBlock.text += " " + trimmed;
      }

      pendingBlank = false;
    }

    return root;
  }

  function shouldStartParagraph(
    lines,
    index,
    context,
    indent
  ) {
    if (
      index <= 0 ||
      indent < context.contentIndent
    ) {
      return false;
    }

    const previous = lines[index - 1];

    if (!previous || !previous.trim()) {
      return false;
    }

    if (
      leadingWhitespaceWidth(previous) <
      context.contentIndent
    ) {
      return false;
    }

    const previousText = previous.trim();

    const endsWithLinkOrUrl =
      /(?:!?\[[^\]]*\]\([^)]*\)|<https?:\/\/[^>]+>|https?:\/\/\S+|(?:[A-Za-z]:[\\/]|\/|\.{1,2}[\\/]|~[\\/]|\\\\)\S*)[.,;:!?]?$/i.test(
        previousText
      );

    if (!endsWithLinkOrUrl) {
      return false;
    }

    const current = lines[index].trim();

    return /^(?:[A-Z0-9]|(?:\*\*|__)[A-Z0-9])/.test(
      current
    );
  }

  function formatListBlock(lines, indentSize) {
    const root = parseListBlock(lines);
    const output = [];

    renderList(
      root,
      root.baseIndent === null ? 0 : root.baseIndent,
      indentSize,
      output
    );

    while (
      output.length &&
      output[output.length - 1].trim() === ""
    ) {
      output.pop();
    }

    return output;
  }

  function renderList(
    list,
    baseIndent,
    indentSize,
    output
  ) {
    list.items.forEach(function (item) {
      if (
        item.leadingBlank &&
        output.length &&
        output[output.length - 1].trim() !== ""
      ) {
        output.push("");
      }

      const marker = item.ordered
        ? item.number + item.delimiter
        : "-";

      const markerWidth = Math.max(
        indentSize,
        marker.length + 1
      );

      const markerPrefix =
        marker +
        " ".repeat(markerWidth - marker.length);

      const firstPrefix =
        " ".repeat(baseIndent) + markerPrefix;

      const continuationPrefix =
        " ".repeat(
          baseIndent + markerPrefix.length
        );

      let firstBlock = true;

      item.blocks.forEach(function (block) {
        if (block.type === "paragraph") {
          if (!firstBlock) {
            ensureBlank(output);
          }

          const firstWidth = Math.max(
            20,
            80 -
              (
                firstBlock
                  ? firstPrefix.length
                  : continuationPrefix.length
              )
          );

          const restWidth = Math.max(
            20,
            80 - continuationPrefix.length
          );

          const wrapped = wrapText(
            block.text,
            firstWidth,
            restWidth
          );

          wrapped.forEach(function (line, lineIndex) {
            output.push(
              (
                firstBlock && lineIndex === 0
                  ? firstPrefix
                  : continuationPrefix
              ) + line
            );
          });

          firstBlock = false;
          return;
        }

        if (firstBlock) {
          output.push(
            firstPrefix.replace(/\s+$/, "")
          );

          firstBlock = false;
        }

        if (block.type === "list") {
          if (block.leadingBlank) {
            ensureBlank(output);
          }

          renderList(
            block,
            baseIndent + markerPrefix.length,
            indentSize,
            output
          );

          return;
        }

        if (block.leadingBlank) {
          ensureBlank(output);
        }

        block.lines.forEach(function (line) {
          output.push(
            line
              ? continuationPrefix + line
              : ""
          );
        });
      });

      if (firstBlock) {
        output.push(
          firstPrefix.replace(/\s+$/, "")
        );
      }
    });
  }

  function ensureBlank(output) {
    if (
      output.length &&
      output[output.length - 1].trim() !== ""
    ) {
      output.push("");
    }
  }

  function wrapText(
    text,
    firstWidth,
    restWidth
  ) {
    const words = tokenize(text);

    if (!words.length) {
      return [""];
    }

    const lines = [];
    let line = words[0];
    let width = firstWidth;

    for (
      let index = 1;
      index < words.length;
      index += 1
    ) {
      const word = words[index];

      if (
        line.length + 1 + word.length <= width
      ) {
        line += " " + word;
      } else {
        lines.push(line);
        line = word;
        width = restWidth;
      }
    }

    lines.push(line);

    return lines;
  }

  function tokenize(text) {
    const tokens = [];

    const pattern =
      /!?\[[^\]]*\]\([^)]*\)|!?\[[^\]]*\]\[[^\]]*\]|`[^`]*`|<[^>]+>|https?:\/\/[^\s]+|www\.[^\s]+|(?:[A-Za-z]:[\\/]|\/|\.{1,2}[\\/]|~[\\/]|\\\\)\S+|\S+/g;

    let match;

    while ((match = pattern.exec(text)) !== null) {
      tokens.push(match[0]);
    }

    const merged = [];

    tokens.forEach(function (token) {
      if (
        merged.length &&
        isPunctuationToken(token)
      ) {
        const previous =
          merged[merged.length - 1];

        if (shouldAttachWithoutSpace(previous)) {
          merged[merged.length - 1] =
            previous + token;
        } else {
          merged[merged.length - 1] =
            previous + " " + token;
        }

        return;
      }

      merged.push(token);
    });

    return merged;
  }

  function isPunctuationToken(token) {
    return /^[)\]}.,;:!?»”'>]+$/.test(token);
  }

  function shouldAttachWithoutSpace(previous) {
    return (
      /\)$/.test(previous) ||
      /`$/.test(previous) ||
      />$/.test(previous) ||
      /^(?:https?:\/\/|www\.)/i.test(previous) ||
      /[\\/]/.test(previous)
    );
  }

  function restoreLists(text, blocks) {
    const byToken = new Map();
    const restored = new Set();

    blocks.forEach(function (block) {
      byToken.set(block.token, block.lines);
    });

    const output = [];

    text.split("\n").forEach(function (line) {
      const trimmed = line.trim();

      if (byToken.has(trimmed)) {
        output.push.apply(
          output,
          byToken.get(trimmed)
        );

        restored.add(trimmed);
        return;
      }

      let replaced = line;

      byToken.forEach(function (listLines, token) {
        if (replaced.indexOf(token) !== -1) {
          replaced = replaced
            .split(token)
            .join(listLines.join("\n"));

          restored.add(token);
        }
      });

      output.push.apply(
        output,
        replaced.split("\n")
      );
    });

    blocks.forEach(function (block) {
      if (!restored.has(block.token)) {
        if (
          output.length &&
          output[output.length - 1].trim() !== ""
        ) {
          output.push("");
        }

        output.push.apply(output, block.lines);
      }
    });

    return output.join("\n");
  }

  function isTopLevelListStart(line) {
    if (isHorizontalRule(line)) {
      return false;
    }

    const marker = parseListMarker(line);

    return Boolean(
      marker &&
      marker.indent <= 3 &&
      marker.content.trim()
    );
  }

  function parseListMarker(line) {
    const match = String(line).match(
      /^([ \t]*)([-+*]|\d+[.)])([ \t]+)(.*)$/
    );

    if (!match) {
      return null;
    }

    const indent = whitespaceWidth(match[1]);
    const gap = whitespaceWidth(match[3]);

    return {
      indent: indent,
      marker: match[2],
      content: match[4],
      contentIndent:
        indent + match[2].length + gap
    };
  }

  function isHorizontalRule(line) {
    const text = String(line).trim();

    return /^(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(
      text
    );
  }

  function isBlockStart(line) {
    const text = String(line).trim();

    return (
      isHorizontalRule(line) ||
      /^(?:#{1,6}\s|>|`{3,}|~{3,}|<\/?[A-Za-z][^>]*>|\{%|\{\{)/.test(
        text
      ) ||
      Boolean(parseListMarker(line))
    );
  }

  function isRawBlock(text) {
    return /^(?:<\/?(?:address|article|aside|blockquote|details|div|figure|figcaption|footer|header|main|nav|p|pre|script|style|table|thead|tbody|tfoot|tr|td|th|caption|ul|ol|li|section|h[1-6]|hr)\b[^>]*>|<!--|\{%|\{\{)/i.test(
      text
    );
  }

  function matchFence(line) {
    const match = String(line).match(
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

    const match = String(line).match(
      /^[ \t]*(`{3,}|~{3,})[ \t]*$/
    );

    return Boolean(
      match &&
      match[1].charAt(0) === fence.character &&
      match[1].length >= fence.length
    );
  }

  function leadingWhitespaceWidth(line) {
    const match = String(line).match(/^[ \t]*/);
    return whitespaceWidth(match ? match[0] : "");
  }

  function whitespaceWidth(whitespace) {
    let width = 0;

    for (
      let index = 0;
      index < whitespace.length;
      index += 1
    ) {
      const character = whitespace.charAt(index);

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

  function stripVisualIndent(line, amount) {
    let index = 0;
    let width = 0;

    while (
      index < line.length &&
      width < amount
    ) {
      const character = line.charAt(index);

      if (character === " ") {
        width += 1;
        index += 1;
      } else if (character === "\t") {
        const tabWidth = 4 - (width % 4);

        if (width + tabWidth > amount) {
          break;
        }

        width += tabWidth;
        index += 1;
      } else {
        break;
      }
    }

    return line.slice(index);
  }
})();