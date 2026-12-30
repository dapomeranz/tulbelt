// Isolated half of trigger-next-back: the switch and the styles. Everything
// else needs Tulip's own page objects (which trigger is open, whether it has
// unsaved edits, what fires it), which this world can't see, so the main-world
// half (trigger-next-back-main.js) builds the buttons while the attribute set
// here is on <html>.

(() => {
  const { registerToggle, ensureStyles, removeStyles } = window.__tulbeltLib;

  const FEATURE_ID = "trigger-next-back";
  const ENABLED_ATTR = "data-tulbelt-trigger-nav-enabled";
  const NAV_ATTR = "data-tulbelt-trigger-nav";
  const STYLE_ID = "tulbelt-trigger-next-back-styles";

  // Centred over Tulip's footer rather than laid out in it, so Delete, Copy and
  // Save stay where they are. A view-only trigger has no footer; there the nav
  // is a bar of its own ("bar"), drawn like the footer it stands in for.
  const STYLES = `
    [${NAV_ATTR}] {
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      color: rgb(58, 69, 82);
      font-size: 14px;
      line-height: 21px;
      white-space: nowrap;
    }
    [${NAV_ATTR}="bar"] {
      position: static;
      transform: none;
      margin: 0 -15px -15px;
      padding: 15px;
      background: #fff;
      border-top: 1px solid rgb(206, 210, 216);
    }
    [${NAV_ATTR}] span { min-width: 72px; text-align: center; }
    [${NAV_ATTR}] button {
      padding: 8px 12px;
      background: #fff;
      border: 1px solid rgb(226, 226, 229);
      border-radius: 3px;
      color: inherit;
      font: inherit;
      cursor: pointer;
    }
    [${NAV_ATTR}] button:hover { background: rgb(243, 244, 246); }
    [${NAV_ATTR}] button:disabled { background: #fff; opacity: 0.45; cursor: not-allowed; }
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
