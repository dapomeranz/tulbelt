// Main-world half of trigger-clause-controls: for a trigger with more than one
// If/Then clause, buttons beside each clause to jump to the previous or next
// one, move it up or down one place, and minimize it.
//
// Moving calls onReorderClauses, the function behind Tulip's own drag and drop,
// with the clause ids in their new order. So a move is an ordinary unsaved
// edit: Save keeps it and closing the editor asks first. The ids come from
// Tulip's trigger object and not from the page, because Tulip puts any clause
// missing from that list first.
//
// Scrolling can't be left to scrollIntoView. Tulip draws a clause's actions only
// as they come near the screen, so clauses change height on the way and a scroll
// aimed once ends up beside its target. holdClause() aims again on every frame
// until nothing has moved for a while. The same function keeps a clause under
// the pointer while it is moved or minimized, so a button can be clicked
// repeatedly.
//
// Minimizing is an attribute the stylesheet in the isolated half acts on.
// Nothing remembers it: reopening the trigger shows every clause again. Save
// also brings them all back, so a field Tulip rejects isn't hidden.

(() => {
  const ENABLED_ATTR = "data-tulbelt-clause-controls-enabled";
  const CONTROLS_ATTR = "data-tulbelt-clause-controls";
  const MINIMIZED_ATTR = "data-tulbelt-clause-minimized";

  const CLAUSE_SEL = '[data-testid="clause-editor"]';
  const TULIP_BUTTONS_SEL = ':scope > [class*="clauseBtnStyles"]';
  const WHEN_SEL = ':scope > [data-testid="event-editor"]';
  const SAVE_SEL = '[data-testid="trigger-control-save"]';

  // React's own key for this varies by version, and so by instance: older Tulip
  // releases run a React that uses the second name.
  const FIBER_PREFIXES = ["__reactFiber$", "__reactInternalInstance$"];
  const MAX_CLIMB = 60;
  const TOP_MARGIN = 8;
  const SCROLL_EASE = 0.25;
  const SETTLED_MS = 300;
  const HOLD_LIMIT_MS = 2500;

  // Material glyphs on the 24x24 viewBox Tulip's own icons use. Chevrons travel,
  // arrows with a shaft carry the clause along.
  const ICONS = {
    previous: "M7.41 15.41L12 10.83l4.59 4.58L18 14l-6-6-6 6z",
    next: "M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6z",
    up: "M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z",
    down: "M20 12l-1.41-1.41L13 16.17V4h-2v12.17l-5.58-5.59L4 12l8 8 8-8z",
    minimize:
      "M7.41 18.59L8.83 20 12 16.83 15.17 20l1.41-1.41L12 14l-4.59 4.59zm9.18-13.18L15.17 4 12 7.17 8.83 4 7.41 5.41 12 10l4.59-4.59z",
    expand:
      "M12 5.83L15.17 9l1.41-1.41L12 3 7.41 7.59 8.83 9 12 5.83zm0 12.34L8.83 15l-1.41 1.41L12 21l4.59-4.59L15.17 15 12 18.17z",
  };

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

  function clauseElements() {
    return [...document.querySelectorAll(CLAUSE_SEL)];
  }

  function clauseModel(element) {
    return propsAbove(element, (p) => p.clause && p.trigger)?.clause || null;
  }

  // The trigger's reorder function, or null where the clauses can't be moved.
  function reorderFunction(element) {
    const props = propsAbove(element, (p) => p.onReorderClauses && "viewOnly" in p);
    return props && !props.viewOnly ? props.onReorderClauses : null;
  }

  // ── keeping a clause in place ─────────────────────────────────────────────

  function scrollerOf(element) {
    let el = element.parentElement;
    while (el && !/auto|scroll/.test(getComputedStyle(el).overflowY)) el = el.parentElement;
    return el || document.scrollingElement;
  }

  function topWithin(scroller, element) {
    return element.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  }

  // The highest a clause can sit and still be seen whole: Tulip pins the
  // trigger's "When" line over the top of the scrolling area.
  function firstVisible(scroller) {
    return (scroller.querySelector(WHEN_SEL)?.offsetHeight || 0) + TOP_MARGIN;
  }

  let releaseHold = null;

  // Scrolls until the clause's top is `top` px below the scroller's, and keeps
  // it there until the layout has been still for SETTLED_MS. `ease` is the share
  // of the distance covered per frame; 1 is at once. Scrolling by hand ends it.
  function holdClause(element, scroller, top, ease) {
    releaseHold?.();
    const started = performance.now();
    let lastMoved = started;
    let frame = 0;

    function release() {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("wheel", release);
      scroller.removeEventListener("pointerdown", release);
      if (releaseHold === release) releaseHold = null;
    }

    function step(now) {
      const gap = topWithin(scroller, element) - top;
      const before = scroller.scrollTop;
      // Browsers round scrollTop, so the last pixels are taken in one go.
      if (Math.abs(gap) >= 1) scroller.scrollTop += Math.abs(gap) < 5 ? gap : gap * ease;
      if (scroller.scrollTop !== before) lastMoved = now;
      const done = now - lastMoved > SETTLED_MS || now - started > HOLD_LIMIT_MS;
      if (done || !element.isConnected) release();
      else frame = requestAnimationFrame(step);
    }

    releaseHold = release;
    scroller.addEventListener("wheel", release, { passive: true });
    scroller.addEventListener("pointerdown", release);
    frame = requestAnimationFrame(step);
  }

  // ── what the buttons do ───────────────────────────────────────────────────

  function goTo(element, offset) {
    const elements = clauseElements();
    const target = elements[elements.indexOf(element) + offset];
    if (!target) return;
    const scroller = scrollerOf(target);
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    holdClause(target, scroller, firstVisible(scroller), still ? 1 : SCROLL_EASE);
  }

  function moveClause(element, offset, button) {
    const props = propsAbove(element, (p) => p.clause && p.trigger);
    const reorder = reorderFunction(element);
    if (!props || !reorder) return;
    const ids = props.trigger.clauses().map((clause) => clause.getId());
    const from = ids.indexOf(props.clause.getId());
    const to = from + offset;
    if (from < 0 || to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to], ids[from]];

    const scroller = scrollerOf(element);
    holdClause(element, scroller, topWithin(scroller, element), 1);
    reorder(ids);
    // React may take the clause out of the page to move it, which drops focus.
    requestAnimationFrame(() => button.focus({ preventScroll: true }));
  }

  function toggleMinimized(element) {
    const scroller = scrollerOf(element);
    // Minimizing from halfway down a long clause would leave its one remaining
    // line above the screen.
    const top = Math.max(topWithin(scroller, element), firstVisible(scroller));
    element.toggleAttribute(MINIMIZED_ATTR);
    render();
    holdClause(element, scroller, top, 1);
  }

  function expandAll() {
    for (const el of document.querySelectorAll(`[${MINIMIZED_ATTR}]`)) {
      el.removeAttribute(MINIMIZED_ATTR);
    }
  }

  // ── the buttons ───────────────────────────────────────────────────────────

  const controlsByClause = new WeakMap();

  function setIcon(button, icon, label) {
    button.title = label;
    button.setAttribute("aria-label", label);
    button.querySelector("path").setAttribute("d", ICONS[icon]);
  }

  function createButton(icon, label, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.append(document.createElementNS("http://www.w3.org/2000/svg", "path"));
    button.append(svg);
    setIcon(button, icon, label);
    button.addEventListener("click", () => onClick(button));
    return button;
  }

  function createControls(element) {
    const root = document.createElement("div");
    root.setAttribute(CONTROLS_ATTR, "");
    const summary = document.createElement("span");
    const previous = createButton("previous", "Go to previous clause", () => goTo(element, -1));
    const next = createButton("next", "Go to next clause", () => goTo(element, 1));
    const up = createButton("up", "Move clause up", (b) => moveClause(element, -1, b));
    const down = createButton("down", "Move clause down", (b) => moveClause(element, 1, b));
    const minimize = createButton("minimize", "Minimize clause", () => toggleMinimized(element));
    const bar = document.createElement("div");
    bar.append(previous, next, up, down, minimize);
    root.append(summary, bar);
    return { root, bar, summary, previous, next, up, down, minimize };
  }

  function counted(n, noun) {
    return `${n} ${noun}${n === 1 ? "" : "s"}`;
  }

  function renderClause(element, isFirst, isLast) {
    let controls = controlsByClause.get(element);
    if (!controls) {
      controls = createControls(element);
      controlsByClause.set(element, controls);
    }
    const { root, bar, summary, previous, next, up, down, minimize } = controls;
    if (root.parentElement !== element) element.append(root);

    const minimized = element.hasAttribute(MINIMIZED_ATTR);
    if (minimized) {
      const clause = clauseModel(element);
      const text = clause
        ? `${counted(clause.conditions().length, "condition")}, ${counted(clause.actions().length, "action")}`
        : "";
      if (summary.textContent !== text) summary.textContent = text;
    } else {
      root.style.top = `${element.querySelector(TULIP_BUTTONS_SEL)?.offsetHeight || 0}px`;
      bar.style.top = `${firstVisible(scrollerOf(element))}px`;
    }
    setIcon(
      minimize,
      minimized ? "expand" : "minimize",
      minimized ? "Expand clause" : "Minimize clause",
    );
    previous.disabled = up.disabled = isFirst;
    next.disabled = down.disabled = isLast;
    up.hidden = down.hidden = !reorderFunction(element);
  }

  function removeControls() {
    for (const el of document.querySelectorAll(`[${CONTROLS_ATTR}]`)) el.remove();
    expandAll();
  }

  function render() {
    const elements = clauseElements();
    // With one clause there is nowhere to go and nothing to get out of the way.
    if (elements.length < 2) {
      removeControls();
      return;
    }
    elements.forEach((element, i) => {
      renderClause(element, i === 0, i === elements.length - 1);
    });
  }

  // ── lifecycle ─────────────────────────────────────────────────────────────

  let scheduled = false;

  function scheduleRender() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      if (enabled()) render();
    });
  }

  // Opening a trigger and adding, deleting or moving a clause all add nodes.
  const observer = new MutationObserver(scheduleRender);

  function onClick(event) {
    if (event.target instanceof Element && event.target.closest(SAVE_SEL)) {
      expandAll();
      render();
    }
  }

  function enabled() {
    return document.documentElement.getAttribute(ENABLED_ATTR) === "true";
  }

  function sync() {
    observer.disconnect();
    document.removeEventListener("click", onClick, true);
    if (enabled()) {
      observer.observe(document.body, { childList: true, subtree: true });
      document.addEventListener("click", onClick, true);
      render();
    } else {
      releaseHold?.();
      removeControls();
    }
  }

  new MutationObserver(sync).observe(document.documentElement, {
    attributes: true,
    attributeFilter: [ENABLED_ATTR],
  });
  sync();
})();
