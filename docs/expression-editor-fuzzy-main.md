# Improved expression editor (`expression-editor-fuzzy`)

One toggle, two halves:

| File | World | Does |
| --- | --- | --- |
| `toggles/expression-editor-fuzzy.js` | Isolated | Lays out read-only expressions, adds Copy, and mirrors the toggle to `<html data-tulbelt-fuzzy-enabled="true\|false">` |
| `toggles/expression-editor-fuzzy-main.js` | MAIN | Wider suggestion matching and Ctrl/Cmd+Enter in the popup |

## Suggestions: two calls, not a second list

An earlier version hid Tulip's suggestion list, drew its own over it, and worked
out caret positions from the DOM to splice picks in. It took about 2,900 lines
and never worked well enough to release. Don't go back to that. Tulip's list component
does this:

```js
const shown = suggestions.filter((item) => startsWithTypedText.test(item.value));
// …and on a pick:
editor.insertText(item.value, start, end, item.type);
```

We replace `filter` on that one array and `insertText` on that one editor
object, both found by climbing React fibers from the popup. Tulip keeps drawing
the list, handling the keyboard and mouse, showing function help, and turning
the inserted text into a linked reference. If a Tulip release moves either one,
the patches don't attach and the popup behaves as stock.

- **Why `insertText` too.** Tulip finds the start of the typed text only when it
  begins with `@` or a function name. For anything else it passes the caret as
  the start, which would leave the typed text in front of the pick.
- **`editor.state.value`** holds each reference as JSON between two `\u001f`
  characters. `getCursorPosition("MARKUP")` is an offset into that same string,
  so finding the typed text is a slice, with no mapping to what's on screen.
- **Patched on keydown**, not when the popup opens, so no observer is needed.
- **Older Tulip releases** don't put `expression-suggest` on the list. There the
  popup is recognised by its Save button and the list by the
  `ReactVirtualized__List` class. Everything underneath is the same.
- **Order.** Enter takes the top row, so Tulip's own matches that fit come
  first, then names whose last part starts with the last word typed.
- **Known limit.** After arrowing the caret into the middle of a word, the list
  is one step behind until the next letter. The pick still goes in correctly.

## Read-only expressions

Tulip uses one component everywhere: `[data-testid="expression-editor-input"]`
holding `.content`, whose spans are classed `field`, `function`, `string`, or
nothing. The popup you type in is the same component with
`[data-testid="expression-suggest"]` as a later sibling, and it must be left
alone because Tulip measures that text to place the caret.

The original `.content` is hidden, not edited, and the laid-out copy goes in
after it. Tulip keeps the original in the page while its popup is open, so a
MutationObserver redraws the copy when the original's text changes. Turning the
toggle off removes the copies.

Copy writes what Tulip's own editor puts on the clipboard. The page text has no
`@` and keeps function names in lower case (CSS shows them in capitals). The
space after each `@reference ` is part of how Tulip recognises a pasted name.
The layout's line breaks are left out, since Tulip drops them on paste.
