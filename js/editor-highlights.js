(() => {
  'use strict';

  const VERSION = 7;
  const MAX_DECORATED_CHARS = 1000000;
  const MAX_DECORATED_LINES = 30000;
  const MAX_EDITOR_MATCHES = 3000;
  const MAX_MATCHES_PER_TERM = 20000;

  const TAG_SOURCE = String.raw`\{\{~?#if\b[^}]*?~?\}\}|\{\{~?\/if\~?\}\}|\{\{~?else(?:\s+if\b[^}]*?)?~?\}\}|\{%[-]?\s*(?:if\b[^%]*?|elsif\b[^%]*?|elif\b[^%]*?|else|endif)\s*[-]?%\}`;

  const api = window.MarkdownEditor;
  const editor = document.getElementById('editor');

  if (!api || !editor) {
    return;
  }

  const byId = id => document.getElementById(id);
  const findTerms = byId('findTerms');
  const replaceRules = byId('replaceRules');
  const regexMode = byId('regexMode');
  const caseSensitive = byId('caseSensitive');
  const wholeWords = byId('wholeWords');
  const searchResults = byId('searchResults');
  const preview = byId('preview');

  const tagTest = new RegExp(TAG_SOURCE);

  let matches = [];
  let activeMatch = -1;
  let animationFrame = 0;
  let backdrop = null;
  let highlightCode = null;
  let previewObserver = null;
  let updatingPreview = false;
  let largeFile = false;
  let showInvisibles = false;
  let documentLineCount = 1;

  const termClass = index => `term-${index % 8}`;
  const depthClass = depth =>
    `if-depth-${((depth - 1) % 6) + 1}`;
  const makeTagRegex = () => new RegExp(TAG_SOURCE, 'g');

  const escapeHTML = value =>
    String(value).replace(
      /[&<>]/g,
      character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;'
      })[character]
    );

  const escapeRegExp = value =>
    value.replace(
      /[.*+?^${}()|[\]\\]/g,
      '\\$&'
    );

  function debounce(callback, delay) {
    let timer;

    return () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(callback, delay);
    };
  }

  const refreshSoon = debounce(refreshMatches, 120);

  function installModeStyles() {
    if (byId('editorLargeFileStyles')) {
      return;
    }

    const style = document.createElement('style');
    style.id = 'editorLargeFileStyles';

    style.textContent = `
#editorShell .editor-highlights,
#editorShell .editor-highlights code {
  white-space: pre !important;
  overflow-wrap: normal !important;
  word-break: normal !important;
  font-kerning: auto !important;
  font-variant-ligatures: none !important;
}

#editorShell .editor-highlights {
  overflow: hidden !important;
  pointer-events: none !important;
}

#editorShell #editor {
  white-space: pre !important;
  overflow-wrap: normal !important;
  word-break: normal !important;
  font-kerning: auto !important;
  font-variant-ligatures: none !important;
}

/*
 * Large-file mode uses native textarea painting. This avoids rebuilding
 * a document-sized syntax tree while retaining editing, search, and
 * line numbers.
 */

#editorShell.editor-large-file #editor {
  opacity: 1 !important;
  color: var(--editor-text, #18202b) !important;
  -webkit-text-fill-color: currentColor !important;
  caret-color: currentColor !important;
  text-shadow: none !important;
}

html[data-theme="dark"]
  #editorShell.editor-large-file
  #editor {
  color: var(--editor-text, #e5e7eb) !important;
}

#editorShell.editor-large-file #editor::selection {
  background: #2563eb !important;
  color: #ffffff !important;
  -webkit-text-fill-color: #ffffff !important;
}

#editorShell.editor-large-file
  .editor-highlights {
  display: none !important;
}
`;

    (document.head || document.documentElement)
      .appendChild(style);
  }

  function forceNoWrap() {
    if (editor.getAttribute('wrap') !== 'off') {
      editor.setAttribute('wrap', 'off');
    }

    editor.style.setProperty(
      'white-space',
      'pre',
      'important'
    );
    editor.style.setProperty(
      'overflow-wrap',
      'normal',
      'important'
    );
    editor.style.setProperty(
      'word-break',
      'normal',
      'important'
    );
    editor.style.setProperty(
      'overflow-x',
      'auto',
      'important'
    );

    if (backdrop) {
      backdrop.style.setProperty(
        'white-space',
        'pre',
        'important'
      );
      backdrop.style.setProperty(
        'overflow-wrap',
        'normal',
        'important'
      );
      backdrop.style.setProperty(
        'word-break',
        'normal',
        'important'
      );
      backdrop.style.setProperty(
        'overflow',
        'hidden',
        'important'
      );
    }

    if (highlightCode) {
      highlightCode.style.setProperty(
        'white-space',
        'pre',
        'important'
      );
      highlightCode.style.setProperty(
        'overflow-wrap',
        'normal',
        'important'
      );
      highlightCode.style.setProperty(
        'word-break',
        'normal',
        'important'
      );
    }
  }

  function countLines(text) {
    let count = 1;

    for (let index = 0; index < text.length; index++) {
      if (text.charCodeAt(index) === 10) {
        count++;
      }
    }

    return count;
  }

  function updateDocumentMode(text) {
    documentLineCount = countLines(text);

    const nextLarge =
      text.length > MAX_DECORATED_CHARS ||
      documentLineCount > MAX_DECORATED_LINES;

    if (nextLarge === largeFile) {
      return;
    }

    largeFile = nextLarge;

    const shell = byId('editorShell');

    shell?.classList.toggle(
      'editor-large-file',
      largeFile
    );

    window.dispatchEvent(
      new CustomEvent('editor:large-file-mode', {
        detail: {
          largeFile: largeFile
        }
      })
    );
  }

  function renderText(value) {
    const escaped = escapeHTML(value);

    if (!showInvisibles) {
      return escaped;
    }

    return escaped
      .replace(
        / +/g,
        spaces =>
          `<span class="mre-spaces">${spaces}</span>`
      )
      .replace(
        /\t/g,
        '<span class="mre-tab">\t</span>'
      );
  }

  function readSpecs() {
    const specs = [];

    const add = source => {
      if (source) {
        specs.push({
          source,
          index: specs.length
        });
      }
    };

    if (findTerms?.value) {
      findTerms.value.split(/\r?\n/).forEach(add);
    }

    if (!specs.length && replaceRules?.value) {
      for (
        const line of replaceRules.value.split(/\r?\n/)
      ) {
        if (
          !line.trim() ||
          line.trimStart().startsWith('//')
        ) {
          continue;
        }

        const arrow = line.indexOf('=>');

        add(
          arrow === -1
            ? line
            : line.slice(0, arrow)
        );
      }
    }

    return specs;
  }

  function compile(source) {
    let body = regexMode?.checked
      ? source
      : escapeRegExp(source);

    if (wholeWords?.checked) {
      body =
        `(?<![\\p{L}\\p{M}\\p{N}_])(?:${body})` +
        `(?![\\p{L}\\p{N}_])`;
    }

    const flags = [
      'g',
      caseSensitive?.checked ? '' : 'i',
      'm',
      wholeWords?.checked ? 'u' : ''
    ].join('');

    return new RegExp(body, flags);
  }

  function advanceStringIndex(text, index, unicode) {
    if (!unicode) {
      return index + 1;
    }

    const codePoint = text.codePointAt(index);

    return index + (
      codePoint > 0xffff ? 2 : 1
    );
  }

  function collectMatches(text) {
    const found = [];

    for (const spec of readSpecs()) {
      let regex;

      try {
        regex = compile(spec.source);
      } catch {
        continue;
      }

      let count = 0;

      while (count < MAX_MATCHES_PER_TERM) {
        const match = regex.exec(text);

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
          termIndex: spec.index
        });

        count++;
      }
    }

    const scope = window.EditorSearchScope;

    const scoped =
      scope &&
      typeof scope.filterMatches === 'function'
        ? scope.filterMatches(found, text)
        : found;

    scoped.sort((a, b) =>
      a.start - b.start ||
      (b.end - b.start) - (a.end - a.start) ||
      a.termIndex - b.termIndex
    );

    const resolved = [];
    let occupiedUntil = -1;

    for (const match of scoped) {
      if (match.start < occupiedUntil) {
        continue;
      }

      resolved.push(match);
      occupiedUntil = match.end;
    }

    return resolved;
  }

  function refreshMatches() {
    const text = api.getText();

    updateDocumentMode(text);

    if (largeFile) {
      matches = [];
      activeMatch = -1;
    } else {
      matches = collectMatches(text);

      if (activeMatch >= matches.length) {
        activeMatch = -1;
      }
    }

    renderLegend();
    colorizeResults();
    scheduleRender();
  }

  function renderLegend() {
    if (!searchResults) {
      return;
    }

    let legend = byId('termLegend');

    if (!legend) {
      legend = document.createElement('div');
      legend.id = 'termLegend';
      searchResults.before(legend);
    }

    const specs = readSpecs();

    legend.replaceChildren();
    legend.hidden = specs.length === 0;

    for (const spec of specs) {
      const chip = document.createElement('span');

      chip.className =
        `term-chip ${termClass(spec.index)}`;
      chip.textContent =
        `T${spec.index + 1}: ${spec.source}`;
      chip.title = spec.source;

      legend.append(chip);
    }
  }

  function colorizeResults() {
    if (!searchResults) {
      return;
    }

    const items = searchResults.querySelectorAll(
      '.search-result, button'
    );

    items.forEach((item, index) => {
      const match = matches[index];

      if (!match) {
        return;
      }

      const colorIndex = match.termIndex % 8;

      for (let i = 0; i < 8; i++) {
        item.classList.toggle(
          `term-${i}`,
          i === colorIndex
        );
      }

      item.dataset.termLabel =
        `T${match.termIndex + 1}`;
    });
  }

  function syncActiveFromSelection() {
    const selection = api.getSelection?.();

    if (!selection) {
      return;
    }

    const start =
      selection.start ??
      selection.from ??
      editor.selectionStart;

    const end =
      selection.end ??
      selection.to ??
      editor.selectionEnd;

    const index = matches.findIndex(match =>
      match.start === start &&
      match.end === end
    );

    const nextActive = index === -1 ? -1 : index;

    if (nextActive !== activeMatch) {
      activeMatch = nextActive;
      scheduleRender();
    }
  }

  function tagKind(tag) {
    if (
      /^(?:\{\{~?#if\b|\{%[-]?\s*if\b)/.test(tag)
    ) {
      return 1;
    }

    if (
      /^(?:\{\{~?\/if\b|\{%[-]?\s*endif\b)/.test(tag)
    ) {
      return -1;
    }

    return 0;
  }

  function conditionDepths(lines) {
    let depth = 0;
    let fence = null;

    return lines.map(line => {
      const fenceMatch = line.match(
        /^\s*(`{3,}|~{3,})/
      );

      if (fence) {
        if (
          fenceMatch &&
          fenceMatch[1][0] === fence
        ) {
          fence = null;
        }

        return depth;
      }

      if (fenceMatch) {
        fence = fenceMatch[1][0];
        return depth;
      }

      let lineDepth = depth;
      const tags = line.match(makeTagRegex()) || [];

      for (const tag of tags) {
        const kind = tagKind(tag);

        if (kind === 1) {
          depth++;
          lineDepth = Math.max(lineDepth, depth);
        } else if (kind === -1) {
          lineDepth = Math.max(lineDepth, depth);
          depth = Math.max(0, depth - 1);
        } else {
          lineDepth = Math.max(lineDepth, depth);
        }
      }

      return lineDepth;
    });
  }

  function setupBackdrop() {
    const stage = document.createElement('div');
    stage.className = 'editor-stage';

    backdrop = document.createElement('pre');
    backdrop.className = 'editor-highlights';
    backdrop.setAttribute('aria-hidden', 'true');

    highlightCode = document.createElement('code');
    backdrop.append(highlightCode);

    editor.parentNode.insertBefore(stage, editor);
    stage.append(backdrop, editor);

    forceNoWrap();
    syncMetrics();

    if ('ResizeObserver' in window) {
      new ResizeObserver(syncMetrics).observe(editor);
    }

    window.addEventListener('resize', syncMetrics);

    if (document.fonts?.ready) {
      document.fonts.ready.then(syncMetrics);
    }

    new MutationObserver(() => {
      forceNoWrap();
      syncMetrics();
    }).observe(editor, {
      attributes: true,
      attributeFilter: ['wrap']
    });
  }

  function syncMetrics() {
    if (!backdrop) {
      return;
    }

    forceNoWrap();

    const style = getComputedStyle(editor);

    for (const property of [
      'fontFamily',
      'fontSize',
      'fontWeight',
      'fontStyle',
      'lineHeight',
      'letterSpacing',
      'wordSpacing',
      'tabSize',
      'textAlign',
      'direction',
      'fontKerning',
      'fontVariantLigatures',
      'paddingTop',
      'paddingRight',
      'paddingBottom',
      'paddingLeft',
      'borderTopWidth',
      'borderRightWidth',
      'borderBottomWidth',
      'borderLeftWidth'
    ]) {
      backdrop.style[property] = style[property];
    }

    const borderX =
      parseFloat(style.borderLeftWidth) +
      parseFloat(style.borderRightWidth);

    const borderY =
      parseFloat(style.borderTopWidth) +
      parseFloat(style.borderBottomWidth);

    const verticalScrollbar = Math.max(
      0,
      editor.offsetWidth -
        editor.clientWidth -
        borderX
    );

    const horizontalScrollbar = Math.max(
      0,
      editor.offsetHeight -
        editor.clientHeight -
        borderY
    );

    backdrop.style.boxSizing = 'border-box';
    backdrop.style.left = `${editor.offsetLeft}px`;
    backdrop.style.top = `${editor.offsetTop}px`;
    backdrop.style.right = 'auto';
    backdrop.style.bottom = 'auto';
    backdrop.style.width = `${editor.offsetWidth}px`;
    backdrop.style.height = `${editor.offsetHeight}px`;
    backdrop.style.margin = '0';

    backdrop.style.paddingRight =
      `${parseFloat(style.paddingRight) +
        verticalScrollbar}px`;

    backdrop.style.paddingBottom =
      `${parseFloat(style.paddingBottom) +
        horizontalScrollbar}px`;

    syncScroll();
  }

  function syncScroll() {
    if (!backdrop) {
      return;
    }

    if (backdrop.scrollTop !== editor.scrollTop) {
      backdrop.scrollTop = editor.scrollTop;
    }

    if (backdrop.scrollLeft !== editor.scrollLeft) {
      backdrop.scrollLeft = editor.scrollLeft;
    }
  }

  function scheduleRender() {
    if (animationFrame) {
      return;
    }

    animationFrame = requestAnimationFrame(() => {
      animationFrame = 0;
      renderHighlights();
    });
  }

  function renderHighlights() {
    if (!highlightCode) {
      return;
    }

    const text = api.getText();

    updateDocumentMode(text);

    if (largeFile) {
      highlightCode.textContent = '';
      syncScroll();
      return;
    }

    const lines = text.split('\n');
    const depths = conditionDepths(lines);
    const visibleMatches =
      matches.slice(0, MAX_EDITOR_MATCHES);

    let html = '';
    let lineStart = 0;
    let matchCursor = 0;

    for (
      let lineNumber = 0;
      lineNumber < lines.length;
      lineNumber++
    ) {
      const line = lines[lineNumber];
      const lineEnd = lineStart + line.length;

      while (
        matchCursor < visibleMatches.length &&
        visibleMatches[matchCursor].end <= lineStart
      ) {
        matchCursor++;
      }

      let cursor = lineStart;
      let content = '';
      let index = matchCursor;

      while (
        index < visibleMatches.length &&
        visibleMatches[index].start < lineEnd
      ) {
        const match = visibleMatches[index];

        const start = Math.max(
          match.start,
          lineStart
        );

        const end = Math.min(
          match.end,
          lineEnd
        );

        if (end > start) {
          if (start > cursor) {
            content += renderText(
              text.slice(cursor, start)
            );
          }

          const active =
            index === activeMatch
              ? ' is-active'
              : '';

          content +=
            `<mark class="editor-match ` +
            `${termClass(match.termIndex)}` +
            `${active}">` +
            `${renderText(
              text.slice(start, end)
            )}</mark>`;

          cursor = end;
        }

        index++;
      }

      if (cursor < lineEnd) {
        content += renderText(
          text.slice(cursor, lineEnd)
        );
      }

      const depth = depths[lineNumber];

      html += depth
        ? `<span class="if-line ` +
          `${depthClass(depth)}">` +
          `${content || '\u200b'}</span>`
        : content;

      if (lineNumber < lines.length - 1) {
        if (showInvisibles) {
          html += '<span class="mre-eol"></span>';
        }

        html += '\n';
      }

      lineStart = lineEnd + 1;
    }

    highlightCode.innerHTML = `${html}\n`;
    syncScroll();
  }

  function colorPreviewTags() {
    if (!preview || !previewObserver) {
      return;
    }

    updatingPreview = true;
    previewObserver.disconnect();

    try {
      const walker = document.createTreeWalker(
        preview,
        NodeFilter.SHOW_TEXT,
        {
          acceptNode(node) {
            if (
              !node.nodeValue ||
              !tagTest.test(node.nodeValue)
            ) {
              return NodeFilter.FILTER_SKIP;
            }

            return node.parentElement?.closest(
              'pre, code, .preview-if-tag'
            )
              ? NodeFilter.FILTER_REJECT
              : NodeFilter.FILTER_ACCEPT;
          }
        }
      );

      const nodes = [];

      while (walker.nextNode()) {
        nodes.push(walker.currentNode);
      }

      const regex = makeTagRegex();
      let depth = 0;

      for (const node of nodes) {
        const value = node.nodeValue;
        const fragment =
          document.createDocumentFragment();

        let lastIndex = 0;
        let match;

        regex.lastIndex = 0;

        while ((match = regex.exec(value))) {
          if (match.index > lastIndex) {
            fragment.append(
              document.createTextNode(
                value.slice(lastIndex, match.index)
              )
            );
          }

          const kind = tagKind(match[0]);

          if (kind === 1) {
            depth++;
          } else if (kind === -1) {
            depth = Math.max(0, depth - 1);
          }

          const displayDepth =
            kind === -1
              ? depth + 1
              : Math.max(1, depth);

          const span =
            document.createElement('span');

          span.className =
            `preview-if-tag ` +
            `${depthClass(displayDepth)}`;

          span.textContent = match[0];
          fragment.append(span);

          lastIndex =
            match.index + match[0].length;
        }

        if (lastIndex < value.length) {
          fragment.append(
            document.createTextNode(
              value.slice(lastIndex)
            )
          );
        }

        node.replaceWith(fragment);
      }
    } finally {
      updatingPreview = false;

      previewObserver.observe(preview, {
        childList: true,
        subtree: true
      });
    }
  }

  function getMetrics() {
    const style = getComputedStyle(editor);

    return {
      lineHeight:
        parseFloat(style.lineHeight) || 22.4,
      paddingTop:
        parseFloat(style.paddingTop) || 0,
      paddingBottom:
        parseFloat(style.paddingBottom) || 0,
      borderTop:
        parseFloat(style.borderTopWidth) || 0,
      fontFamily: style.fontFamily,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      fontStyle: style.fontStyle
    };
  }

  function publicRefresh() {
    forceNoWrap();
    syncMetrics();
    refreshMatches();
  }

  function refreshLayout() {
    forceNoWrap();
    syncMetrics();
  }

  function isLayerFresh() {
    if (!highlightCode || largeFile) {
      return largeFile;
    }

    const value = api.getText();
    const layerText = (
      highlightCode.textContent || ''
    ).replace(/\u200b/g, '');

    return (
      layerText === value ||
      layerText === value + '\n'
    );
  }

  function status() {
    const editorStyle = getComputedStyle(editor);
    const layerStyle = backdrop
      ? getComputedStyle(backdrop)
      : null;

    return {
      version: VERSION,
      largeFile: largeFile,
      invisibles: showInvisibles,
      lineCount: documentLineCount,
      wrapAttribute: editor.getAttribute('wrap'),
      wrapProperty: editor.wrap,
      editorWhiteSpace: editorStyle.whiteSpace,
      layerWhiteSpace:
        layerStyle
          ? layerStyle.whiteSpace
          : null,
      editorScrollWidth: editor.scrollWidth,
      layerScrollWidth:
        backdrop
          ? backdrop.scrollWidth
          : null,
      editorScrollHeight: editor.scrollHeight,
      layerScrollHeight:
        backdrop
          ? backdrop.scrollHeight
          : null,
      editorScrollTop: editor.scrollTop,
      layerScrollTop:
        backdrop
          ? backdrop.scrollTop
          : null,
      editorScrollLeft: editor.scrollLeft,
      layerScrollLeft:
        backdrop
          ? backdrop.scrollLeft
          : null,
      layerFresh: isLayerFresh()
    };
  }

  [findTerms, replaceRules].forEach(element => {
    element?.addEventListener(
      'input',
      refreshSoon
    );
  });

  [
    regexMode,
    caseSensitive,
    wholeWords
  ].forEach(element => {
    element?.addEventListener(
      'change',
      refreshMatches
    );
  });

  window.addEventListener(
    'editor:search-scope-change',
    () => {
      activeMatch = -1;
      refreshMatches();
    }
  );

  editor.addEventListener('input', () => {
    activeMatch = -1;
    scheduleRender();
    refreshSoon();
  });

  editor.addEventListener(
    'scroll',
    syncScroll,
    { passive: true }
  );

  editor.addEventListener('click', () => {
    window.setTimeout(
      syncActiveFromSelection,
      0
    );
  });

  editor.addEventListener('keyup', event => {
    if (
      event.key.startsWith('Arrow') ||
      event.key === 'Home' ||
      event.key === 'End'
    ) {
      syncActiveFromSelection();
    }
  });

  for (
    const id of ['findNextBtn', 'findPrevBtn']
  ) {
    byId(id)?.addEventListener('click', () => {
      window.setTimeout(
        syncActiveFromSelection,
        0
      );
    });
  }

  for (
    const id of ['replaceOneBtn', 'replaceAllBtn']
  ) {
    byId(id)?.addEventListener('click', () => {
      window.setTimeout(refreshMatches, 40);
    });
  }

  byId('useSelectionBtn')
    ?.addEventListener('click', refreshSoon);

  byId('findAllBtn')
    ?.addEventListener('click', () => {
      window.setTimeout(colorizeResults, 0);
    });

  searchResults?.addEventListener('click', () => {
    window.setTimeout(
      syncActiveFromSelection,
      0
    );
  });

  if (searchResults) {
    new MutationObserver(
      colorizeResults
    ).observe(searchResults, {
      childList: true
    });
  }

  installModeStyles();
  setupBackdrop();
  refreshMatches();

  if (preview) {
    previewObserver = new MutationObserver(() => {
      if (updatingPreview) {
        return;
      }

      refreshSoon();
      colorPreviewTags();
    });

    previewObserver.observe(preview, {
      childList: true,
      subtree: true
    });

    colorPreviewTags();
  }

  window.EditorHighlights = Object.freeze({
    version: VERSION,
    refresh: publicRefresh,
    refreshLayout: refreshLayout,
    isFresh: isLayerFresh,
    status: status,
    getMetrics: getMetrics,
    getLineCount: () => documentLineCount,
    isLargeFile: () => largeFile,
    getInvisibles: () => showInvisibles,
    setInvisibles: value => {
      showInvisibles = Boolean(value);
      scheduleRender();
      return !largeFile;
    }
  });

  loadViewTools();
  loadSearchScopeModule();

  function loadViewTools() {
    if (
      window.EditorViewToolsModule ||
      document.getElementById(
        'editorViewToolsModule'
      )
    ) {
      return;
    }

    const script = document.createElement('script');
    script.id = 'editorViewToolsModule';
    script.async = false;

    const base =
      document.currentScript?.src ||
      window.location.href;

    script.src = new URL(
      'editor-view.js',
      base
    ).href;

    script.onerror = () => {
      const statusElement = byId('status');

      if (statusElement) {
        statusElement.textContent =
          'Could not load line number and invisible character tools.';
        statusElement.dataset.state = 'error';
      }
    };

    (
      document.head ||
      document.documentElement
    ).appendChild(script);
  }

  function loadSearchScopeModule() {
    if (
      window.EditorSearchScopeModule ||
      document.getElementById(
        'editorSearchScopeModule'
      )
    ) {
      return;
    }

    const script = document.createElement('script');
    script.id = 'editorSearchScopeModule';
    script.async = false;

    const base =
      document.currentScript?.src ||
      window.location.href;

    script.src = new URL(
      'search-scope.js',
      base
    ).href;

    script.onerror = () => {
      const statusElement = byId('status');

      if (statusElement) {
        statusElement.textContent =
          'Could not load search scope features.';
        statusElement.dataset.state = 'error';
      }
    };

    (
      document.head ||
      document.documentElement
    ).appendChild(script);
  }
})();