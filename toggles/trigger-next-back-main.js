// Main-world half of trigger-next-back: Back and Next at the bottom of the
// trigger editor, stepping through the triggers that fire on the same event.
//
// The trigger lists in the context pane stay mounted behind the editor, in the
// order they run, and each row's React props carry the trigger's id and the
// function Tulip runs when the row is clicked. So moving on is what a person
// does by hand: close this editor, click the next row.
//
// Which rows count as "next" can't come from the list's heading. "Machines &
// devices" is one list for every device on the step, and "Timers" one list for
// every interval. The rows don't say enough either (a device's driver but not
// which of its events), so each trigger's stored record is looked up in the
// client-side collection Tulip renders from. Two triggers are in the same stack
// when they have the same parent (app, step or widget) and the same event with
// the same arguments. The parent matters because a step's lists also show the
// base layout's triggers, which are a stack of their own.
//
// Unsaved edits: the buttons are off while Tulip's own model says there are
// any. The editor is also closed with its own X, which asks before discarding,
// so an edit that check missed still isn't lost.
//
// If any of this can't be read, there are no buttons. That includes an editor
// opened while the pane is showing some other list, and a trigger that has the
// stack to itself.

(() => {
  const ENABLED_ATTR = "data-tulbelt-trigger-nav-enabled";
  const NAV_ATTR = "data-tulbelt-trigger-nav";

  const EDITOR_SEL = '[data-testid="trigger-editor"]';
  const FOOTER_SEL = '[class*="triggers-editor-client-Controls-styles"]';
  const MODAL_SEL = ".bootbox";
  const CLOSE_SEL = ".bootbox-close-button";
  const ROW_SEL = '[class*="TriggerListStyles--triggerRowStyles"]';

  // React's own key for this varies by version, and so by instance: older Tulip
  // releases run a React that uses the second name.
  const FIBER_PREFIXES = ["__reactFiber$", "__reactInternalInstance$"];
  const MAX_CLIMB = 40;
  // Looking again catches every way the answer can change: an edit, a save by
  // someone else, a reorder. Only runs with an editor open.
  const REFRESH_MS = 300;
  const CLOSE_POLL_MS = 30;
  const CLOSE_TIMEOUT_MS = 3000;

  // ── reading Tulip ─────────────────────────────────────────────────────────

  function propsAbove(node, test) {
    const key = Object.getOwnPropertyNames(node).find((k) =>
      FIBER_PREFIXES.some((prefix) => k.startsWith(prefix)),
    );
    let fiber = key ? node[key] : null;
    for (let i = 0; fiber && i < MAX_CLIMB; i++, fiber = fiber.return) {
      const props = fiber.memoizedProps;
      if (props && typeof props === "object" && test(props)) return props;
    }
    return null;
  }

  function storedTrigger(id) {
    const meteor = window.Meteor || window.Package?.meteor?.Meteor;
    return meteor?.connection?._mongo_livedata_collections?.Triggers?.findOne(id) || null;
  }

  // The triggers listed in the context pane, top to bottom: { id, description,
  // onOpen, … }.
  function listedTriggers() {
    const triggers = [];
    for (const row of document.querySelectorAll(ROW_SEL)) {
      const props = propsAbove(row, (p) => p.trigger?.id && p.trigger.onOpen);
      if (props) triggers.push(props.trigger);
    }
    return triggers;
  }

  function sortKeys(_key, value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)));
  }

  // Equal for two triggers exactly when the same thing fires both. The event's
  // own _id only names a slot, so it is left out; everything else in the event
  // counts, whatever fields that type of event has.
  function stackKey(record) {
    const { _id, ...event } = record.event || {};
    const parent = [record.parent_process, record.parent_step, record.parent_widget];
    return JSON.stringify([parent, event], sortKeys);
  }

  function stackOf(id) {
    const open = storedTrigger(id);
    if (!open) return [];
    const key = stackKey(open);
    return listedTriggers().filter((t) => {
      const record = storedTrigger(t.id);
      return record && stackKey(record) === key;
    });
  }

  // Where the open editor stands, or null when there is nowhere to go from it.
  function readPosition() {
    const editor = document.querySelector(EDITOR_SEL);
    const modal = editor?.closest(MODAL_SEL);
    const close = modal?.querySelector(CLOSE_SEL);
    if (!close) return null;
    const props = propsAbove(editor, (p) => p.savedTrigger && p.trigger && "viewOnly" in p);
    if (!props) return null;

    const stack = stackOf(props.savedTrigger._id);
    const index = stack.findIndex((t) => t.id === props.savedTrigger._id);
    if (index < 0 || stack.length < 2) return null;
    const unsaved = !props.viewOnly && props.trigger.hasUnsavedChanges(props.savedTrigger);
    return { editor, modal, close, stack, index, unsaved };
  }

  // ── the buttons ───────────────────────────────────────────────────────────

  let moving = false;

  function createButton(label, step) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => move(step));
    return button;
  }

  const nav = document.createElement("div");
  const back = createButton("‹ Back", -1);
  const count = document.createElement("span");
  const next = createButton("Next ›", 1);
  nav.append(back, count, next);

  function updateButton(button, label, target, unsaved) {
    button.disabled = moving || unsaved || !target;
    if (!target) button.title = "No more triggers on this event";
    else if (unsaved) button.title = "Save or discard your changes first";
    else button.title = `${label}: ${target.description}`;
  }

  function render() {
    let position = null;
    try {
      position = readPosition();
    } catch (_) {
      // Tulip's internals moved. No buttons is the safe answer.
    }
    if (!position) {
      nav.remove();
      return null;
    }
    const { editor, stack, index, unsaved } = position;
    const footer = editor.querySelector(FOOTER_SEL);
    const host = footer || editor;
    if (nav.parentElement !== host) host.append(nav);
    nav.setAttribute(NAV_ATTR, footer ? "footer" : "bar");
    const text = `${index + 1} of ${stack.length}`;
    if (count.textContent !== text) count.textContent = text;
    updateButton(back, "Back", stack[index - 1], unsaved);
    updateButton(next, "Next", stack[index + 1], unsaved);
    return position;
  }

  // Resolves true once the editor is gone, false if it is staying: Tulip put up
  // its "Canceling Changes" dialog, or never closed it.
  async function closed(modal) {
    const deadline = Date.now() + CLOSE_TIMEOUT_MS;
    while (modal.isConnected) {
      if (Date.now() > deadline || document.querySelectorAll(MODAL_SEL).length > 1) return false;
      await new Promise((resolve) => setTimeout(resolve, CLOSE_POLL_MS));
    }
    return true;
  }

  async function move(step) {
    if (moving) return;
    // Look again: an edit may be newer than the last refresh.
    const position = render();
    const target = position?.stack[position.index + step];
    if (!target || position.unsaved) return;

    moving = true;
    try {
      position.close.click();
      // Opening waits for the old editor to be fully gone, so there are never
      // two of Tulip's modals up at once.
      if (!(await closed(position.modal)) || !enabled()) return;
      listedTriggers()
        .find((t) => t.id === target.id)
        ?.onOpen();
    } finally {
      moving = false;
    }
  }

  // ── lifecycle ─────────────────────────────────────────────────────────────

  let timer = null;

  function stopRefreshing() {
    clearInterval(timer);
    timer = null;
  }

  function refresh() {
    if (document.querySelector(EDITOR_SEL)) render();
    else stopRefreshing();
  }

  function startRefreshing() {
    if (!timer) timer = setInterval(refresh, REFRESH_MS);
    refresh();
  }

  const editorObserver = new MutationObserver((mutations) => {
    for (const { addedNodes } of mutations) {
      for (const node of addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.matches(EDITOR_SEL) || node.querySelector(EDITOR_SEL)) {
          startRefreshing();
          return;
        }
      }
    }
  });

  function enabled() {
    return document.documentElement.getAttribute(ENABLED_ATTR) === "true";
  }

  function sync() {
    editorObserver.disconnect();
    stopRefreshing();
    if (enabled()) {
      editorObserver.observe(document.body, { childList: true, subtree: true });
      startRefreshing();
    } else {
      nav.remove();
    }
  }

  new MutationObserver(sync).observe(document.documentElement, {
    attributes: true,
    attributeFilter: [ENABLED_ATTR],
  });
  sync();
})();
