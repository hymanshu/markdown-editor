(() => {
  "use strict";

  const editor = document.getElementById("editor");
  const undoButton = document.getElementById("undoBtn");
  const redoButton = document.getElementById("redoBtn");

  if (!editor) return;

  const LIMIT = 400;

  const stack = [];
  let index = -1;
  let lastObserved = null;
  let beforeInput = null;
  let pendingClick = null;
  let restoring = false;

  let lastInputAt = 0;
  let lastInputKind = "";

  const editButtonSelector = [
    "button[data-command]",
    "button[data-action]",
    "#replaceOneBtn",
    "#replaceAllBtn"
  ].join(",");

  function snapshot() {
    return {
      value: editor.value,
      start: editor.selectionStart,
      end: editor.selectionEnd
    };
  }

  function eventButton(event) {
    return event.target instanceof Element
      ? event.target.closest("button")
      : null;
  }

  function updateButtons() {
    if (undoButton) {
      undoButton.disabled = index <= 0;
    }

    if (redoButton) {
      redoButton.disabled =
        index < 0 || index >= stack.length - 1;
    }
  }

  function trimHistory() {
    const overflow = stack.length - LIMIT;

    if (overflow > 0) {
      stack.splice(0, overflow);
      index -= overflow;
    }
  }

  function resetHistory() {
    const state = snapshot();

    stack.length = 0;
    stack.push(state);
    index = 0;
    lastObserved = state;
    lastInputAt = 0;
    lastInputKind = "";

    updateButtons();
  }

  function ensureCurrentState() {
    if (index < 0) {
      resetHistory();
    }

    const current = snapshot();

    if (stack[index].value !== current.value) {
      stack.length = index + 1;
      stack.push(current);
      index++;
      trimHistory();
    } else {
      stack[index].start = current.start;
      stack[index].end = current.end;
    }

    lastObserved = current;
    updateButtons();
  }

  function commit(before, after, inputMode = null) {
    if (restoring || !before || !after) return;

    if (index < 0) {
      resetHistory();
    }

    if (before.value === after.value) {
      if (stack[index]?.value === after.value) {
        stack[index].start = after.start;
        stack[index].end = after.end;
      }

      lastObserved = after;
      updateButtons();
      return;
    }

    // A new edit after Undo discards the redo branch.
    if (index < stack.length - 1) {
      stack.length = index + 1;
    }

    // Preserve an untracked state before adding the new state.
    if (stack[index].value !== before.value) {
      stack.push(before);
      index++;
    }

    const now = Date.now();

    const canCoalesceTyping =
      Boolean(inputMode) &&
      index === stack.length - 1 &&
      now - lastInputAt < 700 &&
      lastInputKind === inputMode.kind &&
      stack[index].start === before.start &&
      stack[index].end === before.end;

    if (canCoalesceTyping) {
      stack[index] = after;
    } else {
      stack.push(after);
      index++;
    }

    lastInputAt = inputMode ? now : 0;
    lastInputKind = inputMode ? inputMode.kind : "";
    lastObserved = after;

    trimHistory();
    updateButtons();
  }

  function restore(state) {
    if (!state) return;

    restoring = true;
    beforeInput = null;

    try {
      editor.value = state.value;
      editor.focus();
      editor.setSelectionRange(state.start, state.end);

      // Let app.js refresh the preview and draft. Other modules
      // refresh search, condition, and syntax highlighting.
      editor.dispatchEvent(
        new Event("input", { bubbles: true })
      );
    } finally {
      restoring = false;
    }

    lastObserved = snapshot();
    lastInputAt = 0;
    lastInputKind = "";

    updateButtons();
  }

  function undo() {
    if (restoring) return;

    ensureCurrentState();

    if (index <= 0) {
      updateButtons();
      return;
    }

    index--;
    restore(stack[index]);
  }

  function redo() {
    if (restoring) return;

    ensureCurrentState();

    if (index >= stack.length - 1) {
      updateButtons();
      return;
    }

    index++;
    restore(stack[index]);
  }

  undoButton?.addEventListener("click", undo);
  redoButton?.addEventListener("click", redo);

  // Capture the state before a button-driven edit.
  document.addEventListener("click", event => {
    const button = eventButton(event);

    if (
      !button ||
      button === undoButton ||
      button === redoButton ||
      !button.matches(editButtonSelector)
    ) {
      return;
    }

    pendingClick = {
      button,
      before: snapshot()
    };
  }, true);

  // Read the resulting state after application and search handlers.
  document.addEventListener("click", event => {
    const pending = pendingClick;
    pendingClick = null;

    if (!pending) return;

    if (eventButton(event) !== pending.button) return;

    setTimeout(() => {
      commit(pending.before, snapshot());
    }, 0);
  });

  // Native typing, paste, cut, and browser input operations.
  editor.addEventListener("beforeinput", () => {
    beforeInput = snapshot();
  });

  editor.addEventListener("input", event => {
    if (restoring) return;

    const after = snapshot();
    let before = beforeInput;
    beforeInput = null;

    if (
      (!before || before.value === after.value) &&
      lastObserved &&
      lastObserved.value !== after.value
    ) {
      before = lastObserved;
    }

    if (!before || before.value === after.value) {
      lastObserved = after;
      return;
    }

    const inputType = event.inputType || "";

    const isTyping =
      inputType === "insertText" ||
      inputType === "insertLineBreak" ||
      inputType === "insertParagraph" ||
      inputType.startsWith("deleteContent");

    const kind = inputType.startsWith("delete")
      ? "delete"
      : "insert";

    commit(
      before,
      after,
      isTyping ? { kind } : null
    );
  });

  // Undo/redo and formatting shortcuts.
  document.addEventListener("keydown", event => {
    if (
      !(event.ctrlKey || event.metaKey) ||
      event.altKey
    ) {
      return;
    }

    const key = event.key.toLowerCase();
    const editorFocused = document.activeElement === editor;

    if (editorFocused && key === "z") {
      event.preventDefault();
      event.stopImmediatePropagation();

      if (event.shiftKey) {
        redo();
      } else {
        undo();
      }
      return;
    }

    if (editorFocused && key === "y") {
      event.preventDefault();
      event.stopImmediatePropagation();
      redo();
      return;
    }

    if (
      editorFocused &&
      (key === "b" || key === "i" || key === "k")
    ) {
      const before = snapshot();

      setTimeout(() => {
        if (!restoring) {
          commit(before, snapshot());
        }
      }, 0);
    }
  }, true);

  window.EditorHistory = {
    undo,
    redo,
    reset: resetHistory
  };

  resetHistory();
})();