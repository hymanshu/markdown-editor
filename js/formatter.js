(function () {
  "use strict";

  if (window.MarkdownFormatterLoader) {
    return;
  }

  var VERSION = 5;
  var INDENT_KEY = "offline-markdown-format-indent-v1";

  var currentScript = document.currentScript;
  var base = currentScript && currentScript.src
    ? new URL(".", currentScript.src).href
    : new URL("js/", window.location.href).href;

  var modules = [
    "formatter-core.js",
    "formatter-fixes.js",
    "formatter-punctuation.js",
    "formatter-list-paragraphs.js",
    "preview-list-continuity.js",
    "preview-layout.js",
    "selection-sync.js",
    "editor-experience.js",
    "editor-selection-fix.js"
  ];

  var styles = [
    {
      id: "editorCaretStyles",
      file: "caret.css"
    },
    {
      id: "editorPreviewLayoutStyles",
      file: "preview-layout.css"
    },
    {
      id: "editorSelectionSyncStyles",
      file: "selection-sync.css"
    },
    {
      id: "editorExperienceStyles",
      file: "editor-experience.css"
    }
  ];

  var errors = [];
  var resolveReady;

  var ready = new Promise(function (resolve) {
    resolveReady = resolve;
  });

  function byId(id) {
    return document.getElementById(id);
  }

  function setStatus(message) {
    var status = byId("status");

    if (status) {
      status.textContent = message;
    }
  }

  function loadStyle(item) {
    if (document.getElementById(item.id)) {
      return;
    }

    var link = document.createElement("link");
    link.id = item.id;
    link.rel = "stylesheet";
    link.href = new URL("../css/" + item.file, base).href;

    (document.head || document.documentElement).appendChild(link);
  }

  function loadScript(file) {
    return new Promise(function (resolve, reject) {
      var script = document.createElement("script");

      script.src = new URL(file, base).href;
      script.async = false;
      script.dataset.mreModule = file;

      script.onload = function () {
        resolve(file);
      };

      script.onerror = function () {
        reject(new Error("Could not load " + script.src));
      };

      (document.head || document.documentElement).appendChild(script);
    });
  }

  function findFormatButton() {
    var button = byId("formatDocument");

    if (button) {
      return button;
    }

    var buttons = document.querySelectorAll("button");

    for (var index = 0; index < buttons.length; index += 1) {
      if (
        buttons[index].textContent.trim().toLowerCase() === "format"
      ) {
        return buttons[index];
      }
    }

    return null;
  }

  function findIndentSelect() {
    var select = byId("formatIndent");

    if (select) {
      return select;
    }

    var selects = document.querySelectorAll("select");

    for (var index = 0; index < selects.length; index += 1) {
      var hasTwo = false;
      var hasFour = false;

      for (
        var optionIndex = 0;
        optionIndex < selects[index].options.length;
        optionIndex += 1
      ) {
        var value = selects[index].options[optionIndex].value;

        if (value === "2") {
          hasTwo = true;
        }

        if (value === "4") {
          hasFour = true;
        }
      }

      if (hasTwo && hasFour) {
        return selects[index];
      }
    }

    return null;
  }

  function getIndentSize() {
    var value = "4";

    try {
      var select = findIndentSelect();

      value = select
        ? select.value
        : window.localStorage.getItem(INDENT_KEY) || "4";
    } catch (ignore) {
      value = "4";
    }

    return value === "2" ? 2 : 4;
  }

  function formatNow() {
    if (
      window.MarkdownFormatter &&
      typeof window.MarkdownFormatter.formatEditor === "function"
    ) {
      window.MarkdownFormatter.formatEditor();
      return;
    }

    if (
      window.MarkdownFormatter &&
      typeof window.MarkdownFormatter.format === "function" &&
      window.MarkdownEditor &&
      typeof window.MarkdownEditor.getText === "function" &&
      typeof window.MarkdownEditor.setText === "function"
    ) {
      var source = window.MarkdownEditor.getText();
      var formatted = window.MarkdownFormatter.format(
        source,
        getIndentSize()
      );

      if (typeof formatted === "string") {
        window.MarkdownEditor.setText(formatted);
      }

      return;
    }

    setStatus(
      "The formatter is still loading or could not be loaded."
    );
  }

  function onFormatShortcut(event) {
    var isFormatKey =
      event.code === "KeyF" ||
      event.key === "F" ||
      event.key === "f";

    if (
      !isFormatKey ||
      !event.altKey ||
      !event.shiftKey ||
      event.ctrlKey ||
      event.metaKey
    ) {
      return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();
    formatNow();
  }

  function installControls() {
    var toolbar = document.querySelector(".toolbar");
    var button = findFormatButton();
    var select = findIndentSelect();

    if (!button && toolbar) {
      button = document.createElement("button");
      button.type = "button";
      button.id = "formatDocument";
      button.className = "button";
      button.textContent = "Format";
      button.title = "Format document (Alt+Shift+F)";
      toolbar.appendChild(button);
    }

    if (!select && toolbar) {
      select = document.createElement("select");
      select.id = "formatIndent";
      select.title = "Formatter indentation";

      var optionTwo = document.createElement("option");
      optionTwo.value = "2";
      optionTwo.textContent = "2 spaces";

      var optionFour = document.createElement("option");
      optionFour.value = "4";
      optionFour.textContent = "4 spaces";

      select.appendChild(optionTwo);
      select.appendChild(optionFour);

      var label = document.createElement("label");
      label.className = "format-indent-label";
      label.appendChild(document.createTextNode("Indent "));
      label.appendChild(select);

      toolbar.appendChild(label);
    }

    if (select) {
      var saved = "4";

      try {
        saved =
          window.localStorage.getItem(INDENT_KEY) || "4";
      } catch (ignore) {
        saved = "4";
      }

      select.value = saved === "2" ? "2" : "4";

      select.addEventListener("change", function () {
        try {
          window.localStorage.setItem(
            INDENT_KEY,
            select.value === "2" ? "2" : "4"
          );
        } catch (ignore) {
          /* Formatting still uses the selected value. */
        }
      });
    }

    if (button) {
      button.addEventListener("click", function (event) {
        if (event.defaultPrevented) {
          return;
        }

        event.preventDefault();
        event.stopImmediatePropagation();
        formatNow();
      });
    }
  }

  function loadModules() {
    var chain = Promise.resolve();

    modules.forEach(function (file) {
      chain = chain.then(function () {
        return loadScript(file).catch(function (error) {
          errors.push({
            file: file,
            message: error.message
          });

          if (window.console && window.console.error) {
            window.console.error(error);
          }
        });
      });
    });

    chain.then(function () {
      if (errors.length) {
        setStatus(
          "Some editor modules could not be loaded. See the console."
        );
      }

      resolveReady();
    });
  }

  function boot() {
    styles.forEach(loadStyle);

    document.addEventListener(
      "keydown",
      onFormatShortcut,
      true
    );

    if (document.readyState === "loading") {
      document.addEventListener(
        "DOMContentLoaded",
        installControls
      );
    } else {
      installControls();
    }

    loadModules();
  }

  window.MarkdownFormatterLoader = {
    version: VERSION,
    ready: ready,
    errors: errors
  };

  boot();
})();