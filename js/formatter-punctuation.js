(function () {
  "use strict";

  const formatter = window.MarkdownFormatter;

  if (!formatter || typeof formatter.format !== "function") {
    console.error(
      "Punctuation formatter fix could not start: " +
      "MarkdownFormatter is unavailable."
    );
    return;
  }

  if (formatter.__punctuationFixVersion === 1) {
    return;
  }

  const formatBeforePunctuationFix = formatter.format;

  formatter.format = function (text, indentSize) {
    const formatted = formatBeforePunctuationFix.call(
      formatter,
      text == null ? "" : String(text),
      indentSize
    );

    return keepPunctuationAttached(String(formatted));
  };

  formatter.keepPunctuationAttached = keepPunctuationAttached;
  formatter.__punctuationFixVersion = 1;

  function keepPunctuationAttached(source) {
    if (isStandaloneDataDocument(source)) {
      return source;
    }

    const lines = source
      .replace(/\r\n?/g, "\n")
      .split("\n");

    const output = [];

    let frontMatter = false;
    let fence = null;
    let rawTag = null;
    let indentedCode = false;

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      const trimmed = line.trim();

      if (index === 0 && trimmed === "---") {
        frontMatter = true;
        output.push(line);
        continue;
      }

      if (frontMatter) {
        output.push(line);

        if (trimmed === "---") {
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

      const openingFence = matchFence(line);

      if (openingFence) {
        output.push(line);
        fence = openingFence;
        indentedCode = false;
        continue;
      }

      if (rawTag) {
        output.push(line);

        const rawClose = new RegExp(
          "</" + rawTag + "\\s*>",
          "i"
        );

        if (rawClose.test(line)) {
          rawTag = null;
        }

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

        indentedCode = false;
        continue;
      }

      if (indentedCode) {
        if (!trimmed || leadingSpaces(line) >= 4) {
          output.push(line);
          continue;
        }

        indentedCode = false;
      }

      if (isIndentedCodeStart(lines, index)) {
        indentedCode = true;
        output.push(line);
        continue;
      }

      const split = splitLeadingPunctuation(line);

      if (split && output.length) {
        const previous = output[output.length - 1];

        if (canAttachPunctuation(previous)) {
          output[output.length - 1] =
            previous.replace(/[ \t]+$/, "") +
            split.punctuation;

          if (split.rest) {
            output.push(split.prefix + split.rest);
          }

          continue;
        }
      }

      output.push(line);
    }

    return output.join("\n");
  }

  function splitLeadingPunctuation(line) {
    const prefixMatch = line.match(
      /^[ \t]*(?:>[ \t]*)*/
    );

    const prefix = prefixMatch
      ? prefixMatch[0]
      : "";

    const text = line.slice(prefix.length);

    if (!text) {
      return null;
    }

    const match = text.match(
      /^([\)\]\}\[\]'"`.,;:!?…»”’]+)(?:[ \t]+([\s\S]*))?$/
    );

    if (!match) {
      return null;
    }

    const punctuation = match[1];

    if (!/[.…,;:!?]/.test(punctuation)) {
      return null;
    }

    return {
      prefix: prefix,
      punctuation: punctuation,
      rest: match[2] || ""
    };
  }

  function canAttachPunctuation(previousLine) {
    if (!previousLine || !previousLine.trim()) {
      return false;
    }

    const text = previousLine.trim();

    if (/^\|.*\|$/.test(text)) {
      return false;
    }

    return endsWithLinkUrlOrPath(text);
  }

  function endsWithLinkUrlOrPath(text) {
    const linkPattern =
      /(?:!?\[[^\]]*\]\(.*\)|!?\[[^\]]*\]\[[^\]]*\]|<a\b[^>]*>.*?<\/a>|<(?:https?|ftp):\/\/[^>]+>|<[^@\s>]+@[^@\s>]+>|`[^`]*(?:[\\/]|https?:\/\/)[^`]*`)$/i;

    if (linkPattern.test(text)) {
      return true;
    }

    const withoutFormatting = text.replace(
      /(?:\*\*|__|~~)+$/,
      ""
    );

    if (
      withoutFormatting !== text &&
      linkPattern.test(withoutFormatting)
    ) {
      return true;
    }

    const withoutClosingTags = text.replace(
      /<\/(?:b|strong|i|em|span|code)>/ig,
      ""
    );

    if (
      withoutClosingTags !== text &&
      linkPattern.test(withoutClosingTags)
    ) {
      return true;
    }

    const tokenMatch = text.match(/(\S+)$/);

    if (!tokenMatch) {
      return false;
    }

    const token = tokenMatch[1]
      .replace(/^[<("'`]+/, "")
      .replace(/[>)"'`]+$/, "");

    if (/^(?:https?:\/\/|ftp:\/\/|www\.)\S+$/i.test(token)) {
      return true;
    }

    if (
      /^(?:[A-Za-z]:[\\/]|\/|\.{1,2}[\\/]|~[\\/]|\\\\)\S*$/.test(token)
    ) {
      return true;
    }

    if (/^(?:[\w.@+-]+[\\/])+\S*$/.test(token)) {
      return true;
    }

    return false;
  }

  function isStandaloneDataDocument(source) {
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

    const firstLine = text.split("\n", 1)[0];

    if (!/^[A-Za-z_][\w.-]*\s*:/.test(firstLine)) {
      return false;
    }

    if (/!?\[[^\]]*\]\([^)]*\)/.test(text)) {
      return false;
    }

    const yamlKeyCount = (
      text.match(/^[A-Za-z_][\w.-]*\s*:/gm) || []
    ).length;

    const hasYamlBlock =
      /^[A-Za-z_][\w.-]*\s*:\s*[|>][-+]?\s*$/m.test(text);

    const hasSingleUrlKey =
      yamlKeyCount === 1 &&
      /^[A-Za-z_][\w.-]*\s*:\s*(?:https?:\/\/|\/|[A-Za-z]:[\\/])\S+\s*$/m.test(
        text
      );

    return yamlKeyCount >= 2 || hasYamlBlock || hasSingleUrlKey;
  }

  function isIndentedCodeStart(lines, index) {
    const line = lines[index];
    const indent = leadingSpaces(line);

    if (indent < 4 || !line.trim()) {
      return false;
    }

    if (
      index > 0 &&
      lines[index - 1].trim() !== ""
    ) {
      return false;
    }

    const listContentIndent =
      findEnclosingListContentIndent(
        lines,
        index,
        indent
      );

    if (
      listContentIndent !== null &&
      indent >= listContentIndent &&
      indent < listContentIndent + 4
    ) {
      return false;
    }

    return true;
  }

  function findEnclosingListContentIndent(
    lines,
    index,
    indent
  ) {
    for (let i = index - 1; i >= 0; i -= 1) {
      const candidate = lines[i];

      if (!candidate.trim()) {
        continue;
      }

      const candidateIndent = leadingSpaces(candidate);
      const marker = parseListMarker(candidate);

      if (marker && marker.indent < indent) {
        return marker.contentIndent;
      }

      if (candidateIndent === 0) {
        break;
      }
    }

    return null;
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
})();