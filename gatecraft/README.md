# GateCraft

Place logic gates, wire them up, and watch the signal move one tick at a time. **[Live](https://iampranshusethi.github.io/scriptwars-2026/gatecraft/)**

![An SR latch holding Q after S was switched off](screenshots/sr-latch.png)
![The half adder preset, 1 + 1](screenshots/half-adder.png)

**[Watch the demo (39 s)](https://iampranshusethi.github.io/scriptwars-2026/gatecraft/demo.mp4)**

- **Place:** click a part, then the board, or drag it over. Hold Shift to place several.
- **Wire:** click an output pin, then an input pin, or drag between them. Click a wire to delete it.
- **Use:** click an INPUT to switch it. Drag parts to move them, `Delete` removes the selected one.
- **Run:** play, pause, single step, 1 to 60 ticks per second.

Extras: NAND, NOR and a clock, undo and redo, labels, and a timing diagram. The board auto-saves, and circuits export and import as JSON.

## The tick loop

Nothing is evaluated recursively. Each tick, `stepSimulation()` in `circuit.js`:

1. reads every gate's inputs from `this.values`, the results of the last tick,
2. writes every new result to a separate `nextValues` map,
3. swaps the two.

A loop in the circuit just means a gate reads its neighbour's value from one tick ago, so there is no call stack to overflow.

## JSON format

```json
{
  "format": "gatecraft/1",
  "tick": 42,
  "gates": [{ "id": 1, "type": "INPUT", "column": 14, "row": 8, "label": "R", "on": 0, "value": 0 }],
  "wires": [{ "id": 7, "from": 1, "to": 3, "pin": 0 }]
}
```

`value` is saved too, so a latch still remembers its bit after loading. `Circuit.fromJSON()` checks everything first, and a broken file leaves your board alone.

## Questions

**1. Open your stepSimulation function and walk me through two ticks of an SR-Latch using your actual variables. What would break in your code if you updated the wire values directly instead of using a second buffer?**

Load the SR latch preset. `NOR 1` is gate 3 and drives Q, `NOR 2` is gate 4 and drives not Q. At rest, `this.values` holds `3 → 0` and `4 → 1`. Now click S.

**Tick 1.** `readInputs()` collects what every gate sees before anything changes.
- `NOR 1` sees R = 0 and `NOR 2` = 1, so `nextValues` gets `3 → 0`.
- `NOR 2` sees `NOR 1` = 0 and S = 1, so `nextValues` gets `4 → 0`.

Then `this.values = nextValues`. Both gates are now 0, and Q is still off.

**Tick 2.**
- `NOR 1` sees R = 0 and `NOR 2` = 0, so it becomes **1**.
- `NOR 2` sees `NOR 1` = 0 and S = 1, so it stays 0.

Q is set. The LED reads the gate like everything else does, so it lights up on tick 3. Press pause and use **step** to see each of these on the board.

From here you can switch S off and nothing moves. `NOR 1` is now what keeps `NOR 2` at 0, and `NOR 2` at 0 is what keeps `NOR 1` at 1. That loop is the memory.

Without the second buffer it wouldn't crash, which is what makes it nasty. It would just depend on the order you placed the gates. In tick 1 `NOR 1` happens to be worked out first, so it would still see the old 1. Place `NOR 2` first instead, and `NOR 1` would see the new 0 and switch on a whole tick earlier. Same circuit, same wires, different timing.

There's one honest side effect. If both NORs hold the same value while S and R are off, they flip together forever, because neither gets to go first. You can see it by wiring a latch while paused and then pressing play. Pressing S or R fixes it, and the preset avoids it by starting with not Q = 1.

**2. When I delete a gate that has 3 wires attached, show me everything you clean up in your state and on the screen. Also, after I import a saved JSON file and place a new gate, how do you stop its ID from clashing with the imported ones?**

Wires go first, then the gate:

```js
for (const wire of this.wires.values()) {
  if (wire.from === id || wire.to === id) this.wires.delete(wire.id);
}
this.gates.delete(id);
this.values.delete(id);
```

Checking both `from` and `to` matters: an AND gate with two inputs and one output has wires on both sides. The last line is easy to forget, and without it the gate's old value would stay in memory for good.

On screen, `rebuildBoard()` empties `gateViews` and `wireViews` and draws again from what's left, so there's no separate list of shapes to keep tidy. It also clears the selection and closes the label box. The smaller board is auto-saved, and the one from before goes on the undo stack, so one Ctrl+Z brings back the gate and all three wires.

For ids, gates and wires share one counter, `nextId`. A fresh board starts at 1, which would be a disaster after an import that already has a gate 1. So the last thing `Circuit.fromJSON()` does is move the counter past everything in the file:

```js
circuit.nextId = Math.max(0, ...circuit.gates.keys(), ...circuit.wires.keys()) + 1;
```

If the highest id in the file is 12, your next gate is 13. And if someone edits the file by hand and repeats an id, the import is refused with a message and your current board stays as it was.
