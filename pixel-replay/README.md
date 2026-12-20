# PixelReplay

A 16x16 pixel editor that can redraw your picture stroke by stroke. **[Live](https://iampranshusethi.github.io/scriptwars-2026/pixel-replay/)**

![The editor](screenshots/studio.png)
![Halfway through a replay](screenshots/replay.png)

Pen, eraser, flood fill, 12 colours plus a custom picker, undo and redo, replay at 1x, 2x or 4x, and PNG export. Everything saves to `localStorage`. It also works from the keyboard: arrow keys move, Space paints.

Shortcuts: `B` pen, `E` eraser, `F` fill, `Ctrl+Z` undo, `Ctrl+Y` redo.

## Data structure

```js
cells      // 256 colours, or null for empty
undoStack  // [{ kind: 'stroke' | 'fill' | 'clear', changes: [{ index, from, to }] }]
redoStack  // same shape, emptied by record() on every new edit
```

Undo writes every `from` back, redo writes every `to`. The grid has one set of pointer listeners, and `cellAt()` works out the cell from the pointer position.

## Questions

**1. When I drag across 5 cells, what goes into `undoStack`? What if I cross the same cell twice?**

One action for the whole drag:

```js
{ kind: 'stroke', changes: [
  { index: 68, from: null, to: '#ff9e64' },
  { index: 69, from: null, to: '#ff9e64' },
  // ...and the other three
] }
```

While you drag, changes collect in `stroke.changes`, a `Map` keyed by cell index. `extendStroke()` skips a cell if `stroke.changes.has(step)`, so its first `from` is never replaced. `endStroke()` pushes the action once, on `pointerup`.

A fast drag can jump over cells between two pointer events, so `cellsBetween()` fills in the line.

**2. Does replay read `undoStack` or a separate log? What if I change speed or clear the board during a replay?**

It reads `undoStack`. `startReplay()` takes everything after the last `clear` action and flattens it into single-cell steps. Undone strokes aren't in that stack, so the replay always ends on the picture you actually have.

- **Changing speed:** `tickReplay()` multiplies the elapsed time by `speed` on every frame, so it speeds up from that point without restarting.
- **Clear Board:** `clearBoard()` calls `stopReplay()` first, which cancels the animation frame and draws the real picture again. Then it clears the board as a normal action, so you can undo it.

Replay only paints the page. `cells` isn't touched, so stopping halfway can't damage the artwork.
