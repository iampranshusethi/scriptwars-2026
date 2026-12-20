# GateCraft

Place logic gates, wire them up, and watch the signal move one tick at a time. **[Live](https://iampranshusethi.github.io/scriptwars-2026/gatecraft/)**

![An SR latch holding Q after S was switched off](screenshots/sr-latch.png)
![The half adder preset, 1 + 1](screenshots/half-adder.png)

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

**1. Walk through two ticks of an SR latch. What breaks if you update values directly?**

In the preset, `NOR 1` (gate 3) drives Q and `NOR 2` (gate 4) drives not Q. At rest `values` has 3 = 0 and 4 = 1. Click S, so S = 1 and R = 0:

| | NOR 1 reads | NOR 1 | NOR 2 reads | NOR 2 |
| --- | --- | --- | --- | --- |
| start | | 0 | | 1 |
| tick 1 | R = 0, NOR 2 = **1** | 0 | NOR 1 = 0, S = 1 | 0 |
| tick 2 | R = 0, NOR 2 = **0** | 1 | NOR 1 = 0, S = 1 | 0 |

In tick 1, NOR 1 still reads the old 1, because the new 0 is in `nextValues`. In tick 2 it reads 0 and Q turns on. The LED shows it one tick later. Switch S off and nothing changes: that's the memory.

If each gate wrote straight into `this.values`, gates later in the loop would read results from the same tick. The outcome would depend on the order you placed the gates, and the same circuit could behave differently if you built it in another order.

A side effect of updating everything at once: a latch you build yourself starts with both NORs at 0, so they flip together until you press S or R. The preset starts with not Q = 1 to avoid that.

**2. What gets cleaned up when I delete a gate with 3 wires? How do ids not clash after an import?**

`circuit.removeGate(id)` deletes every wire where `from` or `to` is that gate, then the gate, then its entry in `values`. After that `rebuildBoard()` empties `gateViews` and `wireViews` and redraws from what's left, so no SVG stays behind. The selection is cleared, and the old state goes on the undo stack, so one undo brings back the gate and all 3 wires.

Gates and wires share one counter, `nextId`. After an import, `Circuit.fromJSON()` sets it to the highest id in the file plus 1:

```js
circuit.nextId = Math.max(0, ...circuit.gates.keys(), ...circuit.wires.keys()) + 1;
```

A file with repeated ids is refused.
