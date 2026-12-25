(function (global) {
  "use strict";

  var ALLOWED_TAGS = {
    a: 1, abbr: 1, b: 1, blockquote: 1, br: 1, caption: 1, code: 1,
    col: 1, colgroup: 1, dd: 1, del: 1, details: 1, div: 1, dl: 1,
    dt: 1, em: 1, figcaption: 1, figure: 1, h1: 1, h2: 1, h3: 1,
    h4: 1, h5: 1, h6: 1, hr: 1, i: 1, img: 1, kbd: 1, li: 1,
    ol: 1, p: 1, pre: 1, s: 1, section: 1, small: 1, span: 1,
    strong: 1, sub: 1, summary: 1, sup: 1, table: 1, tbody: 1,
    td: 1, tfoot: 1, th: 1, thead: 1, tr: 1, u: 1, ul: 1
  };

  var ALLOWED_ATTRS = {
    align: 1, alt: 1, class: 1, colspan: 1, height: 1, href: 1,
    id: 1, rel: 1, rowspan: 1, src: 1, start: 1, target: 1,
    title: 1, type: 1, valign: 1, width: 1
  };

  var VOID_TAGS = {
    area: 1, base: 1, br: 1, col: 1, embed: 1, hr: 1, img: 1,
    input: 1, link: 1, meta: 1, param: 1, source: 1, track: 1, wbr: 1
  };

  function has(map, key) {
    return Object.prototype.hasOwnProperty.call(map, key);
  }

  function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, function (character) {
      return {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      }[character];
    });
  }

  function decodeEntities(value) {
    var textarea = document.createElement("textarea");
    textarea.innerHTML = value;
    return textarea.value;
  }

  function safeURL(value) {
    var raw = String(value || "").trim();
    var compact = raw
      .replace(/[\u0000-\u0020\u007f\s]+/g, "")
      .toLowerCase();

    if (/^(?:javascript|vbscript|data):/.test(compact)) {
      return "#";
    }

    return raw;
  }

  function sanitizeTag(tag) {
    if (tag.indexOf("<!--") === 0) return "";

    var match = tag.match(
      /^<\s*(\/?)\s*([A-Za-z][\w:-]*)([\s\S]*?)(\/?)\s*>$/
    );

    if (!match) return escapeHTML(tag);

    var closing = match[1] === "/";
    var name = match[2].toLowerCase();
    var selfClosing = match[4] === "/";

    if (!has(ALLOWED_TAGS, name)) {
      return escapeHTML(tag);
    }

    if (closing) {
      return "</" + name + ">";
    }

    var attrSource = match[3] || "";
    var attrExpression =
      /([A-Za-z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    var attr;
    var attrs = "";
    var blankTarget = false;

    while ((attr = attrExpression.exec(attrSource))) {
      var attrName = attr[1].toLowerCase();

      if (
        !has(ALLOWED_ATTRS, attrName) ||
        attrName.indexOf("on") === 0
      ) {
        continue;
      }

      var attrValue = attr[2];

      if (attrValue === undefined) attrValue = attr[3];
      if (attrValue === undefined) attrValue = attr[4];
      if (attrValue === undefined) attrValue = "";

      if (attrName === "href" || attrName === "src") {
        attrValue = safeURL(decodeEntities(attrValue));
      }

      if (attrName === "target") {
        if (attrValue !== "_blank" && attrValue !== "_self") {
          continue;
        }

        if (attrValue === "_blank") {
          blankTarget = true;
        }
      }

      attrs += " " + attrName + '="' +
        escapeHTML(attrValue) + '"';
    }

    if (blankTarget) {
      attrs += ' rel="noopener noreferrer"';
    }

    if (has(VOID_TAGS, name)) {
      return "<" + name + attrs + ">";
    }

    if (selfClosing) {
      return "<" + name + attrs + "></" + name + ">";
    }

    return "<" + name + attrs + ">";
  }

  /* Sanitize a raw HTML block while escaping its text content. */
  function sanitizeFragment(html) {
    var expression =
      /<!--[\s\S]*?-->|<\/?[A-Za-z][\w:-]*(?:\s[^<>]*?)?\/?\s*>/g;
    var output = "";
    var cursor = 0;
    var match;

    while ((match = expression.exec(html))) {
      output += escapeHTML(html.slice(cursor, match.index));
      output += sanitizeTag(match[0]);
      cursor = match.index + match[0].length;
    }

    output += escapeHTML(html.slice(cursor));
    return output;
  }

  function inlineMarkdown(raw, showTemplate) {
    var tokens = [];
    var source = "";
    var i = 0;

    function stash(html) {
      tokens.push(html);
      return "\uE000" + (tokens.length - 1) + "\uE001";
    }

    while (i < raw.length) {
      var character = raw.charAt(i);

      if (character === "\\" && i + 1 < raw.length) {
        source += escapeHTML(raw.charAt(i + 1));
        i += 2;
        continue;
      }

      if (character === "`") {
        var run = 1;

        while (raw.charAt(i + run) === "`") run++;

        var marker = new Array(run + 1).join("`");
        var codeEnd = raw.indexOf(marker, i + run);

        if (codeEnd !== -1) {
          source += stash(
            "<code>" +
            escapeHTML(raw.slice(i + run, codeEnd)) +
            "</code>"
          );
          i = codeEnd + run;
        } else {
          source += escapeHTML(marker);
          i += run;
        }

        continue;
      }

      if (raw.substr(i, 2) === "{{") {
        var variableEnd = raw.indexOf("}}", i + 2);

        if (variableEnd !== -1) {
          source += stash(
            '<span class="preview-variable">' +
            escapeHTML(raw.slice(i + 2, variableEnd).trim()) +
            "</span>"
          );
          i = variableEnd + 2;
        } else {
          source += escapeHTML(raw.slice(i));
          break;
        }

        continue;
      }

      if (raw.substr(i, 2) === "{%") {
        var conditionEnd = raw.indexOf("%}", i + 2);

        if (conditionEnd !== -1) {
          var conditionHTML = showTemplate
            ? '<span class="preview-inline-condition">' +
              escapeHTML(raw.slice(i + 2, conditionEnd).trim()) +
              "</span>"
            : "";

          source += stash(conditionHTML);
          i = conditionEnd + 2;
        } else {
          source += escapeHTML(raw.slice(i));
          break;
        }

        continue;
      }

      if (character === "<") {
        var tag = raw.slice(i).match(
          /^<!--[\s\S]*?-->|^<\/?[A-Za-z][\w:-]*(?:\s[^<>]*?)?\/?\s*>/
        );

        if (tag) {
          source += stash(sanitizeTag(tag[0]));
          i += tag[0].length;
          continue;
        }
      }

      source += escapeHTML(character);
      i++;
    }

    function parseDestination(destination) {
      var text = decodeEntities(destination);
      var match = text.match(/^(\S+)(?:\s+"([^"]*)")?/);

      return {
        url: match ? match[1] : text,
        title: match && match[2] ? match[2] : ""
      };
    }

    source = source.replace(
      /!\[([^\]]*)\]\(([^)]+)\)/g,
      function (all, alt, destination) {
        var parsed = parseDestination(destination);
        var title = parsed.title
          ? ' title="' + escapeHTML(parsed.title) + '"'
          : "";

        return stash(
          '<img src="' + escapeHTML(safeURL(parsed.url)) +
          '" alt="' + escapeHTML(decodeEntities(alt)) +
          '"' + title + ">"
        );
      }
    );

    source = source.replace(
      /\[([^\]]+)\]\(([^)]+)\)/g,
      function (all, label, destination) {
        var parsed = parseDestination(destination);
        var title = parsed.title
          ? ' title="' + escapeHTML(parsed.title) + '"'
          : "";

        return stash(
          '<a href="' + escapeHTML(safeURL(parsed.url)) +
          '"' + title + ">" + label + "</a>"
        );
      }
    );

    source = source
      .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
      .replace(/__([^_\n]+)__/g, "<strong>$1</strong>")
      .replace(/~~([^~\n]+)~~/g, "<del>$1</del>")
      .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>")
      .replace(/(^|[^_\w])_([^_\n]+)_(?![_\w])/g, "$1<em>$2</em>");

    return source.replace(/\uE000(\d+)\uE001/g, function (all, index) {
      return tokens[Number(index)];
    });
  }

  function headingSlug(text) {
    return text
      .toLowerCase()
      .replace(/`([^`]*)`/g, "$1")
      .replace(/[*_~]/g, "")
      .replace(/[^\w\s-]/g, "")
      .replace(/\s+/g, "-")
      .replace(/^-+|-+$/g, "") || "section";
  }

  function splitTableRow(row) {
    var value = String(row).trim();

    if (value.charAt(0) === "|") value = value.slice(1);

    if (
      value.charAt(value.length - 1) === "|" &&
      value.slice(-2) !== "\\|"
    ) {
      value = value.slice(0, -1);
    }

    return value.split("|").map(function (cell) {
      return cell.trim();
    });
  }

  function isTableSeparator(line) {
    if (line.indexOf("|") === -1) return false;

    var cells = splitTableRow(line);

    if (cells.length < 2) return false;

    for (var i = 0; i < cells.length; i++) {
      if (!/^:?-+:?$/.test(cells[i].replace(/\s/g, ""))) {
        return false;
      }
    }

    return true;
  }

  function render(source, options) {
    var showTemplate = !options || options.showTemplate !== false;
    var lines = String(source)
      .replace(/\r\n?/g, "\n")
      .split("\n");
    var paragraph = [];
    var html = "";
    var i = 0;

    function closeParagraph() {
      if (!paragraph.length) return;

      html += "<p>" +
        inlineMarkdown(paragraph.join("\n"), showTemplate)
          .replace(/\n/g, "<br>") +
        "</p>";

      paragraph = [];
    }

    while (i < lines.length) {
      var line = lines[i];
      var trimmed = line.trim();
      var match;

      if (!trimmed) {
        closeParagraph();
        i++;
        continue;
      }

      /* Fenced code block */
      match = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);

      if (match) {
        closeParagraph();

        var fenceCharacter = match[1].charAt(0);
        var fenceLength = match[1].length;
        var code = [];

        i++;

        while (i < lines.length) {
          var closingFence =
            lines[i].match(/^\s{0,3}(`{3,}|~{3,})\s*$/);

          if (
            closingFence &&
            closingFence[1].charAt(0) === fenceCharacter &&
            closingFence[1].length >= fenceLength
          ) {
            break;
          }

          code.push(lines[i]);
          i++;
        }

        if (i < lines.length) i++;

        html += '<pre class="code-block"><code>' +
          escapeHTML(code.join("\n")) +
          "</code></pre>";

        continue;
      }

      /* ATX heading */
      match = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);

      if (match) {
        closeParagraph();

        var level = match[1].length;
        var headingText = match[2];

        html += "<h" + level + ' id="' +
          escapeHTML(headingSlug(headingText)) + '">' +
          inlineMarkdown(headingText, showTemplate) +
          "</h" + level + ">";

        i++;
        continue;
      }

      /* Horizontal rule */
      if (/^\s{0,3}((\*\s*){3,}|(-\s*){3,}|(_\s*){3,})$/.test(line)) {
        closeParagraph();
        html += "<hr>";
        i++;
        continue;
      }

      /* Standalone template condition */
      match = trimmed.match(/^\{%([\s\S]*?)%\}$/);

      if (match) {
        closeParagraph();

        if (showTemplate) {
          html += '<div class="template-tag">' +
            escapeHTML(trimmed) +
            "</div>";
        }

        i++;
        continue;
      }

      /* Raw HTML blocks, including figure, table, and lists */
      match = line.match(
        /^\s{0,3}<(figure|table|ul|ol|pre|blockquote|div|section|details|dl)\b[^>]*>/i
      );

      if (match) {
        closeParagraph();

        var htmlTag = match[1].toLowerCase();
        var htmlClosing = new RegExp(
          "</" + htmlTag + "\\s*>",
          "i"
        );
        var blockStart = i;
        var block = [];

        while (i < lines.length) {
          block.push(lines[i]);

          if (htmlClosing.test(lines[i])) {
            i++;
            break;
          }

          if (i > blockStart && !lines[i].trim()) {
            break;
          }

          i++;
        }

        html += sanitizeFragment(block.join("\n"));
        continue;
      }

      /* Blockquote */
      if (/^\s{0,3}>\s?/.test(line)) {
        closeParagraph();

        var quote = [];

        while (i < lines.length) {
          var quoteLine = lines[i].match(/^\s{0,3}>\s?(.*)$/);

          if (!quoteLine) break;

          quote.push(quoteLine[1]);
          i++;
        }

        html += "<blockquote>" +
          render(quote.join("\n"), options) +
          "</blockquote>";

        continue;
      }

      /* Markdown lists */
      var unordered = line.match(/^\s*[-+*]\s+(.*)$/);
      var ordered = !unordered &&
        line.match(/^\s*\d+[.)]\s+(.*)$/);

      if (unordered || ordered) {
        closeParagraph();

        var isOrdered = !!ordered;
        var listTag = isOrdered ? "ol" : "ul";
        var listItems = "";

        while (i < lines.length) {
          var itemMatch = isOrdered
            ? lines[i].match(/^\s*\d+[.)]\s+(.*)$/)
            : lines[i].match(/^\s*[-+*]\s+(.*)$/);

          if (!itemMatch) break;

          var itemContent = itemMatch[1];
          var task = itemContent.match(/^\[([ xX])\]\s+(.*)$/);

          if (task) {
            itemContent =
              '<input type="checkbox" disabled' +
              (task[1].toLowerCase() === "x" ? " checked" : "") +
              "> " +
              inlineMarkdown(task[2], showTemplate);
          } else {
            itemContent = inlineMarkdown(
              itemContent,
              showTemplate
            );
          }

          listItems += "<li>" + itemContent + "</li>";
          i++;
        }

        html += "<" + listTag + ">" +
          listItems +
          "</" + listTag + ">";

        continue;
      }

      /* Markdown table */
      if (
        line.indexOf("|") !== -1 &&
        i + 1 < lines.length &&
        isTableSeparator(lines[i + 1])
      ) {
        closeParagraph();

        var headers = splitTableRow(line);
        var separators = splitTableRow(lines[i + 1]);
        var alignments = [];
        var table = "<table><thead><tr>";
        var column;

        for (column = 0; column < separators.length; column++) {
          var separator = separators[column].replace(/\s/g, "");

          alignments[column] =
            separator.charAt(0) === ":" &&
            separator.charAt(separator.length - 1) === ":"
              ? "center"
              : separator.charAt(separator.length - 1) === ":"
                ? "right"
                : separator.charAt(0) === ":"
                  ? "left"
                  : "";
        }

        for (column = 0; column < headers.length; column++) {
          table += "<th" +
            (alignments[column]
              ? ' style="text-align:' + alignments[column] + '"'
              : "") +
            ">" +
            inlineMarkdown(headers[column], showTemplate) +
            "</th>";
        }

        table += "</tr></thead><tbody>";
        i += 2;

        while (
          i < lines.length &&
          lines[i].trim() &&
          lines[i].indexOf("|") !== -1
        ) {
          var cells = splitTableRow(lines[i]);

          table += "<tr>";

          for (column = 0; column < headers.length; column++) {
            table += "<td" +
              (alignments[column]
                ? ' style="text-align:' + alignments[column] + '"'
                : "") +
              ">" +
              inlineMarkdown(cells[column] || "", showTemplate) +
              "</td>";
          }

          table += "</tr>";
          i++;
        }

        html += table + "</tbody></table>";
        continue;
      }

      paragraph.push(line);
      i++;
    }

    closeParagraph();
    return html;
  }

  global.MarkdownPreview = {
    render: render,
    sanitizeTag: sanitizeTag,
    escapeHTML: escapeHTML
  };
})(window);