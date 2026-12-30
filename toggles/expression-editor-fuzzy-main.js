// Main-world half: suggestions in the expression popup match any part of a
// name, not just its start. (Isolated half: expression-editor-fuzzy.js.)
//
// Tulip's suggestion list does two things we can step into:
//
//   suggestions.filter((item) => startsWithTypedText.test(item.value))
//   editor.insertText(item.value, start, end, item.type)
//
// So `filter` on that one array returns our matches, and `insertText` on that
// one editor is told where the typed text began, because Tulip only knows how
// to find the start of something that begins with `@` or a function name.
// Tulip still draws the list, moves through it, shows the function help and
// inserts the pick, so there is no list, caret or keyboard handling here.
//
// Both patches fall through to Tulip's own behaviour while the toggle is off,
// or when anything they rely on isn't there.

(() => {
  const ATTR = "data-tulbelt-fuzzy-enabled";
  const INPUT = '[data-testid="expression-editor-input"]';
  const SAVE = '[data-testid="expression-editor-save-button"]';
  // Older Tulip releases don't mark the suggestion list with a test id. There
  // the popup is known by its Save button, and the list by its library's class.
  const POPUP_INPUT = `${INPUT}:has(~ [data-testid="expression-suggest"], ~ * ${SAVE})`;
  const LIST = '[data-testid="expression-suggest"], .ReactVirtualized__List';

  // React's own key for this varies by version, and so by instance: older Tulip
  // releases run a React that uses the second name.
  const FIBER_PREFIXES = ["__reactFiber$", "__reactInternalInstance$"];

  // The popup being typed in: its element, and Tulip's editor object for it.
  let input = null;
  let editor = null;
  // What the last filter() offered on our account, and where its text began.
  let picks = new Set();
  let tokenStart = 0;

  const isEnabled = () => document.documentElement.getAttribute(ATTR) === "true";

  function findUp(node, test) {
    const key = Object.keys(node).find((k) =>
      FIBER_PREFIXES.some((prefix) => k.startsWith(prefix)),
    );
    let fiber = node[key];
    while (fiber && !test(fiber)) fiber = fiber.return;
    return fiber;
  }

  // The text being typed: back from the caret to the nearest operator, bracket
  // or finished reference. Spaces and dots stay in, since names have them. Null
  // inside a string or a number, where a pick is never wanted.
  //
  // Arrowing the caret into a word leaves the list one step behind: Tulip
  // redraws it just before updating the position read here. Typing doesn't.
  function typedToken() {
    const before = editor.state.value.slice(0, editor.getCursorPosition("MARKUP"));
    // Tulip keeps each finished reference between two of these characters, so
    // every other part is typed text.
    const parts = before.split("\u001f");
    const typed = parts.filter((_, i) => i % 2 === 0).join("");
    if (/['"]/.test(typed.replace(/'[^']*'|"[^"]*"/g, ""))) return null;
    const text = parts
      .at(-1)
      .match(/[^-+*/(),;"'=!<>%&|^~{}:\n]*$/)[0]
      .trimStart();
    if (!text || /^[\d.\s]+$/.test(text)) return null;
    return { text, start: before.length - text.length };
  }

  // Every typed word must appear somewhere in the name, in any order. Best
  // first, as Enter takes the top one: what Tulip would have offered, then
  // names whose last part starts with the last word, then the rest.
  function search(items, native) {
    const token = typedToken();
    if (!token) return native;
    const fieldsOnly = token.text.startsWith("@");
    // Typing out a full @path works in Tulip already, whatever the name holds.
    if (fieldsOnly && native.length > 0) return native;
    const words = token.text.replace(/^@/, "").toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return native;

    const fromTulip = new Set(native);
    const ranked = [[], [], [], []];
    for (const item of items) {
      const name = item.value.toLowerCase();
      const hit =
        (!fieldsOnly || item.type === "field") && words.every((word) => name.includes(word));
      if (hit) {
        picks.add(item.value);
        const lastPart = name.slice(name.lastIndexOf(".") + 1);
        ranked[fromTulip.has(item) ? 0 : lastPart.startsWith(words.at(-1)) ? 1 : 2].push(item);
      } else if (fromTulip.has(item)) {
        ranked[3].push(item);
      }
    }
    tokenStart = token.start;
    return ranked.flat();
  }

  function patchSuggestions(items) {
    if (!Array.isArray(items) || Object.hasOwn(items, "filter")) return;
    items.filter = function (...args) {
      const native = Array.prototype.filter.apply(this, args);
      picks = new Set();
      // A closed popup's editor still holds its old text; don't search for that.
      if (!isEnabled() || !input?.isConnected) return native;
      try {
        return search(this, native);
      } catch (_) {
        picks = new Set();
        return native;
      }
    };
  }

  function patchEditor() {
    if (Object.hasOwn(editor, "tulbeltPatched")) return;
    editor.tulbeltPatched = true;
    const insertText = editor.insertText.bind(editor);
    editor.insertText = (text, start, end, type) =>
      insertText(text, isEnabled() && picks.has(text) ? tokenStart : start, end, type);
  }

  // Patching on the way into each keystroke, rather than when the popup opens,
  // needs no observer and covers Tulip handing the list a new array.
  function patchPopup(target) {
    if (target !== input) picks = new Set();
    const list = target.parentElement.querySelector(LIST);
    const found = findUp(target, (f) => typeof f.stateNode?.insertText === "function");
    const holder = findUp(list, (f) => f.memoizedProps?.suggestions);
    if (!found || !holder) return;
    input = target;
    editor = found.stateNode;
    patchEditor();
    patchSuggestions(holder.memoizedProps.suggestions);
    patchSuggestions(holder.alternate?.memoizedProps?.suggestions);
  }

  // Capture on window runs before Tulip's own capture listener on document.
  window.addEventListener(
    "keydown",
    (e) => {
      if (!isEnabled() || !(e.target instanceof Element)) return;
      const target = e.target.closest(POPUP_INPUT);
      if (!target) return;
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        target.parentElement.querySelector(SAVE)?.click();
        return;
      }
      patchPopup(target);
    },
    true,
  );
})();
