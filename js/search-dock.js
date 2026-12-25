(() => {
  'use strict';

  const dock = document.getElementById('searchDock');
  const toggle = document.getElementById('searchToggleBtn');
  const body = document.getElementById('searchDockBody');

  if (!dock || !toggle || !body) return;

  const findTerms = document.getElementById('findTerms');
  const replaceRules = document.getElementById('replaceRules');
  const editor = document.getElementById('editor');
  const chevron = toggle.querySelector('.search-dock__chevron');

  function setOpen(open, focusTarget = null) {
    body.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    dock.classList.toggle('is-open', open);

    if (chevron) {
      chevron.textContent = open ? '▾' : '▴';
    }

    if (open && focusTarget) {
      requestAnimationFrame(() => {
        focusTarget.focus();

        if (focusTarget === findTerms) {
          focusTarget.select();
        }
      });
    }
  }

  toggle.addEventListener('click', () => {
    const shouldOpen = body.hidden;
    setOpen(shouldOpen, shouldOpen ? findTerms : null);
  });

  document.addEventListener('keydown', event => {
    const key = event.key.toLowerCase();
    const modifier = (event.ctrlKey || event.metaKey) && !event.altKey;

    if (modifier && key === 'f' && findTerms) {
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(true, findTerms);
      return;
    }

    if (modifier && key === 'h' && replaceRules) {
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(true, replaceRules);
      return;
    }

    if (event.key === 'F3' && body.hidden) {
      setOpen(true);
      return;
    }

    if (
      event.key === 'Escape' &&
      !body.hidden &&
      dock.contains(document.activeElement)
    ) {
      event.preventDefault();
      setOpen(false);
      editor?.focus();
    }
  }, true);
})();