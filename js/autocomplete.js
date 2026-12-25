(() => {
  "use strict";

  if (window.__offlineAutocompleteInitialized) return;
  window.__offlineAutocompleteInitialized = true;

  const MAX_ITEMS = 60;

  const PAIRS = {
    "(": ")",
    "[": "]",
    "{": "}",
    '"': '"',
    "'": "'",
    "`": "`"
  };

  const CLOSERS = new Set([")", "]", "}", '"', "'", "`"]);

  const VOID_TAGS = new Set([
    "area",
    "base",
    "br",
    "col",
    "embed",
    "hr",
    "img",
    "input",
    "link",
    "meta",
    "param",
    "source",
    "track",
    "wbr"
  ]);

  const HTML_TAGS = [
    "a", "abbr", "address", "article", "aside", "audio", "b",
    "blockquote", "br", "button", "caption", "cite", "code",
    "col", "colgroup", "dd", "del", "details", "div", "dl", "dt",
    "em", "figcaption", "figure", "footer", "h1", "h2", "h3",
    "h4", "h5", "h6", "header", "hr", "i", "iframe", "img",
    "input", "ins", "kbd", "label", "li", "main", "mark", "nav",
    "ol", "optgroup", "option", "p", "picture", "pre", "q", "s",
    "section", "select", "small", "source", "span", "strong",
    "sub", "summary", "sup", "table", "tbody", "td", "textarea",
    "tfoot", "th", "thead", "time", "tr", "u", "ul", "var", "video"
  ];

  const JS_KEYWORDS = [
    "async", "await", "break", "case", "catch", "class", "const",
    "continue", "debugger", "default", "delete", "do", "else",
    "export", "extends", "false", "finally", "for", "function",
    "get", "if", "import", "in", "instanceof", "let", "new", "null",
    "of", "return", "set", "static", "super", "switch", "this",
    "throw", "true", "try", "typeof", "undefined", "var", "void",
    "while", "with", "yield", "NaN", "Infinity", "console",
    "document", "window", "JSON", "Math", "Promise", "Array",
    "Object", "String", "Number", "Boolean"
  ];

  const YAML_VALUES = [
    "true", "false", "null", "yes", "no", "on", "off", "~",
    "---", "...", "!!str", "!!int", "!!float", "!!bool",
    "!!null", "!!map", "!!seq", "!!timestamp", "!!binary"
  ];

  const LANGUAGES = [
    "javascript", "js", "json", "jsonc", "yaml", "yml", "html",
    "xml", "css", "markdown", "md", "bash", "shell", "python",
    "sql", "text"
  ];

  function snippet(label, marked, detail, kind, match = "") {
    return { label, marked, detail, kind, match };
  }

  function plain(label, insertText, detail, kind, match = "") {
    return { label, insertText, detail, kind, match };
  }

  function parseMarked(marked) {
    const open = marked.indexOf("⟦");
    const close = marked.indexOf("⟧");

    if (open === -1 || close === -1 || close < open) {
      return {
        text: marked,
        selectionStart: marked.length,
        selectionEnd: marked.length
      };
    }

    return {
      text:
        marked.slice(0, open) +
        marked.slice(open + 1, close) +
        marked.slice(close + 1),
      selectionStart: open,
      selectionEnd: close - 1
    };
  }

  const SPECIAL_HTML = {
    a: '<a href="https://example.com">⟦link text⟧</a>',
    b: "<b>⟦bold text⟧</b>",
    i: "<i>⟦italic text⟧</i>",
    img: '<img src="⟦image.png⟧" alt="Description">',
    figure: [
      "<figure>",
      '  <img src="image.png" alt="Description">',
      "  <figcaption>⟦Caption⟧</figcaption>",
      "</figure>"
    ].join("\n"),
    ul: [
      "<ul>",
      "  <li>⟦List item⟧</li>",
      "  <li>List item</li>",
      "</ul>"
    ].join("\n"),
    ol: [
      "<ol>",
      "  <li>⟦List item⟧</li>",
      "  <li>List item</li>",
      "</ol>"
    ].join("\n"),
    table: [
      "<table>",
      "  <thead>",
      "    <tr>",
      "      <th>⟦Heading⟧</th>",
      "      <th>Heading</th>",
      "    </tr>",
      "  </thead>",
      "  <tbody>",
      "    <tr>",
      "      <td>Cell</td>",
      "      <td>Cell</td>",
      "    </tr>",
      "  </tbody>",
      "</table>"
    ].join("\n"),
    tr: [
      "<tr>",
      "  <td>⟦Cell⟧</td>",
      "  <td>Cell</td>",
      "</tr>"
    ].join("\n"),
    td: "<td>⟦Cell⟧</td>",
    th: "<th>⟦Heading⟧</th>",
    li: "<li>⟦List item⟧</li>",
    details: [
      "<details>",
      "  <summary>⟦Summary⟧</summary>",
      "",
      "  Content",
      "</details>"
    ].join("\n"),
    code: "<code>⟦code⟧</code>",
    pre: "<pre>⟦code⟧</pre>",
    blockquote: "<blockquote>⟦Quote⟧</blockquote>",
    br: "<br>",
    hr: "<hr>"
  };

  const HTML_ITEMS = HTML_TAGS.map(tag => {
    const marked =
      SPECIAL_HTML[tag] ||
      (VOID_TAGS.has(tag)
        ? `<${tag}>`
        : `<${tag}>⟦text⟧</${tag}>`);

    return snippet(
      `<${tag}>`,
      marked,
      VOID_TAGS.has(tag)
        ? "HTML void element"
        : "HTML element",
      "HTML",
      tag
    );
  });

  const CLOSING_TAG_ITEMS = HTML_TAGS
    .filter(tag => !VOID_TAGS.has(tag))
    .map(tag =>
      plain(
        `</${tag}>`,
        `</${tag}>`,
        "Closing HTML tag",
        "HTML",
        tag
      )
    );

  const ATTRIBUTE_SNIPPETS = {
    href: 'href="⟦https://example.com⟧"',
    src: 'src="⟦image.png⟧"',
    alt: 'alt="⟦Description⟧"',
    class: 'class="⟦class-name⟧"',
    id: 'id="⟦element-id⟧"',
    title: 'title="⟦Title⟧"',
    width: 'width="⟦300⟧"',
    height: 'height="⟦200⟧"',
    loading: 'loading="⟦lazy⟧"',
    target: 'target="⟦_blank⟧"',
    rel: 'rel="⟦noopener noreferrer⟧"',
    colspan: 'colspan="⟦2⟧"',
    rowspan: 'rowspan="⟦2⟧"',
    type: 'type="⟦text⟧"',
    name: 'name="⟦name⟧"',
    value: 'value="⟦value⟧"',
    role: 'role="⟦region⟧"',
    "aria-label": 'aria-label="⟦Label⟧"',
    open: "open",
    controls: "controls",
    disabled: "disabled",
    required: "required"
  };

  const ATTRIBUTE_ITEMS = Object.keys(ATTRIBUTE_SNIPPETS).map(
    attribute =>
      snippet(
        attribute,
        ATTRIBUTE_SNIPPETS[attribute],
        "HTML attribute",
        "Attribute",
        attribute
      )
  );

  const MARKDOWN_ITEMS = [
    snippet("# Heading 1", "# ⟦Heading⟧", "Markdown heading", "Markdown"),
    snippet("## Heading 2", "## ⟦Heading⟧", "Markdown heading", "Markdown"),
    snippet("### Heading 3", "### ⟦Heading⟧", "Markdown heading", "Markdown"),
    snippet("Bold", "**⟦bold⟧**", "Strong emphasis", "Markdown"),
    snippet("Italic", "*⟦italic⟧*", "Emphasis", "Markdown"),
    snippet("Strikethrough", "~~⟦deleted⟧~~", "Deletion", "Markdown"),
    snippet("Inline code", "`⟦code⟧`", "Code span", "Markdown"),
    snippet(
      "Code fence",
      "```markdown\n⟦code⟧\n```",
      "Fenced code block",
      "Markdown"
    ),
    snippet(
      "Link",
      "[⟦link text⟧](https://example.com)",
      "Markdown link",
      "Markdown"
    ),
    snippet(
      "Image",
      "![⟦alt text⟧](image.png)",
      "Markdown image",
      "Markdown"
    ),
    snippet("Blockquote", "> ⟦quote⟧", "Markdown quote", "Markdown"),
    snippet("Bullet list", "- ⟦List item⟧", "Markdown list", "Markdown"),
    snippet(
      "Numbered list",
      "1. ⟦List item⟧",
      "Markdown list",
      "Markdown"
    ),
    snippet("Task list", "- [ ] ⟦Task⟧", "Markdown task", "Markdown"),
    snippet(
      "Table",
      "| ⟦Heading⟧ | Heading |\n| --- | --- |\n| Cell | Cell |",
      "Markdown table",
      "Markdown"
    ),
    snippet(
      "Horizontal rule",
      "---\n",
      "Markdown horizontal rule",
      "Markdown"
    ),
    snippet(
      "Liquid if / else",
      "{% if ⟦condition⟧ %}\n\n{% else %}\n\n{% endif %}",
      "Condition block",
      "Template"
    ),
    snippet(
      "Liquid for",
      "{% for ⟦item⟧ in items %}\n\n{% endfor %}",
      "Loop block",
      "Template"
    )
  ];

  const BRACE_ITEMS = [
    snippet("Parentheses ( )", "(⟦text⟧)", "Parenthesis pair", "Brace"),
    snippet("Brackets [ ]", "[⟦text⟧]", "Square-bracket pair", "Brace"),
    snippet("Braces { }", "{⟦text⟧}", "Curly-brace pair", "Brace"),
    snippet(
      "Angle brackets < >",
      "<⟦text⟧>",
      "Angle-bracket pair",
      "Brace"
    ),
    snippet(
      "Template variable {{ }}",
      "{{ ⟦value⟧ }}",
      "Template variable",
      "Brace"
    ),
    snippet(
      "Liquid block {% %}",
      "{% if ⟦condition⟧ %}\n\n{% endif %}",
      "Liquid/Nunjucks block",
      "Brace"
    ),
    snippet(
      "Template comment {# #}",
      "{# ⟦comment⟧ #}",
      "Template comment",
      "Brace"
    ),
    snippet(
      "JS interpolation ${ }",
      "${⟦expression⟧}",
      "Template literal value",
      "Brace"
    )
  ];

  const JS_ITEMS = [
    ...JS_KEYWORDS.map(keyword =>
      plain(keyword, keyword, "JavaScript keyword", "JS", keyword)
    ),
    snippet("const declaration", "const ⟦name⟧ = value;", "JavaScript", "JS"),
    snippet("let declaration", "let ⟦name⟧ = value;", "JavaScript", "JS"),
    snippet(
      "function",
      "function ⟦name⟧() {\n  \n}",
      "JavaScript function",
      "JS"
    ),
    snippet(
      "arrow function",
      "const ⟦name⟧ = (value) => {\n  return value;\n};",
      "Arrow function",
      "JS"
    ),
    snippet(
      "if statement",
      "if (⟦condition⟧) {\n  \n}",
      "JavaScript condition",
      "JS"
    ),
    snippet(
      "if / else",
      "if (⟦condition⟧) {\n  \n} else {\n  \n}",
      "JavaScript condition",
      "JS"
    ),
    snippet(
      "for loop",
      "for (let ⟦index⟧ = 0; index < length; index += 1) {\n  \n}",
      "JavaScript loop",
      "JS"
    ),
    snippet(
      "for…of loop",
      "for (const ⟦item⟧ of items) {\n  \n}",
      "JavaScript loop",
      "JS"
    ),
    snippet(
      "try / catch",
      "try {\n  ⟦operation⟧\n} catch (error) {\n  console.error(error);\n}",
      "Error handling",
      "JS"
    ),
    snippet("console.log", "console.log(⟦value⟧);", "Logging", "JS"),
    snippet(
      "querySelector",
      'document.querySelector("⟦selector⟧")',
      "DOM query",
      "JS"
    ),
    snippet(
      "addEventListener",
      'addEventListener("⟦event⟧", (event) => {\n  \n});',
      "Event listener",
      "JS"
    ),
    snippet(
      "JSON.stringify",
      "JSON.stringify(⟦value⟧, null, 2)",
      "JSON serialization",
      "JS"
    ),
    snippet("JSON.parse", "JSON.parse(⟦text⟧)", "JSON parsing", "JS")
  ];

  const YAML_ITEMS = [
    ...YAML_VALUES.map(value =>
      plain(value, value, "YAML keyword/value", "YAML", value)
    ),
    snippet("Key / value", "⟦key⟧: value", "YAML mapping", "YAML"),
    snippet(
      "Nested mapping",
      "⟦key⟧:\n  nested: value",
      "YAML nested mapping",
      "YAML"
    ),
    snippet(
      "Sequence",
      "⟦key⟧:\n  - item\n  - item",
      "YAML sequence",
      "YAML"
    ),
    snippet(
      "Sequence item",
      "- ⟦item⟧",
      "YAML sequence item",
      "YAML"
    ),
    snippet(
      "Document start",
      "---\n⟦content⟧",
      "YAML document",
      "YAML"
    )
  ];

  const JSON_ITEMS = [
    plain("true", "true", "JSON boolean", "JSON"),
    plain("false", "false", "JSON boolean", "JSON"),
    plain("null", "null", "JSON null", "JSON"),
    snippet(
      "String property",
      '"⟦key⟧": "value"',
      "JSON property",
      "JSON"
    ),
    snippet(
      "Number property",
      '"⟦key⟧": 0',
      "JSON property",
      "JSON"
    ),
    snippet(
      "Boolean property",
      '"⟦key⟧": true',
      "JSON property",
      "JSON"
    ),
    snippet(
      "Object",
      '{\n  "⟦key⟧": "value"\n}',
      "JSON object",
      "JSON"
    ),
    snippet(
      "Array",
      '[\n  "⟦item⟧"\n]',
      "JSON array",
      "JSON"
    )
  ];

  function setup(editor) {
    editor.setAttribute("aria-autocomplete", "list");

    const popup = document.createElement("div");
    popup.id = "editorAutocomplete";
    popup.className = "editor-autocomplete";
    popup.hidden = true;
    popup.setAttribute("role", "listbox");
    popup.setAttribute("aria-label", "Editor autocomplete suggestions");
    document.body.appendChild(popup);

    const mirror = document.createElement("div");
    mirror.setAttribute("aria-hidden", "true");
    mirror.style.cssText =
      "position:absolute;left:-99999px;top:0;visibility:hidden;" +
      "pointer-events:none;overflow:hidden;";
    document.body.appendChild(mirror);

    const state = {
      visible: false,
      items: [],
      active: 0,
      from: 0,
      to: 0,
      prefix: ""
    };

    let suppressAuto = false;
    let popupPointerDown = false;

    function normalizeLanguage(language) {
      const value = (language || "").toLowerCase();

      const aliases = {
        js: "javascript",
        jsx: "javascript",
        mjs: "javascript",
        cjs: "javascript",
        node: "javascript",
        ts: "javascript",
        typescript: "javascript",
        jsonc: "json",
        json5: "json",
        yml: "yaml",
        htm: "html",
        xhtml: "html",
        xml: "html",
        svg: "html",
        md: "markdown"
      };

      return aliases[value] || value;
    }

    function getOpenFence(position) {
      const lines = editor.value
        .slice(0, position)
        .split("\n");

      let openFence = null;

      for (const line of lines) {
        const match = line.match(
          /^\s*(`{3,}|~{3,})(.*)$/
        );

        if (!match) continue;

        const marker = match[1];
        const remainder = match[2].trim();

        if (!openFence) {
          openFence = {
            marker,
            language: normalizeLanguage(
              remainder.split(/\s+/)[0] || ""
            )
          };
        } else if (
          marker[0] === openFence.marker[0] &&
          marker.length >= openFence.marker.length &&
          !remainder
        ) {
          openFence = null;
        }
      }

      return openFence;
    }

    function inYamlFrontMatter(position) {
      const text = editor.value;

      if (
        !text.startsWith("---\n") &&
        !text.startsWith("---\r\n")
      ) {
        return false;
      }

      const closing = text
        .slice(4)
        .search(/\r?\n---(?:\r?\n|$)/);

      if (closing === -1) return position >= 4;

      return position <= 4 + closing;
    }

    function languageContext(position) {
      const fence = getOpenFence(position);

      let language = fence
        ? fence.language
        : inYamlFrontMatter(position)
          ? "yaml"
          : "markdown";

      language = normalizeLanguage(language);

      const markdown =
        !fence && language === "markdown";

      const htmlAllowed =
        markdown ||
        language === "html" ||
        (!fence &&
          !["javascript", "json", "yaml"].includes(language));

      return {
        fence,
        language,
        markdown,
        htmlAllowed,
        javascript: language === "javascript",
        json: language === "json",
        yaml: language === "yaml"
      };
    }

    function filterItems(items, prefix) {
      const needle = (prefix || "").toLowerCase();
      const seen = new Set();

      return items
        .map((item, index) => {
          const label = item.label.toLowerCase();
          const match = (
            item.match || item.label
          ).toLowerCase();

          const cleanLabel = label.replace(
            /^[^a-z0-9_$]+/i,
            ""
          );

          let score = 0;

          if (needle) {
            if (
              match.startsWith(needle) ||
              cleanLabel.startsWith(needle)
            ) {
              score = 0;
            } else if (label.startsWith(needle)) {
              score = 1;
            } else if (
              match.includes(needle) ||
              cleanLabel.includes(needle)
            ) {
              score = 2;
            } else {
              return null;
            }
          }

          const key =
            `${item.label}\u0000` +
            (item.marked || item.insertText);

          if (seen.has(key)) return null;
          seen.add(key);

          return { item, index, score };
        })
        .filter(Boolean)
        .sort(
          (a, b) =>
            a.score - b.score || a.index - b.index
        )
        .slice(0, MAX_ITEMS)
        .map(entry => entry.item);
    }

    function makeRequest(items, prefix, from, to, auto) {
      const filtered = filterItems(items, prefix);
      if (!filtered.length) return null;

      return {
        items: filtered,
        prefix: prefix || "",
        from,
        to,
        auto: Boolean(auto)
      };
    }

    function markdownItemsForLine(line) {
      if (/^\s*#{1,6}/.test(line)) {
        return MARKDOWN_ITEMS.filter(item =>
          item.label.includes("Heading")
        );
      }

      if (/^\s*>/.test(line)) {
        return MARKDOWN_ITEMS.filter(
          item => item.label === "Blockquote"
        );
      }

      if (/^\s*\d+\./.test(line)) {
        return MARKDOWN_ITEMS.filter(
          item => item.label === "Numbered list"
        );
      }

      if (/^\s*[-+*]/.test(line)) {
        return MARKDOWN_ITEMS.filter(item =>
          [
            "Bullet list",
            "Task list",
            "Bold",
            "Italic"
          ].includes(item.label)
        );
      }

      if (/^\s*(`{1,3}|~{3,})/.test(line)) {
        return MARKDOWN_ITEMS.filter(item =>
          ["Inline code", "Code fence"].includes(item.label)
        );
      }

      return MARKDOWN_ITEMS;
    }

    function buildRequest(manual) {
      const position = editor.selectionStart;
      const text = editor.value;
      const before = text.slice(0, position);
      const lineStart = before.lastIndexOf("\n") + 1;
      const line = before.slice(lineStart);
      const context = languageContext(position);

      let match = line.match(
        /^\s*(`{3,}|~{3,})([^\s`]*)$/
      );

      if (match) {
        const prefix = match[2] || "";

        return makeRequest(
          LANGUAGES.map(language =>
            plain(
              language,
              language,
              "Code-fence language",
              "Language",
              language
            )
          ),
          prefix,
          position - prefix.length,
          position,
          true
        );
      }

      if (context.htmlAllowed) {
        match = before.match(
          /<\/([A-Za-z][\w:-]*)?$/
        );

        if (match) {
          const prefix = match[1] || "";
          const to =
            text[position] === ">"
              ? position + 1
              : position;

          return makeRequest(
            CLOSING_TAG_ITEMS,
            prefix,
            position - match[0].length,
            to,
            true
          );
        }

        match = before.match(
          /<([A-Za-z][\w:-]*)?$/
        );

        if (match) {
          const prefix = match[1] || "";
          const to =
            text[position] === ">"
              ? position + 1
              : position;

          return makeRequest(
            HTML_ITEMS,
            prefix,
            position - match[0].length,
            to,
            prefix.length > 0
          );
        }

        const lastOpen = before.lastIndexOf("<");
        const lastClose = before.lastIndexOf(">");

        if (lastOpen > lastClose) {
          const tagFragment = before.slice(lastOpen);
          const quoteCount =
            (tagFragment.match(/"/g) || []).length +
            (tagFragment.match(/'/g) || []).length;

          if (
            /^<[A-Za-z][^>]*$/.test(tagFragment) &&
            quoteCount % 2 === 0
          ) {
            const attributeMatch = tagFragment.match(
              /([A-Za-z_:][\w:.-]*)$/
            );

            const prefix = attributeMatch
              ? attributeMatch[1]
              : "";

            if (manual || prefix) {
              return makeRequest(
                ATTRIBUTE_ITEMS,
                prefix,
                position - prefix.length,
                position,
                Boolean(prefix)
              );
            }
          }
        }
      }

      match = before.match(
        /(\{\{|\{%|\{#)([A-Za-z0-9_-]*)$/
      );

      if (match) {
        const opener = match[1];
        const prefix = match[2] || "";

        const closer =
          opener === "{{"
            ? "}}"
            : opener === "{%"
              ? "%}"
              : "#}";

        const to = text.startsWith(closer, position)
          ? position + closer.length
          : position;

        let items;

        if (opener === "{{") {
          items = [
            snippet(
              "Variable",
              "{{ ⟦value⟧ }}",
              "Template variable",
              "Template"
            ),
            snippet(
              "Variable path",
              "{{ ⟦object.property⟧ }}",
              "Nested value",
              "Template"
            )
          ];
        } else if (opener === "{%") {
          items = [
            snippet(
              "if / else",
              "{% if ⟦condition⟧ %}\n\n{% else %}\n\n{% endif %}",
              "Condition block",
              "Template"
            ),
            snippet(
              "if",
              "{% if ⟦condition⟧ %}\n\n{% endif %}",
              "Condition block",
              "Template"
            ),
            snippet(
              "for",
              "{% for ⟦item⟧ in items %}\n\n{% endfor %}",
              "Loop block",
              "Template"
            ),
            snippet(
              "unless",
              "{% unless ⟦condition⟧ %}\n\n{% endunless %}",
              "Condition block",
              "Template"
            )
          ];
        } else {
          items = [
            snippet(
              "Comment",
              "{# ⟦comment⟧ #}",
              "Template comment",
              "Template"
            )
          ];
        }

        return makeRequest(
          items,
          prefix,
          position - match[0].length,
          to,
          true
        );
      }

      const wordMatch = before.match(
        /([A-Za-z_$][\w$-]*)$/
      );

      const word = wordMatch ? wordMatch[1] : "";
      const wordStart = position - word.length;

      if (
        context.javascript &&
        (manual || word.length >= 2)
      ) {
        return makeRequest(
          JS_ITEMS,
          word,
          wordStart,
          position,
          word.length >= 2
        );
      }

      if (context.json && (manual || word.length >= 1)) {
        return makeRequest(
          JSON_ITEMS,
          word,
          wordStart,
          position,
          word.length >= 1
        );
      }

      if (context.yaml && (manual || word.length >= 1)) {
        return makeRequest(
          YAML_ITEMS,
          word,
          wordStart,
          position,
          word.length >= 1
        );
      }

      if (
        context.markdown &&
        line.trim() &&
        /^\s{0,3}(?:#{1,6}|>|[-+*]|\d+\.|`{1,3}|~{3,}|!\[|\[)/.test(
          line
        )
      ) {
        return makeRequest(
          markdownItemsForLine(line),
          "",
          lineStart,
          position,
          true
        );
      }

      if (manual) {
        let items = [...BRACE_ITEMS];

        if (context.markdown) {
          items.push(...MARKDOWN_ITEMS);
        }

        if (context.htmlAllowed) {
          items.push(...HTML_ITEMS);
        }

        if (context.javascript) {
          items.push(...JS_ITEMS);
        }

        if (context.json) {
          items.push(...JSON_ITEMS);
        }

        if (context.yaml) {
          items.push(...YAML_ITEMS);
        }

        if (
          !context.markdown &&
          !context.htmlAllowed &&
          !context.javascript &&
          !context.json &&
          !context.yaml
        ) {
          items.push(
            ...MARKDOWN_ITEMS,
            ...HTML_ITEMS,
            ...JS_ITEMS,
            ...JSON_ITEMS,
            ...YAML_ITEMS
          );
        }

        return makeRequest(
          items,
          word,
          word ? wordStart : position,
          position,
          false
        );
      }

      return null;
    }

    function renderPopup() {
      popup.replaceChildren();

      state.items.forEach((item, index) => {
        const button = document.createElement("button");
        button.type = "button";
        button.id = `autocomplete-option-${index}`;
        button.className = "editor-autocomplete-item";
        button.dataset.index = String(index);
        button.setAttribute("role", "option");
        button.tabIndex = -1;

        const label = document.createElement("span");
        label.className = "editor-autocomplete-label";
        label.textContent = item.label;

        const kind = document.createElement("span");
        kind.className = "editor-autocomplete-kind";
        kind.textContent = item.kind;

        const detail = document.createElement("span");
        detail.className = "editor-autocomplete-detail";
        detail.textContent = item.detail;

        button.append(label, kind, detail);
        popup.appendChild(button);
      });

      const footer = document.createElement("div");
      footer.className = "editor-autocomplete-footer";
      footer.textContent =
        "↑/↓ navigate · Tab/Enter insert · Esc close";
      popup.appendChild(footer);

      setActive(state.active, false);
    }

    function setActive(index, scroll = true) {
      const count = state.items.length;
      if (!count) return;

      state.active = (index + count) % count;

      const buttons = popup.querySelectorAll(
        ".editor-autocomplete-item"
      );

      buttons.forEach((button, buttonIndex) => {
        button.setAttribute(
          "aria-selected",
          buttonIndex === state.active
            ? "true"
            : "false"
        );
      });

      const active = buttons[state.active];

      if (active) {
        popup.setAttribute(
          "aria-activedescendant",
          active.id
        );

        if (scroll) {
          active.scrollIntoView({ block: "nearest" });
        }
      }
    }

    function caretCoordinates() {
      const style = window.getComputedStyle(editor);

      const properties = [
        "fontFamily",
        "fontSize",
        "fontWeight",
        "fontStyle",
        "lineHeight",
        "letterSpacing",
        "textTransform",
        "textIndent",
        "tabSize",
        "paddingTop",
        "paddingRight",
        "paddingBottom",
        "paddingLeft"
      ];

      for (const property of properties) {
        mirror.style[property] = style[property];
      }

      const horizontalPadding =
        (Number.parseFloat(style.paddingLeft) || 0) +
        (Number.parseFloat(style.paddingRight) || 0);

      mirror.style.boxSizing = "content-box";
      mirror.style.width =
        `${Math.max(
          0,
          editor.clientWidth - horizontalPadding
        )}px`;

      mirror.style.whiteSpace =
        editor.wrap === "off" ? "pre" : "pre-wrap";

      mirror.style.overflowWrap =
        editor.wrap === "off" ? "normal" : "break-word";

      mirror.style.wordWrap =
        editor.wrap === "off" ? "normal" : "break-word";

      mirror.textContent = editor.value.slice(
        0,
        editor.selectionStart
      );

      const marker = document.createElement("span");
      marker.textContent = "\u200b";
      mirror.appendChild(marker);

      const fontSize =
        Number.parseFloat(style.fontSize) || 14;

      const lineHeight =
        Number.parseFloat(style.lineHeight) ||
        fontSize * 1.4;

      return {
        left: marker.offsetLeft,
        top: marker.offsetTop + lineHeight,
        lineHeight
      };
    }

    function positionPopup() {
      if (!state.visible) return;

      const coordinates = caretCoordinates();
      const rect = editor.getBoundingClientRect();
      const popupWidth = popup.offsetWidth;
      const popupHeight = popup.offsetHeight;

      const caretLeft =
        rect.left +
        editor.clientLeft +
        coordinates.left -
        editor.scrollLeft;

      const caretTop =
        rect.top +
        editor.clientTop +
        coordinates.top -
        editor.scrollTop;

      let left = caretLeft;
      let top = caretTop + 3;

      if (left + popupWidth > window.innerWidth - 8) {
        left = window.innerWidth - popupWidth - 8;
      }

      if (left < 8) left = 8;

      if (top + popupHeight > window.innerHeight - 8) {
        top =
          caretTop -
          coordinates.lineHeight -
          popupHeight -
          5;
      }

      if (top < 8) top = 8;

      popup.style.left = `${Math.round(left)}px`;
      popup.style.top = `${Math.round(top)}px`;
    }

    function showRequest(request) {
      if (!request || !request.items.length) {
        hidePopup();
        return;
      }

      state.items = request.items;
      state.active = 0;
      state.from = request.from;
      state.to = request.to;
      state.prefix = request.prefix;
      state.visible = true;

      popup.hidden = false;
      popup.style.visibility = "hidden";

      renderPopup();
      positionPopup();

      popup.style.visibility = "visible";

      editor.setAttribute("aria-controls", popup.id);
      editor.setAttribute("aria-expanded", "true");
    }

    function hidePopup() {
      state.visible = false;
      state.items = [];
      popup.hidden = true;

      editor.removeAttribute("aria-activedescendant");
      editor.setAttribute("aria-expanded", "false");
    }

    function updateAutomatic() {
      if (suppressAuto) return;

      const request = buildRequest(false);

      if (request && request.auto) {
        showRequest(request);
      } else {
        hidePopup();
      }
    }

    function showManual() {
      const request = buildRequest(true);

      if (request) {
        showRequest(request);
      } else {
        hidePopup();
      }
    }

    function dispatchFromAutocomplete(source) {
      suppressAuto = true;

      try {
        editor.dispatchEvent(
          new Event("input", { bubbles: true })
        );

        editor.dispatchEvent(
          new CustomEvent("editor:change", {
            bubbles: true,
            detail: { source }
          })
        );
      } finally {
        suppressAuto = false;
      }
    }

    function acceptActive() {
      if (!state.visible || !state.items.length) return;

      const item = state.items[state.active];

      const resolved = item.marked
        ? parseMarked(item.marked)
        : {
            text: item.insertText,
            selectionStart: item.insertText.length,
            selectionEnd: item.insertText.length
          };

      const from = Math.min(
        state.from,
        editor.value.length
      );

      const to = Math.min(
        Math.max(state.to, from),
        editor.value.length
      );

      hidePopup();

      editor.focus({ preventScroll: true });
      editor.setRangeText(
        resolved.text,
        from,
        to,
        "end"
      );

      editor.selectionStart = Math.min(
        from + resolved.selectionStart,
        editor.value.length
      );

      editor.selectionEnd = Math.min(
        from + resolved.selectionEnd,
        editor.value.length
      );

      dispatchFromAutocomplete("autocomplete");
    }

    /*
     * Handle the final ">" while typing an opening HTML tag.
     * This runs on keydown, so it does not depend on InputEvent.data.
     */
    function handleHtmlGreaterThan(event) {
      if (event.key !== ">") return false;

      const start = editor.selectionStart;

      if (start !== editor.selectionEnd) return false;
      if (!languageContext(start).htmlAllowed) return false;

      const before = editor.value.slice(0, start);

      const match = before.match(
        /<([A-Za-z][\w:-]*)((?:\s+[^<>]*?)?)(\/)?$/
      );

      if (!match) return false;

      const tag = match[1];

      if (!tag || match[3]) return false;
      if (VOID_TAGS.has(tag.toLowerCase())) return false;

      const closing = `</${tag}>`;
      const next = editor.value.slice(start);

      event.preventDefault();

      if (next.startsWith(closing)) {
        editor.setRangeText(">", start, start, "end");
        editor.selectionStart = start + 1;
        editor.selectionEnd = start + 1;
      } else {
        editor.setRangeText(
          ">" + closing,
          start,
          start,
          "end"
        );

        editor.selectionStart = start + 1;
        editor.selectionEnd = start + 1;
      }

      dispatchFromAutocomplete("html-auto-close");
      return true;
    }

    /*
     * Fallback for browsers/input methods that do not expose
     * the typed character through keydown.
     */
    function autoCloseHtmlTag() {
      const position = editor.selectionStart;

      if (position !== editor.selectionEnd) return;
      if (!languageContext(position).htmlAllowed) return;

      const before = editor.value.slice(0, position);

      const match = before.match(
        /<([A-Za-z][\w:-]*)(?:\s[^<>]*)?>$/
      );

      if (!match) return;

      const tag = match[1];

      if (VOID_TAGS.has(tag.toLowerCase())) return;

      const closing = `</${tag}>`;

      if (editor.value.slice(position).startsWith(closing)) {
        return;
      }

      editor.setRangeText(
        closing,
        position,
        position,
        "end"
      );

      editor.selectionStart = position;
      editor.selectionEnd = position;

      dispatchFromAutocomplete("html-auto-close");
    }

    function handlePairKey(event) {
      const character = event.key;
      const start = editor.selectionStart;
      const end = editor.selectionEnd;
      const text = editor.value;

      if (
        start === end &&
        CLOSERS.has(character) &&
        text[start] === character
      ) {
        event.preventDefault();
        editor.selectionStart = start + 1;
        editor.selectionEnd = start + 1;
        return true;
      }

      const closing = PAIRS[character];
      if (!closing) return false;

      if (
        start === end &&
        (character === '"' ||
          character === "'" ||
          character === "`")
      ) {
        const previous = text[start - 1] || "";
        const next = text[start] || "";

        if (
          character === "'" &&
          /[\p{L}\p{N}]/u.test(previous)
        ) {
          return false;
        }

        if (/[\p{L}\p{N}_]/u.test(next)) {
          return false;
        }
      }

      event.preventDefault();

      const selected = text.slice(start, end);

      if (selected) {
        editor.setRangeText(
          character + selected + closing,
          start,
          end,
          "end"
        );

        editor.selectionStart = start + 1;
        editor.selectionEnd =
          start + 1 + selected.length;
      } else {
        editor.setRangeText(
          character + closing,
          start,
          start,
          "end"
        );

        editor.selectionStart = start + 1;
        editor.selectionEnd = start + 1;
      }

      dispatchFromAutocomplete("auto-pair");
      return true;
    }

    function handlePairBackspace(event) {
      const start = editor.selectionStart;
      const end = editor.selectionEnd;

      if (start !== end || start === 0) return false;

      const opener = editor.value[start - 1];
      const closer = editor.value[start];

      if (PAIRS[opener] !== closer) return false;

      event.preventDefault();

      editor.setRangeText(
        "",
        start - 1,
        start + 1,
        "end"
      );

      editor.selectionStart = start - 1;
      editor.selectionEnd = start - 1;

      dispatchFromAutocomplete("auto-pair-delete");
      return true;
    }

    function handlePairEnter(event) {
      const position = editor.selectionStart;

      if (position !== editor.selectionEnd || position === 0) {
        return false;
      }

      const text = editor.value;
      const before = text[position - 1];
      const after = text[position];

      const bracePair =
        PAIRS[before] === after &&
        ["(", "[", "{"].includes(before);

      const tagPair =
        before === ">" &&
        after === "<" &&
        /^<\/[A-Za-z][\w:-]*>/.test(
          text.slice(position)
        );

      if (!bracePair && !tagPair) return false;

      event.preventDefault();

      const lineStart =
        text.lastIndexOf("\n", position - 1) + 1;

      const indentation = (
        text
          .slice(lineStart, position)
          .match(/^\s*/) || [""]
      )[0];

      const innerIndent = `${indentation}  `;
      const insertion =
        `\n${innerIndent}\n${indentation}`;

      editor.setRangeText(
        insertion,
        position,
        position,
        "end"
      );

      editor.selectionStart =
        position + 1 + innerIndent.length;

      editor.selectionEnd = editor.selectionStart;

      dispatchFromAutocomplete("auto-indent");
      return true;
    }

    function onKeydown(event) {
      if (event.isComposing) return;

      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        event.code === "Space"
      ) {
        event.preventDefault();

        if (state.visible) {
          hidePopup();
        } else {
          showManual();
        }

        return;
      }

      if (state.visible) {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          setActive(state.active + 1);
          return;
        }

        if (event.key === "ArrowUp") {
          event.preventDefault();
          setActive(state.active - 1);
          return;
        }

        if (
          event.key === "Tab" ||
          event.key === "Enter"
        ) {
          event.preventDefault();
          acceptActive();
          return;
        }

        if (event.key === "Escape") {
          event.preventDefault();
          hidePopup();
          return;
        }
      }

      if (
        event.ctrlKey ||
        event.metaKey ||
        event.altKey
      ) {
        return;
      }

      if (event.key === "Backspace") {
        if (handlePairBackspace(event)) return;
      }

      if (event.key === "Enter") {
        if (handlePairEnter(event)) return;
      }

      if (event.key === ">") {
        if (handleHtmlGreaterThan(event)) return;
      }

      if (event.key.length === 1) {
        handlePairKey(event);
      }
    }

    /*
     * Capture phase ensures auto-pairing runs even if another
     * editor module also handles keydown.
     */
    editor.addEventListener("keydown", onKeydown, true);

    editor.addEventListener("input", event => {
      if (suppressAuto || event.isComposing) return;

      if (
        event.inputType === "insertText" &&
        event.data === ">"
      ) {
        autoCloseHtmlTag();
      }

      if (!suppressAuto) {
        updateAutomatic();
      }
    });

    editor.addEventListener("click", () => {
      if (state.visible) hidePopup();
    });

    editor.addEventListener("blur", () => {
      window.setTimeout(() => {
        if (!popupPointerDown) hidePopup();
      }, 140);
    });

    editor.addEventListener(
      "scroll",
      () => {
        if (state.visible) positionPopup();
      },
      { passive: true }
    );

    popup.addEventListener("mousedown", event => {
      const item = event.target.closest(
        ".editor-autocomplete-item"
      );

      if (!item) return;

      event.preventDefault();
      popupPointerDown = true;

      state.active =
        Number.parseInt(item.dataset.index, 10) || 0;

      acceptActive();
      popupPointerDown = false;
    });

    popup.addEventListener("mousemove", event => {
      const item = event.target.closest(
        ".editor-autocomplete-item"
      );

      if (!item) return;

      const index = Number.parseInt(
        item.dataset.index,
        10
      );

      if (
        Number.isFinite(index) &&
        index !== state.active
      ) {
        setActive(index, false);
      }
    });

    window.addEventListener("resize", () => {
      if (state.visible) positionPopup();
    });

    window.addEventListener(
      "scroll",
      () => {
        if (state.visible) positionPopup();
      },
      true
    );

    editor.dataset.autocompleteReady = "true";

    return {
      version: 2,
      show: showManual,
      hide: hidePopup,
      isOpen: () => state.visible
    };
  }

  function init() {
    const editor = document.getElementById("editor");
    if (!editor) return;

    try {
      window.EditorAutocomplete = setup(editor);
      console.info("Editor autocomplete ready.");
    } catch (error) {
      console.error(
        "Autocomplete initialization failed:",
        error
      );

      const status = document.getElementById("status");

      if (status) {
        status.textContent =
          "Autocomplete error: " + error.message;
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, {
      once: true
    });
  } else {
    init();
  }
})();