(function () {
  "use strict";

  if (window.EditorSearchScopeModule) {
    return;
  }

  window.EditorSearchScopeModule = {
    version: 1
  };

  var api = window.MarkdownEditor;
  var editor = document.getElementById("editor");

  if (!api || !editor) {
    return;
  }

  var byId = function (id) {
    return document.getElementById(id);
  };

  var findTerms = byId("findTerms");
  var replaceRules = byId("replaceRules");
  var regexMode = byId("regexMode");
  var caseSensitive = byId("caseSensitive");
  var wholeWords = byId("wholeWords");
  var searchStatus = byId("searchStatus");
  var searchResults = byId("searchResults");

  var MAX_MATCHES_PER_TERM = 20000;
  var MAX_VISIBLE_RESULTS = 200;

  var REGION_NAMES = [
    "headers",
    "comments",
    "filenames",
    "paths",
    "urls",
    "code",
    "keywords",
    "variables"
  ];

  var state = {
    scopeMode: "document",
    regionMode: "ignore",
    scope: null,
    regions: {
      headers: false,
      comments: false,
      filenames: false,
      paths: false,
      urls: false,
      code: false,
      keywords: false,
      variables: false
    },
    matches: [],
    activeIndex: -1,
    resultsVisible: false,
    internalEdit: false,
    ignoreInputUntil: 0
  };

  var regionCacheText = null;
  var regionCacheKey = "";
  var regionCacheRanges = [];

  var scopeModeSelect = null;
  var regionModeSelect = null;
  var scopeStatus = null;

  var KEYWORDS = [
    "await", "break", "case", "catch", "class", "const",
    "continue", "debugger", "def", "default", "delete", "do",
    "elif", "else", "elseif", "elsif", "end", "endif",
    "enum", "except", "export", "extends", "false", "finally",
    "for", "foreach", "from", "function", "get", "if",
    "implements", "import", "include", "instanceof",
    "interface", "lambda", "let", "loop", "macro", "match",
    "namespace", "new", "null", "package", "private",
    "protected", "public", "raise", "return", "set", "static",
    "struct", "super", "switch", "this", "throw", "true",
    "try", "typeof", "undefined", "unless", "var", "void",
    "when", "while", "with", "yield", "each"
  ];

  loadStyles();

  window.EditorSearchScope = {
    version: 1,
    isActive: isActive,
    filterMatches: filterMatches,
    getScope: function () {
      return state.scope
        ? {
            start: state.scope.start,
            end: state.scope.end
          }
        : null;
    }
  };

  setupUi();
  setupInterception();

  editor.addEventListener("input", onEditorInput);

  notifyScopeChange();

  function loadStyles() {
    if (document.getElementById("editorSearchScopeStyles")) {
      return;
    }

    try {
      var base = document.currentScript &&
        document.currentScript.src
        ? document.currentScript.src
        : window.location.href;

      var link = document.createElement("link");
      link.id = "editorSearchScopeStyles";
      link.rel = "stylesheet";
      link.href = new URL(
        "../css/search-scope.css",
        base
      ).href;

      (document.head || document.documentElement).appendChild(link);
    } catch (ignore) {
      /* The controls remain usable without the optional stylesheet. */
    }
  }

  function selectedRegionCount() {
    var count = 0;

    REGION_NAMES.forEach(function (name) {
      if (state.regions[name]) {
        count += 1;
      }
    });

    return count;
  }

  function isActive() {
    return (
      state.scopeMode === "selection" ||
      selectedRegionCount() > 0
    );
  }

  function filterMatches(matches, text) {
    if (!isActive()) {
      return matches;
    }

    var regionCount = selectedRegionCount();
    var ranges = regionCount
      ? getRegionRanges(text)
      : [];

    if (
      regionCount &&
      state.regionMode === "only" &&
      !ranges.length
    ) {
      return [];
    }

    return matches.filter(function (match) {
      if (state.scopeMode === "selection") {
        if (
          !state.scope ||
          match.start < state.scope.start ||
          match.end > state.scope.end
        ) {
          return false;
        }
      }

      if (regionCount) {
        if (state.regionMode === "only") {
          if (!rangeContainsMatch(ranges, match.start, match.end)) {
            return false;
          }
        } else if (
          rangesIntersect(ranges, match.start, match.end)
        ) {
          return false;
        }
      }

      return true;
    });
  }

  function getRegionRanges(text) {
    var key = JSON.stringify(state.regions);

    if (
      regionCacheText === text &&
      regionCacheKey === key
    ) {
      return regionCacheRanges;
    }

    var ranges = [];

    if (state.regions.headers) {
      addHeaderRanges(text, ranges);
    }

    if (state.regions.comments) {
      addCommentRanges(text, ranges);
    }

    if (state.regions.filenames) {
      addFilenameRanges(text, ranges);
    }

    if (state.regions.paths) {
      addPathRanges(text, ranges);
    }

    if (state.regions.urls) {
      addUrlRanges(text, ranges);
    }

    if (state.regions.code) {
      addCodeRanges(text, ranges);
    }

    if (state.regions.keywords) {
      addKeywordRanges(text, ranges);
    }

    if (state.regions.variables) {
      addVariableRanges(text, ranges);
    }

    regionCacheText = text;
    regionCacheKey = key;
    regionCacheRanges = mergeRanges(ranges);

    return regionCacheRanges;
  }

  function getLineData(text) {
    var lines = text.split("\n");
    var starts = [];
    var offset = 0;

    for (var index = 0; index < lines.length; index += 1) {
      starts.push(offset);
      offset += lines[index].length + 1;
    }

    return {
      lines: lines,
      starts: starts
    };
  }

  function addRange(ranges, start, end, textLength) {
    start = Math.max(0, Math.min(start, textLength));
    end = Math.max(0, Math.min(end, textLength));

    if (end > start) {
      ranges.push({
        start: start,
        end: end
      });
    }
  }

  function addRegexRanges(ranges, text, regex) {
    var match;

    while ((match = regex.exec(text))) {
      if (!match[0]) {
        regex.lastIndex += 1;
        continue;
      }

      addRange(
        ranges,
        match.index,
        match.index + match[0].length,
        text.length
      );
    }
  }

  function addCapturedRanges(ranges, text, regex) {
    var match;

    while ((match = regex.exec(text))) {
      if (!match[1]) {
        if (!match[0]) {
          regex.lastIndex += 1;
        }
        continue;
      }

      var relative = match[0].indexOf(match[1]);
      var start = match.index + Math.max(0, relative);
      var end = trimTokenEnd(text, start, start + match[1].length);

      addRange(ranges, start, end, text.length);
    }
  }

  function trimTokenEnd(text, start, end) {
    while (end > start && /[.,;:!?]/.test(text.charAt(end - 1))) {
      end -= 1;
    }

    var value = text.slice(start, end);
    var roundOpen = (value.match(/\(/g) || []).length;
    var roundClose = (value.match(/\)/g) || []).length;
    var squareOpen = (value.match(/\[/g) || []).length;
    var squareClose = (value.match(/\]/g) || []).length;

    while (
      end > start &&
      text.charAt(end - 1) === ")" &&
      roundClose > roundOpen
    ) {
      end -= 1;
      roundClose -= 1;
    }

    while (
      end > start &&
      text.charAt(end - 1) === "]" &&
      squareClose > squareOpen
    ) {
      end -= 1;
      squareClose -= 1;
    }

    return end;
  }

  function mergeRanges(ranges) {
    ranges.sort(function (left, right) {
      return left.start - right.start || left.end - right.end;
    });

    var merged = [];

    ranges.forEach(function (range) {
      if (range.end <= range.start) {
        return;
      }

      var previous = merged[merged.length - 1];

      if (previous && range.start <= previous.end) {
        previous.end = Math.max(previous.end, range.end);
      } else {
        merged.push({
          start: range.start,
          end: range.end
        });
      }
    });

    return merged;
  }

  function rangesIntersect(ranges, start, end) {
    var low = 0;
    var high = ranges.length - 1;

    while (low <= high) {
      var middle = (low + high) >> 1;
      var range = ranges[middle];

      if (range.end <= start) {
        low = middle + 1;
      } else if (range.start >= end) {
        high = middle - 1;
      } else {
        return true;
      }
    }

    return false;
  }

  function rangeContainsMatch(ranges, start, end) {
    for (var index = 0; index < ranges.length; index += 1) {
      var range = ranges[index];

      if (range.start > start) {
        break;
      }

      if (range.start <= start && range.end >= end) {
        return true;
      }
    }

    return false;
  }

  function addHeaderRanges(text, ranges) {
    addRegexRanges(
      ranges,
      text,
      /^ {0,3}#{1,6}(?:[ \t]+.*|[ \t]*)$/gm
    );

    addRegexRanges(
      ranges,
      text,
      /<h[1-6]\b[^>]*>[\s\S]*?<\/h[1-6]\s*>/gi
    );

    var data = getLineData(text);

    for (var index = 1; index < data.lines.length; index += 1) {
      var underline = data.lines[index];
      var previous = data.lines[index - 1];

      if (
        /^ {0,3}(?:=+|-+)[ \t]*$/.test(underline) &&
        previous.trim()
      ) {
        addRange(
          ranges,
          data.starts[index - 1],
          data.starts[index - 1] + previous.length,
          text.length
        );

        addRange(
          ranges,
          data.starts[index],
          data.starts[index] + underline.length,
          text.length
        );
      }
    }
  }

  function addCommentRanges(text, ranges) {
    addRegexRanges(
      ranges,
      text,
      /<!--[\s\S]*?(?:-->|$)/g
    );

    addRegexRanges(
      ranges,
      text,
      /\/\*[\s\S]*?(?:\*\/|$)/g
    );

    addRegexRanges(
      ranges,
      text,
      /^[ \t]*\/\/.*$/gm
    );

    addRegexRanges(
      ranges,
      text,
      /^[ \t]*#(?![ \t#]).*$/gm
    );

    addRegexRanges(
      ranges,
      text,
      /\{\{!--[\s\S]*?--\}\}/g
    );

    addRegexRanges(
      ranges,
      text,
      /\{\{![\s\S]*?\}\}/g
    );
  }

  function addFilenameRanges(text, ranges) {
    var extensions = [
      "md", "markdown", "txt", "text", "html", "htm",
      "css", "js", "mjs", "cjs", "json", "xml", "yaml",
      "yml", "csv", "tsv", "pdf", "png", "jpg", "jpeg",
      "gif", "svg", "webp", "ico", "zip", "tar", "gz",
      "tgz", "7z", "doc", "docx", "xls", "xlsx", "ppt",
      "pptx", "py", "java", "c", "h", "cpp", "hpp", "cs",
      "go", "rs", "rb", "php", "sh", "bash", "bat", "ps1",
      "sql", "log", "ini", "cfg", "conf", "toml", "lock",
      "env", "gitignore", "dockerignore"
    ].join("|");

    var filenameRegex = new RegExp(
      "(?<![\\w./-])(?:[\\w-]+\\.)+(?:" +
        extensions +
        ")(?![\\w-])",
      "gi"
    );

    addRegexRanges(ranges, text, filenameRegex);

    addRegexRanges(
      ranges,
      text,
      /(?<![\w-])(?:\.env|\.gitignore|\.dockerignore)(?![\w-])/gi
    );

    addRegexRanges(
      ranges,
      text,
      /(?<![\w./-])(?:Dockerfile|Makefile|Jenkinsfile|LICENSE|README|CHANGELOG)(?![\w-])/g
    );
  }

  function addPathRanges(text, ranges) {
    addCapturedRanges(
      ranges,
      text,
      /(?:^|[\s("'`])((?:[A-Za-z]:\\|\\\\)[^\s<>"']+)/g
    );

    addCapturedRanges(
      ranges,
      text,
      /(?<![\w:])((?:\.{1,2}|~)\/[^\s<>"']+)/g
    );

    addCapturedRanges(
      ranges,
      text,
      /(?<![\w:])(\/(?:[^/\s<>"'()]+\/)+[^/\s<>"'()]*)/g
    );

    addCapturedRanges(
      ranges,
      text,
      /(?<![\w./-])((?:[\w.-]+\/)+[\w.-]+\/?)/g
    );
  }

  function addUrlRanges(text, ranges) {
    var patterns = [
      /\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:)[^\s<>"']+/gi,
      /(?<![\w@.-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}(?::\d+)?(?:\/[^\s<>"']*)?/gi
    ];

    patterns.forEach(function (regex) {
      var match;

      while ((match = regex.exec(text))) {
        var start = match.index;
        var end = trimTokenEnd(
          text,
          start,
          start + match[0].length
        );

        addRange(ranges, start, end, text.length);
      }
    });
  }

  function addCodeRanges(text, ranges) {
    var data = getLineData(text);
    var lines = data.lines;
    var starts = data.starts;

    for (var index = 0; index < lines.length; index += 1) {
      var fence = /^ {0,3}(`{3,}|~{3,})/.exec(lines[index]);

      if (fence) {
        var fenceCharacter = fence[1].charAt(0);
        var fenceLength = fence[1].length;
        var start = starts[index];
        var end = text.length;
        var cursor = index + 1;

        for (; cursor < lines.length; cursor += 1) {
          var close = /^ {0,3}(`+|~+)[ \t]*$/.exec(
            lines[cursor]
          );

          if (
            close &&
            close[1].charAt(0) === fenceCharacter &&
            close[1].length >= fenceLength
          ) {
            end = starts[cursor] + lines[cursor].length;
            break;
          }
        }

        addRange(ranges, start, end, text.length);
        index = cursor;
        continue;
      }

      var indented = /^(?: {4}|\t)/.test(lines[index]);
      var previousBlank =
        index === 0 || !lines[index - 1].trim();

      if (indented && previousBlank) {
        var blockStart = starts[index];
        var blockEnd = starts[index] + lines[index].length;
        var next = index + 1;

        while (next < lines.length) {
          if (
            lines[next].trim() &&
            !/^(?: {4}|\t)/.test(lines[next])
          ) {
            break;
          }

          blockEnd = starts[next] + lines[next].length;
          next += 1;
        }

        addRange(ranges, blockStart, blockEnd, text.length);
        index = next - 1;
      }
    }

    addRegexRanges(
      ranges,
      text,
      /(`+)([^\n]*?)\1(?!`)/g
    );

    addRegexRanges(
      ranges,
      text,
      /<(pre|code)\b[^>]*>[\s\S]*?<\/\1\s*>/gi
    );
  }

  function addKeywordRanges(text, ranges) {
    var regex = new RegExp(
      "\\b(?:" + KEYWORDS.join("|") + ")\\b",
      "gi"
    );

    addRegexRanges(ranges, text, regex);
  }

  function addVariableRanges(text, ranges) {
    var patterns = [
      /\{\{\{[\s\S]*?\}\}\}/g,
      /\{\{[^{}\n]*\}\}/g,
      /\{%[\s\S]*?%\}/g,
      /\$\{[^}\n]*\}/g,
      /\$[A-Za-z_]\w*/g,
      /%[A-Za-z_]\w*%/g,
      /\{\$[A-Za-z_]\w*\}/g,
      /#\{[^}\n]*\}/g,
      /\[\[[^\[\]\n]*\]\]/g,
      /<<[^<>\n]+>>/g,
      /__[A-Z][A-Z0-9_]*__/g,
      /\{[A-Za-z_][\w.-]*\}/g
    ];

    patterns.forEach(function (regex) {
      addRegexRanges(ranges, text, regex);
    });
  }

  function parseRuleTerms() {
    var terms = [];

    if (!replaceRules) {
      return terms;
    }

    var lines = replaceRules.value.split(/\r?\n/);

    lines.forEach(function (line) {
      if (!line.trim() || line.trimStart().startsWith("//")) {
        return;
      }

      var arrow = line.indexOf("=>");
      var find = arrow === -1
        ? line.trim()
        : line.slice(0, arrow).trim();

      var replacement = arrow === -1
        ? ""
        : line.slice(arrow + 2).trim();

      if (!find) {
        return;
      }

      terms.push({
        find: find,
        replacement: replacement,
        index: terms.length
      });
    });

    return terms;
  }

  function getTerms(forReplace) {
    if (forReplace) {
      return parseRuleTerms();
    }

    var terms = [];

    if (findTerms && findTerms.value.length) {
      findTerms.value.split(/\r?\n/).forEach(function (line) {
        if (!line.length) {
          return;
        }

        terms.push({
          find: line,
          replacement: "",
          index: terms.length
        });
      });
    }

    if (terms.length) {
      return terms;
    }

    return parseRuleTerms();
  }

  function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function compile(source) {
    var body = regexMode && regexMode.checked
      ? source
      : escapeRegExp(source);

    if (wholeWords && wholeWords.checked) {
      body =
        "(?<![\\p{L}\\p{M}\\p{N}_])(?:" + body + ")" +
        "(?![\\p{L}\\p{N}_])";
    }

    var flags = [
      "g",
      caseSensitive && caseSensitive.checked ? "" : "i",
      "m",
      wholeWords && wholeWords.checked ? "u" : ""
    ].join("");

    return new RegExp(body, flags);
  }

  function advanceStringIndex(text, index, unicode) {
    if (!unicode) {
      return index + 1;
    }

    var codePoint = text.codePointAt(index);
    return index + (codePoint > 0xffff ? 2 : 1);
  }

  function collectMatches(terms) {
    var text = api.getText();
    var found = [];
    var errors = [];

    terms.forEach(function (term) {
      var regex;

      try {
        regex = compile(term.find);
      } catch (error) {
        errors.push(
          "T" + (term.index + 1) + ": " + error.message
        );
        return;
      }

      var count = 0;

      while (count < MAX_MATCHES_PER_TERM) {
        var match = regex.exec(text);

        if (!match) {
          break;
        }

        if (!match[0]) {
          if (regex.lastIndex >= text.length) {
            break;
          }

          regex.lastIndex = advanceStringIndex(
            text,
            regex.lastIndex,
            regex.unicode
          );
          continue;
        }

        found.push({
          start: match.index,
          end: match.index + match[0].length,
          termIndex: term.index,
          term: term,
          match: match[0],
          captures: Array.prototype.slice.call(match, 1)
        });

        count += 1;
      }
    });

    if (errors.length) {
      return {
        text: text,
        matches: [],
        errors: errors
      };
    }

    var scoped = filterMatches(found, text);

    scoped.sort(function (left, right) {
      return (
        left.start - right.start ||
        (right.end - right.start) -
          (left.end - left.start) ||
        left.termIndex - right.termIndex
      );
    });

    var resolved = [];
    var occupiedUntil = -1;

    scoped.forEach(function (match) {
      if (match.start < occupiedUntil) {
        return;
      }

      resolved.push(match);
      occupiedUntil = match.end;
    });

    return {
      text: text,
      matches: resolved,
      errors: []
    };
  }

  function applyCase(sample, replacement, preserve, find) {
    if (
      !preserve ||
      sample === find ||
      !replacement
    ) {
      return replacement;
    }

    if (sample === sample.toLowerCase()) {
      return replacement.toLowerCase();
    }

    if (sample === sample.toUpperCase()) {
      return replacement.toUpperCase();
    }

    var first = sample.charAt(0);

    if (
      first === first.toUpperCase() &&
      sample.slice(1) === sample.slice(1).toLowerCase()
    ) {
      return (
        replacement.charAt(0).toUpperCase() +
        replacement.slice(1)
      );
    }

    return replacement;
  }

  function expandRegexReplacement(template, match) {
    return template.replace(
      /\$(\$|&|\d{1,2})/g,
      function (token, code) {
        if (code === "$") {
          return "$";
        }

        if (code === "&") {
          return match.match;
        }

        var groupNumber = parseInt(code, 10);

        if (
          groupNumber >= 1 &&
          groupNumber <= match.captures.length
        ) {
          var capture = match.captures[groupNumber - 1];
          return capture === undefined ? "" : capture;
        }

        if (
          code.length === 2 &&
          code.charAt(0) !== "0"
        ) {
          var firstGroup = parseInt(code.charAt(0), 10);

          if (firstGroup <= match.captures.length) {
            var firstCapture =
              match.captures[firstGroup - 1];

            return (
              (firstCapture === undefined ? "" : firstCapture) +
              code.charAt(1)
            );
          }
        }

        return token;
      }
    );
  }

  function buildReplacement(match) {
    var term = match.term;
    var replacement = term.replacement;

    if (regexMode && regexMode.checked) {
      replacement = expandRegexReplacement(
        replacement,
        match
      );
    }

    return applyCase(
      match.match,
      replacement,
      true,
      term.find
    );
  }

  function setStatus(message, isError) {
    if (!searchStatus) {
      return;
    }

    searchStatus.textContent = message;

    if (isError) {
      searchStatus.dataset.state = "error";
    } else {
      delete searchStatus.dataset.state;
    }
  }

  function lineColumn(text, position) {
    var before = text.slice(0, position);
    var lines = before.split("\n");

    return {
      line: lines.length,
      column: lines[lines.length - 1].length + 1
    };
  }

  function snippetFor(text, match) {
    var lineStart = text.lastIndexOf(
      "\n",
      Math.max(0, match.start - 1)
    ) + 1;

    var nextNewline = text.indexOf("\n", match.end);
    var lineEnd = nextNewline === -1
      ? text.length
      : nextNewline;

    var line = text.slice(lineStart, lineEnd).trim();

    if (!line) {
      line = match.match;
    }

    if (line.length > 150) {
      line = line.slice(0, 147) + "...";
    }

    return line;
  }

  function updateActiveResult() {
    if (!searchResults) {
      return;
    }

    var buttons = searchResults.querySelectorAll(
      ".search-result"
    );

    Array.prototype.forEach.call(buttons, function (button, index) {
      var active = index === state.activeIndex;
      button.classList.toggle("is-active", active);

      if (active) {
        button.setAttribute("aria-current", "true");
      } else {
        button.removeAttribute("aria-current");
      }
    });
  }

  function renderResults() {
    if (!searchResults) {
      return;
    }

    searchResults.replaceChildren();

    if (!state.resultsVisible) {
      return;
    }

    var text = api.getText();
    var summary = document.createElement("div");
    summary.className = "search-results__summary";

    summary.textContent =
      state.matches.length +
      (state.matches.length === 1 ? " match" : " matches") +
      (state.matches.length > MAX_VISIBLE_RESULTS
        ? "; showing the first " + MAX_VISIBLE_RESULTS
        : "");

    searchResults.appendChild(summary);

    var limit = Math.min(
      state.matches.length,
      MAX_VISIBLE_RESULTS
    );

    for (var index = 0; index < limit; index += 1) {
      (function (matchIndex) {
        var match = state.matches[matchIndex];
        var position = lineColumn(text, match.start);
        var button = document.createElement("button");

        button.type = "button";
        button.className =
          "search-result term-" + (match.termIndex % 8);
        button.dataset.termLabel =
          "T" + (match.termIndex + 1);

        button.textContent =
          "T" + (match.termIndex + 1) +
          " · Line " + position.line +
          ", column " + position.column +
          ": " + snippetFor(text, match);

        button.addEventListener("click", function () {
          state.activeIndex = matchIndex;
          selectMatch(matchIndex, true);
          updateActiveResult();

          var current = lineColumn(
            api.getText(),
            match.start
          );

          setStatus(
            "T" + (match.termIndex + 1) +
              " match at line " + current.line +
              ", column " + current.column + "."
          );
        });

        searchResults.appendChild(button);
      })(index);
    }

    updateActiveResult();
  }

  function selectMatch(index, focusEditor) {
    var match = state.matches[index];

    if (!match) {
      return;
    }

    if (focusEditor) {
      try {
        editor.focus({
          preventScroll: false
        });
      } catch (ignore) {
        editor.focus();
      }
    }

    if (typeof api.select === "function") {
      api.select(match.start, match.end);
    } else {
      editor.setSelectionRange(match.start, match.end);
    }
  }

  function ensureScopeReady() {
    if (
      state.scopeMode === "selection" &&
      !state.scope
    ) {
      setStatus(
        "Select text in the editor, then click " +
          "“Use current selection.”",
        true
      );
      return false;
    }

    return true;
  }

  function reportErrors(errors) {
    setStatus(
      "Invalid regular expression — " + errors.join("; "),
      true
    );
  }

  function findStep(direction) {
    if (!ensureScopeReady()) {
      return;
    }

    var terms = getTerms(false);

    if (!terms.length) {
      setStatus("Enter at least one find term.", true);
      return;
    }

    var result = collectMatches(terms);

    if (result.errors.length) {
      reportErrors(result.errors);
      return;
    }

    state.matches = result.matches;

    if (!state.matches.length) {
      state.activeIndex = -1;

      if (state.resultsVisible) {
        renderResults();
      }

      setStatus("No matches in the current search scope.");
      return;
    }

    if (state.activeIndex < 0) {
      state.activeIndex = direction > 0
        ? 0
        : state.matches.length - 1;
    } else {
      state.activeIndex =
        (
          state.activeIndex +
          direction +
          state.matches.length
        ) % state.matches.length;
    }

    selectMatch(state.activeIndex, true);

    if (state.resultsVisible) {
      renderResults();
    }

    var match = state.matches[state.activeIndex];
    var position = lineColumn(result.text, match.start);

    setStatus(
      "Match " + (state.activeIndex + 1) +
        " of " + state.matches.length +
        " — T" + (match.termIndex + 1) +
        ", line " + position.line +
        ", column " + position.column + "."
    );
  }

  function findAll() {
    if (!ensureScopeReady()) {
      return;
    }

    var terms = getTerms(false);

    if (!terms.length) {
      setStatus("Enter at least one find term.", true);
      return;
    }

    var result = collectMatches(terms);

    if (result.errors.length) {
      reportErrors(result.errors);
      return;
    }

    state.matches = result.matches;
    state.activeIndex = -1;
    state.resultsVisible = true;

    renderResults();

    if (!state.matches.length) {
      setStatus("No matches in the current search scope.");
      return;
    }

    setStatus(
      state.matches.length +
        (state.matches.length === 1
          ? " match found."
          : " matches found.") +
        (state.matches.length > MAX_VISIBLE_RESULTS
          ? " Showing the first " +
            MAX_VISIBLE_RESULTS + " results."
          : "")
    );
  }

  function internalSetText(text, caret) {
    state.internalEdit = true;
    state.ignoreInputUntil = Date.now() + 300;

    try {
      if (typeof api.setText === "function") {
        api.setText(text, caret);
      } else {
        editor.value = text;
        editor.setSelectionRange(caret, caret);
        editor.dispatchEvent(
          new Event("input", {
            bubbles: true
          })
        );
      }
    } finally {
      state.internalEdit = false;
    }
  }

  function updateSelectionScopeAfterDelta(delta) {
    if (
      state.scopeMode === "selection" &&
      state.scope
    ) {
      state.scope.end = Math.max(
        state.scope.start,
        state.scope.end + delta
      );

      updateScopeLabel();
    }
  }

  function replaceOne() {
    if (!ensureScopeReady()) {
      return;
    }

    var terms = getTerms(true);

    if (!terms.length) {
      setStatus(
        "Add at least one Find and replace rule, " +
          "for example: old text => new text.",
        true
      );
      return;
    }

    var result = collectMatches(terms);

    if (result.errors.length) {
      reportErrors(result.errors);
      return;
    }

    state.matches = result.matches;

    if (!state.matches.length) {
      state.activeIndex = -1;
      setStatus("No replaceable matches in the current scope.");
      return;
    }

    var selectionStart = editor.selectionStart;
    var selectionEnd = editor.selectionEnd;
    var index = state.matches.findIndex(function (match) {
      return (
        match.start === selectionStart &&
        match.end === selectionEnd
      );
    });

    if (index === -1) {
      index = state.matches.findIndex(function (match) {
        return match.start >= selectionStart;
      });
    }

    if (index === -1) {
      index = 0;
    }

    var match = state.matches[index];
    var replacement = buildReplacement(match);

    if (replacement === match.match) {
      setStatus(
        "The replacement is identical to the matched text; " +
          "no change made."
      );
      return;
    }

    var newText =
      result.text.slice(0, match.start) +
      replacement +
      result.text.slice(match.end);

    var caret = match.start + replacement.length;
    var delta =
      replacement.length - (match.end - match.start);

    internalSetText(newText, caret);
    updateSelectionScopeAfterDelta(delta);

    state.activeIndex = -1;

    notifyScopeChange();

    var after = collectMatches(terms);
    state.matches = after.matches;

    if (state.resultsVisible) {
      renderResults();
    }

    var nextIndex = state.matches.findIndex(function (candidate) {
      return candidate.start >= caret;
    });

    if (nextIndex !== -1) {
      state.activeIndex = nextIndex;
      selectMatch(nextIndex, true);

      if (state.resultsVisible) {
        updateActiveResult();
      }
    }

    setStatus(
      "Replaced 1 match. " +
        state.matches.length +
        (state.matches.length === 1
          ? " match remains."
          : " matches remain.")
    );
  }

  function mapCaretAfterReplacements(position, replacements) {
    var delta = 0;

    for (var index = 0; index < replacements.length; index += 1) {
      var replacement = replacements[index];
      var change =
        replacement.text.length -
        (replacement.end - replacement.start);

      if (replacement.end <= position) {
        delta += change;
        continue;
      }

      if (replacement.start < position) {
        return (
          replacement.start +
          replacement.text.length +
          delta
        );
      }

      break;
    }

    return position + delta;
  }

  function replaceAll() {
    if (!ensureScopeReady()) {
      return;
    }

    var terms = getTerms(true);

    if (!terms.length) {
      setStatus(
        "Add at least one Find and replace rule, " +
          "for example: old text => new text.",
        true
      );
      return;
    }

    var result = collectMatches(terms);

    if (result.errors.length) {
      reportErrors(result.errors);
      return;
    }

    if (!result.matches.length) {
      setStatus("No replaceable matches in the current scope.");
      return;
    }

    var replacements = result.matches.map(function (match) {
      return {
        start: match.start,
        end: match.end,
        text: buildReplacement(match)
      };
    });

    var newText = result.text;
    var totalDelta = 0;

    for (
      var index = replacements.length - 1;
      index >= 0;
      index -= 1
    ) {
      var replacement = replacements[index];

      newText =
        newText.slice(0, replacement.start) +
        replacement.text +
        newText.slice(replacement.end);

      totalDelta +=
        replacement.text.length -
        (replacement.end - replacement.start);
    }

    var originalCaret = editor.selectionStart;
    var caret = mapCaretAfterReplacements(
      originalCaret,
      replacements
    );

    if (
      state.scopeMode === "selection" &&
      state.scope
    ) {
      caret = state.scope.start;
    }

    caret = Math.max(0, Math.min(caret, newText.length));

    internalSetText(newText, caret);
    updateSelectionScopeAfterDelta(totalDelta);

    state.matches = [];
    state.activeIndex = -1;
    state.resultsVisible = false;

    if (searchResults) {
      searchResults.replaceChildren();
    }

    notifyScopeChange();

    setStatus(
      "Replaced " + replacements.length +
        (replacements.length === 1
          ? " match."
          : " matches.")
    );
  }

  function swapRules() {
    if (!replaceRules) {
      return;
    }

    var count = 0;

    var lines = replaceRules.value
      .split(/\r?\n/)
      .map(function (line) {
        if (
          !line.trim() ||
          line.trimStart().startsWith("//")
        ) {
          return line;
        }

        var arrow = line.indexOf("=>");

        if (arrow === -1) {
          return line;
        }

        var leading = (line.match(/^\s*/) || [""])[0];
        var left = line.slice(0, arrow).trim();
        var right = line.slice(arrow + 2).trim();

        count += 1;

        return leading + right + " => " + left;
      });

    if (!count) {
      setStatus(
        "No rules with => were found to swap.",
        true
      );
      return;
    }

    replaceRules.value = lines.join("\n");

    replaceRules.dispatchEvent(
      new Event("input", {
        bubbles: true
      })
    );

    state.matches = [];
    state.activeIndex = -1;

    if (state.resultsVisible) {
      state.resultsVisible = false;

      if (searchResults) {
        searchResults.replaceChildren();
      }
    }

    notifyScopeChange();

    setStatus(
      "Swapped " + count +
        (count === 1 ? " rule." : " rules.")
    );
  }

  function resetResults() {
    state.matches = [];
    state.activeIndex = -1;
    state.resultsVisible = false;

    if (searchResults) {
      searchResults.replaceChildren();
    }
  }

  function updateScopeLabel() {
    if (!scopeStatus) {
      return;
    }

    if (state.scopeMode !== "selection") {
      scopeStatus.textContent = "Entire document.";
      return;
    }

    if (!state.scope) {
      scopeStatus.textContent = "No selection captured.";
      return;
    }

    scopeStatus.textContent =
      "Selection locked: offsets " +
      state.scope.start + "–" + state.scope.end +
      " (" + (state.scope.end - state.scope.start) +
      " characters).";
  }

  function captureSelection(showStatus) {
    var start = editor.selectionStart;
    var end = editor.selectionEnd;

    if (start === end) {
      state.scope = null;
      updateScopeLabel();

      if (showStatus) {
        setStatus(
          "Select text in the editor first, then click " +
            "“Use current selection.”",
          true
        );
      }

      return false;
    }

    state.scope = {
      start: start,
      end: end
    };

    updateScopeLabel();

    if (showStatus) {
      setStatus(
        "Search scope locked to " +
          (end - start) + " selected characters."
      );
    }

    return true;
  }

  function notifyScopeChange() {
    try {
      window.dispatchEvent(
        new CustomEvent("editor:search-scope-change")
      );
    } catch (ignore) {
      /* Older browsers may not support this constructor. */
    }
  }

  function refreshAfterSettingsChange(wasActive) {
    resetResults();
    updateScopeLabel();
    notifyScopeChange();

    if (wasActive && !isActive()) {
      if (findTerms) {
        findTerms.dispatchEvent(
          new Event("input", {
            bubbles: true
          })
        );
      }
    } else if (isActive()) {
      setStatus(
        "Search scope updated. Run Find again."
      );
    }
  }

  function onEditorInput() {
    if (
      state.internalEdit ||
      Date.now() < state.ignoreInputUntil
    ) {
      return;
    }

    if (!isActive()) {
      return;
    }

    resetResults();

    if (
      state.scopeMode === "selection" &&
      state.scope
    ) {
      state.scope = null;
      updateScopeLabel();

      setStatus(
        "Selection scope cleared because the document changed. " +
          "Capture a new selection.",
        true
      );
    }

    notifyScopeChange();
  }

  function setupUi() {
    var panel = document.querySelector(".search-panel");

    if (!panel || byId("searchScopeControls")) {
      return;
    }

    var options = panel.querySelector(".search-options");
    var actions = panel.querySelector(".search-actions");

    var controls = document.createElement("div");
    controls.id = "searchScopeControls";
    controls.className = "search-scope-controls";

    controls.innerHTML =
      '<div class="search-options search-scope-row">' +
        '<label for="searchScopeMode">' +
          'Search in ' +
          '<select id="searchScopeMode">' +
            '<option value="document">Entire document</option>' +
            '<option value="selection">Selected text</option>' +
          '</select>' +
        '</label>' +
        '<button type="button" id="captureSearchSelection">' +
          'Use current selection' +
        '</button>' +
        '<span id="searchScopeStatus" ' +
          'class="search-scope-status"></span>' +
      '</div>' +
      '<div class="search-region-filter">' +
        '<label for="searchRegionMode">' +
          'Regions ' +
          '<select id="searchRegionMode">' +
            '<option value="ignore">' +
              'Ignore checked regions' +
            '</option>' +
            '<option value="only">' +
              'Only search checked regions' +
            '</option>' +
          '</select>' +
        '</label>' +
        '<div class="search-region-list">' +
          '<label title="Markdown and HTML headings">' +
            '<input type="checkbox" data-region="headers">' +
            ' Headers' +
          '</label>' +
          '<label title="HTML, JavaScript/CSS, and template comments">' +
            '<input type="checkbox" data-region="comments">' +
            ' Comments' +
          '</label>' +
          '<label title="Common file names and extensions">' +
            '<input type="checkbox" data-region="filenames">' +
            ' File names' +
          '</label>' +
          '<label title="Windows, Unix, relative, and file paths">' +
            '<input type="checkbox" data-region="paths">' +
            ' Paths' +
          '</label>' +
          '<label title="URLs, www links, and bare domains">' +
            '<input type="checkbox" data-region="urls">' +
            ' URLs' +
          '</label>' +
          '<label title="Fenced, indented, inline, and HTML code">' +
            '<input type="checkbox" data-region="code">' +
            ' Code' +
          '</label>' +
          '<label title="Common programming and template keywords">' +
            '<input type="checkbox" data-region="keywords">' +
            ' Keywords' +
          '</label>' +
          '<label title="Mustache, Jinja, shell, and other placeholders">' +
            '<input type="checkbox" data-region="variables">' +
            ' Variables/placeholders' +
          '</label>' +
        '</div>' +
      '</div>';

    if (options) {
      options.insertAdjacentElement("afterend", controls);
    } else {
      panel.insertBefore(controls, panel.firstChild);
    }

    scopeModeSelect = byId("searchScopeMode");
    regionModeSelect = byId("searchRegionMode");
    scopeStatus = byId("searchScopeStatus");

    scopeModeSelect.addEventListener(
      "change",
      function () {
        var wasActive = isActive();

        state.scopeMode = scopeModeSelect.value;
        state.scope = null;

        if (state.scopeMode === "selection") {
          captureSelection(false);
        }

        refreshAfterSettingsChange(wasActive);

        if (
          state.scopeMode === "selection" &&
          !state.scope
        ) {
          setStatus(
            "Select text in the editor, then click " +
              "“Use current selection.”",
            true
          );
        }
      }
    );

    regionModeSelect.addEventListener(
      "change",
      function () {
        var wasActive = isActive();

        state.regionMode = regionModeSelect.value;

        refreshAfterSettingsChange(wasActive);
      }
    );

    controls.querySelectorAll(
      "[data-region]"
    ).forEach(function (checkbox) {
      checkbox.addEventListener(
        "change",
        function () {
          var wasActive = isActive();
          var name = checkbox.dataset.region;

          state.regions[name] = checkbox.checked;

          refreshAfterSettingsChange(wasActive);
        }
      );
    });

    byId("captureSearchSelection").addEventListener(
      "click",
      function () {
        var wasActive = isActive();

        state.scopeMode = "selection";
        scopeModeSelect.value = "selection";

        captureSelection(true);
        refreshAfterSettingsChange(wasActive);

        if (!state.scope) {
          setStatus(
            "Select text in the editor first, then click " +
              "“Use current selection.”",
            true
          );
        }
      }
    );

    if (actions && !byId("swapReplaceRulesBtn")) {
      var swapButton = document.createElement("button");

      swapButton.type = "button";
      swapButton.id = "swapReplaceRulesBtn";
      swapButton.textContent = "Swap rules";
      swapButton.title =
        "Swap each find => replacement rule to " +
        "replacement => find";

      swapButton.addEventListener("click", swapRules);
      actions.appendChild(swapButton);
    }

    updateScopeLabel();
  }

  function setupInterception() {
    var handlers = {
      findNextBtn: function () {
        findStep(1);
      },
      findPrevBtn: function () {
        findStep(-1);
      },
      findAllBtn: findAll,
      replaceOneBtn: replaceOne,
      replaceAllBtn: replaceAll
    };

    Object.keys(handlers).forEach(function (id) {
      var button = byId(id);

      if (!button) {
        return;
      }

      button.addEventListener(
        "click",
        function (event) {
          if (!isActive()) {
            return;
          }

          event.preventDefault();
          event.stopImmediatePropagation();
          handlers[id]();
        },
        true
      );
    });

    document.addEventListener(
      "keydown",
      function (event) {
        if (!isActive() || event.key !== "F3") {
          return;
        }

        event.preventDefault();
        event.stopImmediatePropagation();

        findStep(event.shiftKey ? -1 : 1);
      },
      true
    );
  }
})();