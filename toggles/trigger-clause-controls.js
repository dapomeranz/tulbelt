// Isolated half of trigger-clause-controls: the switch and the styles. The
// buttons themselves need the clause objects in Tulip's React props, which this
// world can't see, so the main-world half (trigger-clause-controls-main.js)
// builds them while the attribute set here is on <html>.

(() => {
  const { registerToggle, ensureStyles, removeStyles } = window.__tulbeltLib;

  const FEATURE_ID = "trigger-clause-controls";
  const ENABLED_ATTR = "data-tulbelt-clause-controls-enabled";
  const CONTROLS_ATTR = "data-tulbelt-clause-controls";
  const MINIMIZED_ATTR = "data-tulbelt-clause-minimized";
  const STYLE_ID = "tulbelt-trigger-clause-controls-styles";

  // The controls sit in the gutter right of the clause, under Tulip's Duplicate
  // and Delete. The outer element spans the rest of the clause's height so the
  // inner one can stick to the top of the editor: a clause is often taller than
  // the screen, and its buttons have to be in reach from anywhere in it. What
  // both have to clear varies, so the main half sets their `top`.
  //
  // Minimizing is only styling: everything but the clause's "If … conditions are
  // met" line is hidden, and the controls move onto that line. The clause itself
  // is untouched. It has to be hidden by clipping, never `display: none`: Tulip
  // swaps actions that are off screen for a blank of the height it measures, and
  // would measure 0. If the trigger then re-rendered (moving the clause does it),
  // the actions stayed blank after expanding, as if they had been deleted.
  const STYLES = `
    [${CONTROLS_ATTR}] { position: absolute; bottom: 0; right: -44px; width: 35px; }
    [${CONTROLS_ATTR}] > div {
      position: sticky;
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    [${CONTROLS_ATTR}] span { display: none; }
    [${CONTROLS_ATTR}] button {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 35px;
      height: 28px;
      padding: 0;
      background: transparent;
      border: 0;
      border-radius: 3px;
      color: rgb(15, 28, 44);
      cursor: pointer;
    }
    [${CONTROLS_ATTR}] button[hidden] { display: none; }
    [${CONTROLS_ATTR}] button:hover { background: rgba(15, 28, 44, 0.06); }
    [${CONTROLS_ATTR}] button:disabled { background: transparent; opacity: 0.3; cursor: default; }
    [${CONTROLS_ATTR}] svg { width: 19px; height: 19px; fill: currentColor; }

    [${MINIMIZED_ATTR}] > [data-testid="conditions-editor"] > :not(:first-child),
    [${MINIMIZED_ATTR}] > [data-testid="actions-editor"] {
      height: 0 !important;
      min-height: 0 !important;
      margin: 0 !important;
      padding-top: 0 !important;
      padding-bottom: 0 !important;
      border-width: 0 !important;
      overflow: hidden !important;
      visibility: hidden !important;
    }
    [${MINIMIZED_ATTR}] > [class*="clauseBtnStyles"] { display: none !important; }
    [${MINIMIZED_ATTR}] > [${CONTROLS_ATTR}] {
      top: 0 !important;
      right: 8px;
      width: auto;
      display: flex;
      align-items: center;
    }
    [${MINIMIZED_ATTR}] > [${CONTROLS_ATTR}] > div { position: static; flex-direction: row; }
    [${MINIMIZED_ATTR}] > [${CONTROLS_ATTR}] span {
      display: block;
      margin-right: 12px;
      color: rgb(58, 69, 82);
      font-size: 14px;
      white-space: nowrap;
    }
  `;

  registerToggle(FEATURE_ID, {
    onEnable() {
      ensureStyles(STYLE_ID, STYLES);
      document.documentElement.setAttribute(ENABLED_ATTR, "true");
    },
    onDisable() {
      document.documentElement.removeAttribute(ENABLED_ATTR);
      removeStyles(STYLE_ID);
    },
  });
})();
