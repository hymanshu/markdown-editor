(function () {
  "use strict";

  var VERSION = 3;
  var TAB_WIDTH = 4;
  var MARKER_RE = /\uE000MRE([PC])(\d+)\uE001/g;

  var originalRender = null;
  var installed = false;

  function advanceColumns(text, startColumn) {
    var column = startColumn || 0;

    for (var index = 0; index < text.length; index += 1) {
      if (text.charAt(index) === "\t") {
        column += TAB_WIDTH - (column % TAB_WIDTH);
      } else {
        column += 1;
      }
    }

    return column;
  }

  function leadingWhitespace(line) {
    var match = /^[ \t]*/.exec(line);
    return match ? match[0] : "";
  }

  function makeMarker(kind, id) {
    return "\uE000MRE" + kind + id + "\uE001";
  }

  function isThematicBreak(line) {
    return /^[ \t]*(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(
      line
    );
  }

  function parseListLine(line) {
    if (isThematicBreak(line)) {
      return null;
    }

    var match = /^([ \t]*)([-+*]|\d{1,9}[.)])(?:([ \t]+)(.*))?$/.exec(line);

    if (!match) {
      return null;
    }

    var indentText = match[1] || "";
    var marker = match[2];
    var spacing = match[3] || "";
    var content = match[4] || "";
    var indent = advanceColumns(indentText, 0);
    var markerEnd = indent + marker.length;
    var ordered = /^\d/.test(marker);
    var contentColumn;

    if (content) {
      contentColumn = advanceColumns(spacing, markerEnd);
    } else {
      contentColumn = markerEnd + 1;
    }

    return {
      indent: indent,
      contentColumn: contentColumn,
      markerType: ordered ? "ol" : "ul",
      markerKey: ordered
        ? marker.charAt(marker.length - 1)
        : marker,
      number: ordered ? parseInt(marker, 10) : null
    };
  }

  function isParagraphStart(text) {
    if (!text) {
      return false;
    }

    if (/^#{1,6}(?:[ \t]|$)/.test(text)) {
      return false;
    }

    if (/^>/.test(text)) {
      return false;
    }

    if (/^(?:`{3,}|~{3,})/.test(text)) {
      return false;
    }

    if (
      /^(?:\*[ \t]*){3,}$/.test(text) ||
      /^(?:-[ \t]*){3,}$/.test(text) ||
      /^(?:_[ \t]*){3,}$/.test(text)
    ) {
      return false;
    }

    if (/^<\/?[A-Za-z][^>]*>/.test(text)) {
      return false;
    }

    if (/^\[[^\]]+\]:[ \t]*\S+/.test(text)) {
      return false;
    }

    return true;
  }

  function contextKey(parent, parsed) {
    return (
      (parent ? "item-" + parent.id : "root") +
      "|" +
      parsed.indent +
      "|" +
      parsed.markerType +
      "|" +
      parsed.markerKey
    );
  }

  function analyze(source) {
    var lines = String(source == null ? "" : source)
      .replace(/\r\n?/g, "\n")
      .split("\n");

    var items = [];
    var lists = [];
    var children = [];
    var stack = [];
    var listContexts = Object.create(null);
    var blockStart = true;
    var lastWasBlank = true;
    var fence = null;

    function resetListContext() {
      stack = [];
      listContexts = Object.create(null);
    }

    for (var lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      var line = lines[lineIndex];
      var fenceMatch = /^([ \t]*)(`{3,}|~{3,})/.exec(line);

      if (fence) {
        if (
          fenceMatch &&
          fenceMatch[2].charAt(0) === fence.character &&
          fenceMatch[2].length >= fence.length
        ) {
          fence = null;
        }

        blockStart = false;
        lastWasBlank = false;
        continue;
      }

      if (fenceMatch) {
        var fenceIndent = advanceColumns(fenceMatch[1], 0);

        fence = {
          character: fenceMatch[2].charAt(0),
          length: fenceMatch[2].length
        };

        while (
          stack.length &&
          fenceIndent < stack[stack.length - 1].contentColumn
        ) {
          stack.pop();
        }

        if (!stack.length) {
          listContexts = Object.create(null);
        }

        blockStart = false;
        lastWasBlank = false;
        continue;
      }

      if (!line.trim()) {
        blockStart = true;
        lastWasBlank = true;
        continue;
      }

      var parsed = parseListLine(line);

      if (parsed) {
        while (
          stack.length &&
          parsed.indent < stack[stack.length - 1].contentColumn
        ) {
          stack.pop();
        }

        var parent = stack.length ? stack[stack.length - 1] : null;
        var nextKey = contextKey(parent, parsed);

        Object.keys(listContexts).forEach(function (existingKey) {
          var existing = listContexts[existingKey];

          if (
            existing.parent === parent &&
            existing.indent === parsed.indent &&
            existingKey !== nextKey
          ) {
            delete listContexts[existingKey];
          }
        });

        var list = listContexts[nextKey];

        if (!list) {
          list = {
            id: lists.length,
            type: parsed.markerType,
            parent: parent,
            indent: parsed.indent,
            start: parsed.number === null ? 1 : parsed.number,
            firstLine: lineIndex,
            items: []
          };

          lists.push(list);
          listContexts[nextKey] = list;
        }

        var item = {
          id: items.length,
          line: lineIndex,
          indent: parsed.indent,
          contentColumn: parsed.contentColumn,
          parent: parent,
          list: list,
          firstChildListLine: null
        };

        items.push(item);
        list.items.push(item);

        if (parent && parent.firstChildListLine === null) {
          parent.firstChildListLine = lineIndex;
        }

        stack.push(item);
        lines[lineIndex] = line + makeMarker("P", item.id);

        blockStart = true;
        lastWasBlank = false;
        continue;
      }

      var indentText = leadingWhitespace(line);
      var indent = advanceColumns(indentText, 0);
      var content = line.slice(indentText.length);
      var candidate = null;

      if (blockStart && indent > 0 && stack.length) {
        while (
          stack.length &&
          indent < stack[stack.length - 1].contentColumn
        ) {
          stack.pop();
        }

        candidate = stack.length ? stack[stack.length - 1] : null;
      }

      if (
        blockStart &&
        candidate &&
        indent >= candidate.contentColumn &&
        indent < candidate.contentColumn + 4 &&
        isParagraphStart(content)
      ) {
        var child = {
          id: children.length,
          line: lineIndex,
          parent: candidate,
          indent: indent
        };

        children.push(child);
        lines[lineIndex] =
          indentText + makeMarker("C", child.id) + content;

        blockStart = false;
        lastWasBlank = false;
        continue;
      }

      if (lastWasBlank) {
        if (!candidate || indent < candidate.contentColumn) {
          resetListContext();
        }
      }

      blockStart = false;
      lastWasBlank = false;
    }

    return {
      source: lines.join("\n"),
      items: items,
      lists: lists,
      children: children
    };
  }

  function closestTag(node, tagName) {
    var element = node.nodeType === 1 ? node : node.parentElement;

    while (element) {
      if (element.tagName === tagName) {
        return element;
      }

      element = element.parentElement;
    }

    return null;
  }

  function directChildList(li) {
    for (
      var element = li.firstElementChild;
      element;
      element = element.nextElementSibling
    ) {
      if (element.tagName === "UL" || element.tagName === "OL") {
        return element;
      }
    }

    return null;
  }

  function findParentList(li) {
    var element = li.parentElement;

    while (element) {
      if (element.tagName === "UL" || element.tagName === "OL") {
        return element;
      }

      element = element.parentElement;
    }

    return null;
  }

  function collectMarkerNodes(root) {
    var markers = Object.create(null);
    var walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_TEXT,
      null
    );
    var node;

    while ((node = walker.nextNode())) {
      var text = node.nodeValue;
      var match;

      MARKER_RE.lastIndex = 0;

      while ((match = MARKER_RE.exec(text))) {
        markers[match[1] + match[2]] = node;
      }
    }

    MARKER_RE.lastIndex = 0;
    return markers;
  }

  function cleanMarkers(root) {
    var walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_TEXT,
      null
    );
    var nodes = [];
    var node;

    while ((node = walker.nextNode())) {
      if (node.nodeValue.indexOf("\uE000MRE") !== -1) {
        nodes.push(node);
      }
    }

    nodes.forEach(function (textNode) {
      textNode.nodeValue = textNode.nodeValue.replace(MARKER_RE, "");
    });

    var positioned = root.querySelectorAll("[data-mre-source-line]");

    for (var index = 0; index < positioned.length; index += 1) {
      positioned[index].removeAttribute("data-mre-source-line");
    }
  }

  function fixHtml(html, model) {
    if (!model || !model.items || !model.items.length) {
      return html;
    }

    var template = document.createElement("template");
    template.innerHTML = html;

    var root = template.content;

    try {
      var markerNodes = collectMarkerNodes(root);
      var parentMap = Object.create(null);

      model.items.forEach(function (item) {
        var markerNode = markerNodes["P" + item.id];

        if (!markerNode) {
          return;
        }

        var li = closestTag(markerNode, "LI");

        if (li) {
          parentMap[item.id] = li;
        }
      });

      model.children
        .slice()
        .sort(function (left, right) {
          return left.line - right.line;
        })
        .forEach(function (child) {
          var markerNode = markerNodes["C" + child.id];

          if (!markerNode) {
            return;
          }

          var paragraph = closestTag(markerNode, "P");
          var parentLi = parentMap[child.parent.id];

          if (
            !paragraph ||
            !parentLi ||
            paragraph.contains(parentLi)
          ) {
            return;
          }

          paragraph.setAttribute(
            "data-mre-source-line",
            String(child.line)
          );

          if (parentLi.contains(paragraph)) {
            return;
          }

          var reference = null;

          if (
            child.parent.firstChildListLine !== null &&
            child.line < child.parent.firstChildListLine
          ) {
            reference = directChildList(parentLi);
          }

          parentLi.insertBefore(paragraph, reference);
        });

      model.lists
        .slice()
        .sort(function (left, right) {
          return left.firstLine - right.firstLine;
        })
        .forEach(function (list) {
          var parentLi = list.parent
            ? parentMap[list.parent.id]
            : null;
          var target = null;
          var oldLists = [];

          for (var index = 0; index < list.items.length; index += 1) {
            var itemLi = parentMap[list.items[index].id];

            if (!itemLi) {
              continue;
            }

            var candidate = findParentList(itemLi);

            if (candidate) {
              target = candidate;
              break;
            }
          }

          if (!target) {
            target = document.createElement(list.type);

            if (parentLi) {
              parentLi.appendChild(target);
            } else {
              root.appendChild(target);
            }
          } else if (target.tagName.toLowerCase() !== list.type) {
            var replacement = document.createElement(list.type);

            if (target.parentNode) {
              target.parentNode.insertBefore(replacement, target);
            }

            oldLists.push(target);
            target = replacement;
          }

          var displayNumber = list.start;

          list.items.forEach(function (item) {
            var li = parentMap[item.id];

            if (!li || li === target || li.contains(target)) {
              return;
            }

            var oldParent = li.parentElement;

            if (
              oldParent &&
              (oldParent.tagName === "UL" ||
                oldParent.tagName === "OL") &&
              oldParent !== target
            ) {
              oldLists.push(oldParent);
            }

            target.appendChild(li);

            if (list.type === "ol") {
              li.setAttribute("value", String(displayNumber));
              displayNumber += 1;
            }
          });

          if (list.type === "ol") {
            if (list.start !== 1) {
              target.setAttribute("start", String(list.start));
            } else {
              target.removeAttribute("start");
            }
          } else {
            target.removeAttribute("start");
          }

          if (
            parentLi &&
            target.parentNode !== parentLi &&
            !target.contains(parentLi)
          ) {
            var reference = null;

            for (
              var childElement = parentLi.firstElementChild;
              childElement;
              childElement = childElement.nextElementSibling
            ) {
              if (childElement === target) {
                continue;
              }

              var sourceLine = childElement.getAttribute(
                "data-mre-source-line"
              );

              if (
                sourceLine !== null &&
                parseInt(sourceLine, 10) > list.firstLine
              ) {
                reference = childElement;
                break;
              }
            }

            parentLi.insertBefore(target, reference);
          }

          oldLists.forEach(function (oldList) {
            if (
              oldList !== target &&
              oldList.parentNode &&
              oldList.children.length === 0
            ) {
              oldList.remove();
            }
          });
        });
    } finally {
      cleanMarkers(root);
    }

    return template.innerHTML.replace(MARKER_RE, "");
  }

  function renderWithContinuations(source, options) {
    var model = analyze(source);
    var html = originalRender.call(this, model.source, options);

    if (!model.items.length) {
      return html;
    }

    try {
      return fixHtml(html, model);
    } catch (error) {
      if (window.console && typeof window.console.error === "function") {
        window.console.error(
          "Preview list continuity could not be applied:",
          error
        );
      }

      return String(html).replace(MARKER_RE, "");
    }
  }

  function fixPreviewDom() {
    var preview = document.getElementById("preview");
    var editor = document.getElementById("editor");

    if (
      !preview ||
      !editor ||
      !window.MarkdownPreview ||
      typeof window.MarkdownPreview.render !== "function"
    ) {
      return false;
    }

    preview.innerHTML = window.MarkdownPreview.render(editor.value);

    if (window.EditorPreviewLayout) {
      if (typeof window.EditorPreviewLayout.schedule === "function") {
        window.EditorPreviewLayout.schedule();
      } else if (
        typeof window.EditorPreviewLayout.refresh === "function"
      ) {
        window.EditorPreviewLayout.refresh();
      }
    }

    return true;
  }

  function install() {
    if (installed) {
      return true;
    }

    if (
      !window.MarkdownPreview ||
      typeof window.MarkdownPreview.render !== "function"
    ) {
      return false;
    }

    originalRender = window.MarkdownPreview.render;
    window.MarkdownPreview.render = renderWithContinuations;
    installed = true;

    return true;
  }

  window.PreviewListContinuations = {
    version: VERSION,
    minContinuationColumns: 2,
    indentMode: "parent-content-column",
    analyze: analyze,
    fixHtml: fixHtml,
    fixPreviewDom: fixPreviewDom
  };

  if (!install()) {
    var attempts = 0;
    var timer = window.setInterval(function () {
      attempts += 1;

      if (install() || attempts >= 50) {
        window.clearInterval(timer);
      }
    }, 100);
  }
})();