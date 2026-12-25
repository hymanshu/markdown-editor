(function () {
  "use strict";

  var $ = function (id) {
    return document.getElementById(id);
  };

  var api = window.MarkdownEditor;
  var statusElement = $("searchStatus");
  var resultsElement = $("searchResults");
  var findField = $("findTerms");
  var replaceField = $("replaceRules");
  var regexMode = $("regexMode");
  var caseSensitive = $("caseSensitive");
  var wholeWords = $("wholeWords");
  var dialog = $("regexDialog");

  if (!api) {
    if (statusElement) {
      statusElement.textContent =
        "Search is unavailable because the editor did not initialize.";
      statusElement.className = "error";
    }
    return;
  }

  function setStatus(message, isError) {
    statusElement.textContent = message;
    statusElement.className = isError ? "error" : "";
  }

  function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function readOptions() {
    return {
      regex: regexMode.checked,
      caseSensitive: caseSensitive.checked,
      wholeWords: wholeWords.checked
    };
  }

  function readFindEntries() {
    var entries = [];
    var lines = findField.value.split(/\r\n|[\r\n]/);

    for (var i = 0; i < lines.length; i++) {
      var value = lines[i].trim();

      if (value) {
        entries.push({
          source: value,
          line: i + 1
        });
      }
    }

    return entries;
  }

  function readReplaceEntries() {
    var entries = [];
    var lines = replaceField.value.split(/\r\n|[\r\n]/);

    for (var i = 0; i < lines.length; i++) {
      var text = lines[i].trim();

      if (!text || text.indexOf("//") === 0) {
        continue;
      }

      var separator = text.indexOf("=>");

      if (separator < 0) {
        throw new Error(
          "Replacement line " + (i + 1) +
          ": use find => replacement."
        );
      }

      var source = text.slice(0, separator).trim();
      var replacement = text.slice(separator + 2).trim();

      if (!source) {
        throw new Error(
          "Replacement line " + (i + 1) +
          ": the find text is empty."
        );
      }

      entries.push({
        source: source,
        replacement: replacement,
        line: i + 1
      });
    }

    return entries;
  }

  function compile(entry, options) {
    var body = options.regex
      ? entry.source
      : escapeRegExp(entry.source);

    if (options.wholeWords) {
      body =
        "(?<![\\p{L}\\p{M}\\p{N}_])(?:" +
        body +
        ")(?![\\p{L}\\p{M}\\p{N}_])";
    }

    var flags =
      "g" +
      (options.caseSensitive ? "" : "i") +
      "m" +
      (options.wholeWords ? "u" : "");

    try {
      return new RegExp(body, flags);
    } catch (error) {
      throw new Error(
        "Search line " + entry.line +
        ": invalid regular expression. " + error.message
      );
    }
  }

  function advanceEmptyMatch(regex, text) {
    var position = regex.lastIndex;

    if (position >= text.length) {
      regex.lastIndex = position + 1;
      return;
    }

    if (
      regex.unicode &&
      /[\uD800-\uDBFF]/.test(text.charAt(position)) &&
      /[\uDC00-\uDFFF]/.test(text.charAt(position + 1))
    ) {
      regex.lastIndex = position + 2;
    } else {
      regex.lastIndex = position + 1;
    }
  }

  function collect(entries) {
    var options = readOptions();
    var text = api.getText();
    var all = [];

    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i];
      var regex = compile(entry, options);
      var match;
      var count = 0;

      while ((match = regex.exec(text)) !== null) {
        /* Empty matches are skipped to avoid replacement ambiguity. */
        if (!match[0]) {
          advanceEmptyMatch(regex, text);
          continue;
        }

        all.push({
          start: match.index,
          end: match.index + match[0].length,
          match: Array.prototype.slice.call(match),
          entry: entry
        });

        count++;

        if (count > 20000) {
          throw new Error(
            "Search line " + entry.line +
            " produced more than 20,000 matches."
          );
        }
      }
    }

    /* Longer match first when matches start at the same position. */
    all.sort(function (a, b) {
      return a.start - b.start ||
        b.end - a.end ||
        a.entry.line - b.entry.line;
    });

    /* Remove overlapping matches. */
    var selected = [];
    var lastEnd = -1;

    for (var j = 0; j < all.length; j++) {
      if (all[j].start < lastEnd) continue;

      selected.push(all[j]);
      lastEnd = all[j].end;
    }

    return {
      matches: selected,
      text: text,
      options: options
    };
  }

  function lineNumberAt(text, position) {
    return text.slice(0, position).split("\n").length;
  }

  function contextSnippet(text, start, end) {
    var lineStart = text.lastIndexOf("\n", start - 1) + 1;
    var lineEnd = text.indexOf("\n", end);

    if (lineEnd < 0) lineEnd = text.length;

    var line = text.slice(lineStart, lineEnd).trim();

    if (line.length > 180) {
      line = line.slice(0, 177) + "…";
    }

    return line || text.slice(start, end);
  }

  function expandReplacement(match, template, regexEnabled) {
    if (!regexEnabled) return template;

    return template.replace(
      /\$(\$|&|\d{1,2})/g,
      function (token, code) {
        if (code === "$") return "$";
        if (code === "&") return match[0];

        var group = parseInt(code, 10);

        if (group === 0) return token;

        if (group < match.length) {
          return match[group] == null ? "" : match[group];
        }

        /*
         * Match JavaScript's fallback for $10 when only one
         * capture group exists: group 1 followed by "0".
         */
        if (code.length === 2) {
          var firstGroup = parseInt(code.charAt(0), 10);

          if (firstGroup < match.length) {
            return (match[firstGroup] || "") + code.charAt(1);
          }
        }

        return token;
      }
    );
  }

  function requireFindEntries() {
    var entries = readFindEntries();

    if (!entries.length) {
      throw new Error("Enter at least one find term.");
    }

    return entries;
  }

  function requireReplaceEntries() {
    var entries = readReplaceEntries();

    if (!entries.length) {
      throw new Error(
        "Enter at least one replacement rule, such as VM => virtual machine."
      );
    }

    return entries;
  }

  function navigate(direction) {
    var data = collect(requireFindEntries());
    var matches = data.matches;

    resultsElement.replaceChildren();

    if (!matches.length) {
      setStatus("No matches found.");
      return;
    }

    var selection = api.getSelection();
    var index = -1;
    var i;

    if (direction > 0) {
      for (i = 0; i < matches.length; i++) {
        if (matches[i].start >= selection.end) {
          index = i;
          break;
        }
      }

      if (index < 0) index = 0;
    } else {
      for (i = 0; i < matches.length; i++) {
        if (matches[i].end <= selection.start) {
          index = i;
        } else {
          break;
        }
      }

      if (index < 0) index = matches.length - 1;
    }

    var match = matches[index];

    api.select(match.start, match.end);

    setStatus(
      "Match " + (index + 1) + " of " + matches.length +
      " on line " + lineNumberAt(data.text, match.start) + "."
    );
  }

  function findAll() {
    var data = collect(requireFindEntries());
    var matches = data.matches;

    resultsElement.replaceChildren();

    if (!matches.length) {
      setStatus("No matches found.");
      return;
    }

    var fragment = document.createDocumentFragment();
    var limit = Math.min(matches.length, 200);

    for (var i = 0; i < limit; i++) {
      (function (match) {
        var button = document.createElement("button");

        button.type = "button";
        button.className = "search-result";
        button.textContent =
          "Line " + lineNumberAt(data.text, match.start) +
          ": " + contextSnippet(
            data.text,
            match.start,
            match.end
          );

        button.addEventListener("click", function () {
          api.select(match.start, match.end);
        });

        fragment.appendChild(button);
      })(matches[i]);
    }

    resultsElement.appendChild(fragment);

    setStatus(
      matches.length + " match(es) found." +
      (matches.length > 200
        ? " Showing the first 200 results."
        : "")
    );
  }

  function replaceOne() {
    var data = collect(requireReplaceEntries());
    var matches = data.matches;

    if (!matches.length) {
      setStatus("No replacement matches found.");
      return;
    }

    var selection = api.getSelection();
    var index = -1;

    for (var i = 0; i < matches.length; i++) {
      if (matches[i].start >= selection.end) {
        index = i;
        break;
      }
    }

    if (index < 0) index = 0;

    var match = matches[index];
    var replacement = expandReplacement(
      match.match,
      match.entry.replacement,
      data.options.regex
    );

    api.replaceRange(
      match.start,
      match.end,
      replacement,
      match.start + replacement.length
    );

    resultsElement.replaceChildren();

    setStatus(
      "Replaced the match on line " +
      lineNumberAt(data.text, match.start) + "."
    );
  }

  function replaceAll() {
    var data = collect(requireReplaceEntries());
    var matches = data.matches;

    if (!matches.length) {
      setStatus("No replacement matches found.");
      return;
    }

    var parts = [];
    var cursor = 0;

    for (var i = 0; i < matches.length; i++) {
      var match = matches[i];
      var replacement = expandReplacement(
        match.match,
        match.entry.replacement,
        data.options.regex
      );

      parts.push(
        data.text.slice(cursor, match.start),
        replacement
      );

      cursor = match.end;
    }

    parts.push(data.text.slice(cursor));

    api.setText(parts.join(""), 0);
    resultsElement.replaceChildren();

    setStatus(
      "Applied " + matches.length + " replacement(s)."
    );
  }

  function useSelection() {
    var selection = api.getSelection();

    if (selection.start === selection.end) {
      setStatus("Select text in the editor first.", true);
      return;
    }

    findField.value = api.getText().slice(
      selection.start,
      selection.end
    );

    setStatus("Copied the editor selection to Find terms.");
    findField.focus();
  }

  function safely(handler) {
    return function (event) {
      try {
        handler(event);
      } catch (error) {
        setStatus(error.message || String(error), true);

        if (window.console && console.error) {
          console.error(error);
        }
      }
    };
  }

  function bind(id, eventName, handler) {
    var element = $(id);

    if (element) {
      element.addEventListener(eventName, safely(handler));
    }
  }

  bind("findNextBtn", "click", function () {
    navigate(1);
  });

  bind("findPrevBtn", "click", function () {
    navigate(-1);
  });

  bind("findAllBtn", "click", findAll);
  bind("replaceOneBtn", "click", replaceOne);
  bind("replaceAllBtn", "click", replaceAll);
  bind("useSelectionBtn", "click", useSelection);

  bind("regexHelpBtn", "click", function () {
    if (typeof dialog.showModal === "function") {
      dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
  });

  findField.addEventListener("input", function () {
    resultsElement.replaceChildren();
    setStatus("Find terms changed.");
  });

  replaceField.addEventListener("input", function () {
    resultsElement.replaceChildren();
    setStatus("Replacement rules changed.");
  });

  document.addEventListener("keydown", function (event) {
    var modifier = event.ctrlKey || event.metaKey;
    var key = (event.key || "").toLowerCase();

    if (modifier && key === "f") {
      event.preventDefault();
      findField.focus();
      findField.select();
    } else if (modifier && key === "h") {
      event.preventDefault();
      replaceField.focus();
    } else if (event.key === "F3") {
      event.preventDefault();
      safely(function () {
        navigate(event.shiftKey ? -1 : 1);
      })();
    }
  });
})();