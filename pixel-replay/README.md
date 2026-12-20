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

**1. When I drag across 5 cells in one go, what exact data are you pushing to undoStack? And if my mouse moves over the same cell twice during that drag, how do you make sure you don't overwrite its original color?**

One entry for the whole drag, not five. Dragging orange over five empty cells pushes this:

```js
{
  kind: 'stroke',
  changes: [
    { index: 68, from: null, to: '#ff9e64' },
    { index: 69, from: null, to: '#ff9e64' },
    { index: 70, from: null, to: '#ff9e64' },
    { index: 71, from: null, to: '#ff9e64' },
    { index: 72, from: null, to: '#ff9e64' },
  ]
}
```

That's why one Ctrl+Z removes the whole line: `undo()` just writes every `from` back.

Until you let go, those changes sit in a `Map` keyed by cell number, and this line in `extendStroke()` protects the original colour:

```js
if (stroke.changes.has(step) || cells[step] === stroke.value) continue;
```

Second time over the same cell, it's already in the map, so it's skipped. Without that check, `from` would become the orange you just painted, and undo would "restore" orange.

If you drag fast, the browser doesn't report every cell you crossed. `cellsBetween()` draws the missing line between the two points it did report, so there are no holes.

**2. For the replay feature, are you reading from undoStack or a separate log? What happens if I change the speed or hit Clear Board while a replay is running?**

From `undoStack`. A separate log would still contain strokes you'd undone, and the replay would end on a picture that isn't yours. `startReplay()` takes everything after the last clear and splits it into single cells, so the last frame is always exactly what you had.

**Change the speed:** it speeds up from wherever it is. `tickReplay()` looks at `speed` again on every frame:

```js
replay.budget += (now - replay.previous) * speed;
```

Think of `budget` as time to spend, where each cell costs about 45ms. At 4x you earn it four times faster. Big fills cost less per cell, so one bucket click doesn't take 11 seconds to play back.

**Hit Clear Board:** `clearBoard()` calls `stopReplay()` before anything else. That cancels the next frame and puts your real picture back, and then the board is cleared. The clear is an ordinary entry in `undoStack`, so Ctrl+Z still saves you if you didn't mean it.

This is safe because a replay only paints the squares on screen. The actual artwork, `cells`, is never touched while it plays.
