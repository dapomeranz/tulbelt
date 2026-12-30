// Expressions are hard to read back: Tulip shows one as a single run of text,
// however many conditions it has, and copying that text loses the `@` in front
// of each reference and the capitals of each function name, so it can't be
// pasted into another expression.
//
// This half lays out read-only expressions one condition per line and adds a
// Copy button. It covers every place Tulip shows one: the boxes in the trigger
// editor and the preview when hovering a widget property such as Enabled
// state. Only the display changes; the expression itself is never rewritten.
//
// The suggestions in the expression popup are the main-world half's job
// (expression-editor-fuzzy-main.js). It can't read chrome.storage, so this one
// passes it the toggle as <html data-tulbelt-fuzzy-enabled="true|false">.

(() => {
  const { registerToggle, addedNodesObserver, ensureStyles, removeStyles } = window.__tulbeltLib;

  const FEATURE_ID = "expression-editor-fuzzy";
  const STYLE_ID = "tulbelt-expression-styles";
  const ENABLED_ATTR = "data-tulbelt-fuzzy-enabled";
  const HIDDEN_ATTR = "data-tulbelt-expression-source";
  const VIEW_CLASS = "tulbelt-expression";
  const COPY_CLASS = "tulbelt-expression-copy";

  // Tulip draws the popup you type in with this same component. That one is
  // left alone: it places its caret by measuring this text.
  const SOURCE =
    '[data-testid="expression-editor-input"]' +
    ':not(:has(~ [data-testid="expression-suggest"]), :has(.cursorContainer))' +
    ` > .content:not(.${VIEW_CLASS})`;

  // The view keeps Tulip's `content` class and span classes for the colours.
  const STYLES = `
    [${HIDDEN_ATTR}] { display: none !important; }
    .${COPY_CLASS} {
      position: sticky;
      top: 0;
      float: right;
      margin: 0 0 2px 8px;
      padding: 1px 7px;
      border: 1px solid rgba(255, 255, 255, 0.35);
      border-radius: 3px;
      background: #1e2a3a;
      color: #fff;
      font: 11px/16px "Noto Sans", sans-serif;
      cursor: pointer;
    }
    .${COPY_CLASS}:hover { background: #34455c; }
  `;

  const CLOSER = { "(": ")", "[": "]", "{": "}" };
  const isSpace = (item) => item.text?.trim() === "";
  const separatorOf = (group) => group.items.find((i) => /^[&|,]$/.test(i.text))?.text;

  // Splits Tulip's spans into {span, text} pieces and nests what is between
  // brackets. Brackets inside a string or a name don't count, and those have
  // spans of their own. Null when the brackets don't pair up.
  function parse(source) {
    const root = { items: [] };
    const stack = [root];
    for (const span of source.children) {
      const parts = span.className
        ? [span.textContent]
        : (span.textContent.match(/[()[\]{},&|]|\s+|[^()[\]{},&|\s]+/g) ?? []);
      for (const text of parts) {
        const item = { span, text };
        const group = stack.at(-1);
        if (!span.className && CLOSER[text]) {
          const child = { open: item, items: [] };
          group.items.push(child);
          stack.push(child);
        } else if (!span.className && /^[)\]}]$/.test(text)) {
          if (CLOSER[group.open?.text] !== text) return null;
          group.close = item;
          stack.pop();
        } else {
          group.items.push(item);
        }
      }
    }
    return stack.length === 1 ? root : null;
  }

  function lengthOf(item) {
    if (!item.items) return item.text.length;
    return item.items.reduce((sum, child) => sum + lengthOf(child), 2);
  }

  // Breaks before & and |, and after commas, in every bracket too long for its
  // line, indenting by two each time. Tulip builders end up with
  // ((((a & b) & c) & d) & e), so a bracket that comes first in its group and
  // joins with the same operator keeps that group's indent; otherwise the first
  // condition would sit deepest.
  function layOut(root, width) {
    const lines = [{ indent: 0, items: [] }];

    function newLine(indent) {
      const { items } = lines.at(-1);
      while (items.length > 0 && isSpace(items.at(-1))) items.pop();
      lines.push({ indent, items: [] });
    }

    function add(item) {
      const { items } = lines.at(-1);
      if (items.length > 0 || !isSpace(item)) items.push(item);
    }

    // `outer` is the operator the nearest split group around this one joins
    // with, and `first` is whether this one opens it.
    function addGroup(group, indent, outer, first) {
      const separator = separatorOf(group);
      const split = separator && lengthOf(group) > width - indent;
      const joins = first && (!outer || outer === separator);
      const inner = split && !joins ? indent + 2 : indent;
      let opening = split || first;
      if (group.open) add(group.open);
      for (const item of group.items) {
        if (item.items) {
          addGroup(item, inner, split ? separator : outer, opening);
        } else {
          if (split && /^[&|]$/.test(item.text)) newLine(inner);
          add(item);
          if (split && item.text === ",") newLine(inner);
        }
        if (item.items || !/^[!\s]*$/.test(item.text)) opening = false;
      }
      if (group.close) add(group.close);
    }

    addGroup(root, 0, undefined, true);
    return lines;
  }

  function lineElement({ indent, items }) {
    const line = document.createElement("div");
    // Padding rather than spaces, so a line that still wraps stays indented.
    line.style.paddingLeft = `${indent}ch`;
    for (const { span, text } of items) {
      const piece = span.cloneNode(false);
      piece.textContent = text;
      line.append(piece);
    }
    return line;
  }

  // What Tulip's own editor puts on the clipboard, with function names in
  // capitals. The space after a reference is what makes a paste link it up.
  function copyText(source) {
    return Array.from(source.children, (span) => {
      if (span.classList.contains("field")) return `@${span.textContent} `;
      if (span.classList.contains("function")) return span.textContent.toUpperCase();
      return span.textContent;
    }).join("");
  }

  function copyButton(source) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = COPY_CLASS;
    button.textContent = "Copy";
    // Clicking or focusing anything in the box opens Tulip's expression popup.
    for (const type of ["mousedown", "mouseup", "click", "focusin", "keydown"]) {
      button.addEventListener(type, (e) => e.stopPropagation());
    }
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(copyText(source));
        button.textContent = "Copied";
      } catch (_) {
        button.textContent = "Couldn't copy";
      }
      setTimeout(() => {
        button.textContent = "Copy";
      }, 1500);
    });
    return button;
  }

  function render(source) {
    const oldView = source.nextElementSibling;
    if (oldView?.classList.contains(VIEW_CLASS)) oldView.remove();
    source.removeAttribute(HIDDEN_ATTR);
    if (source.children.length === 0) return;

    // Monospace, so a character is about 0.6 of the font size.
    const charWidth = Number.parseFloat(getComputedStyle(source).fontSize) * 0.6;
    const width = Math.floor(source.clientWidth / charWidth) || 80;
    const view = source.cloneNode(false);
    view.classList.add(VIEW_CLASS);
    view.append(copyButton(source));
    // Line breaks someone typed in are their own layout: keep it.
    const root = source.textContent.includes("\n") ? null : parse(source);
    if (root) view.append(...layOut(root, width).map(lineElement));
    else view.append(...Array.from(source.children, (span) => span.cloneNode(true)));
    source.setAttribute(HIDDEN_ATTR, "");
    source.after(view);
  }

  function renderNew() {
    for (const source of document.querySelectorAll(`${SOURCE}:not([${HIDDEN_ATTR}])`)) {
      render(source);
      changes.observe(source, { childList: true, characterData: true, subtree: true });
    }
  }

  // Tulip updates a box in place when its expression changes.
  const changes = new MutationObserver((mutations) => {
    const sources = new Set(
      mutations.map(({ target }) => (target.closest ? target : target.parentElement)),
    );
    for (const node of sources) {
      const source = node?.closest(SOURCE);
      if (source) render(source);
    }
  });
  const added = addedNodesObserver(SOURCE, renderNew);

  registerToggle(FEATURE_ID, {
    onEnable() {
      document.documentElement.setAttribute(ENABLED_ATTR, "true");
      ensureStyles(STYLE_ID, STYLES);
      renderNew();
      added.start();
    },
    onDisable() {
      document.documentElement.setAttribute(ENABLED_ATTR, "false");
      added.stop();
      changes.disconnect();
      for (const view of document.querySelectorAll(`.${VIEW_CLASS}`)) view.remove();
      for (const source of document.querySelectorAll(`[${HIDDEN_ATTR}]`)) {
        source.removeAttribute(HIDDEN_ATTR);
      }
      removeStyles(STYLE_ID);
    },
  });
})();
