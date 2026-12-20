'use strict';

const TYPES = {
  AND: { inputs: 2, output: true, evaluate: ([a, b]) => a & b },
  OR: { inputs: 2, output: true, evaluate: ([a, b]) => a | b },
  XOR: { inputs: 2, output: true, evaluate: ([a, b]) => a ^ b },
  NOT: { inputs: 1, output: true, evaluate: ([a]) => a ^ 1 },
  NAND: { inputs: 2, output: true, evaluate: ([a, b]) => (a & b) ^ 1 },
  NOR: { inputs: 2, output: true, evaluate: ([a, b]) => (a | b) ^ 1 },
  INPUT: { inputs: 0, output: true, evaluate: (_, gate) => gate.on },
  CLOCK: { inputs: 0, output: true, evaluate: (_, gate, tick) => Math.floor(tick / 4) % 2 },
  LED: { inputs: 1, output: false, evaluate: ([a]) => a },
};

const GRID = { columns: 60, rows: 34, width: 4, height: 3 };
const FORMAT = 'gatecraft/1';

class Circuit {
  gates = new Map();
  wires = new Map();
  values = new Map();
  tick = 0;
  nextId = 1;

  addGate(type, column, row) {
    if (!this.isFree(column, row)) return null;
    const gate = { id: this.nextId++, type, column, row, label: '' };
    if (type === 'INPUT') gate.on = 0;
    this.gates.set(gate.id, gate);
    this.values.set(gate.id, 0);
    return gate;
  }

  isFree(column, row, ignoreId = null) {
    if (column < 0 || row < 0 || column + GRID.width > GRID.columns || row + GRID.height > GRID.rows) return false;
    for (const gate of this.gates.values()) {
      if (gate.id === ignoreId) continue;
      if (Math.abs(gate.column - column) < GRID.width && Math.abs(gate.row - row) < GRID.height) return false;
    }
    return true;
  }

  connect(from, to, pin) {
    const source = this.gates.get(from);
    const target = this.gates.get(to);
    if (!source || !target || !TYPES[source.type].output || pin >= TYPES[target.type].inputs) return null;
    for (const wire of this.wires.values()) {
      if (wire.to === to && wire.pin === pin) this.wires.delete(wire.id);
    }
    const wire = { id: this.nextId++, from, to, pin };
    this.wires.set(wire.id, wire);
    return wire;
  }

  removeGate(id) {
    for (const wire of this.wires.values()) {
      if (wire.from === id || wire.to === id) this.wires.delete(wire.id);
    }
    this.gates.delete(id);
    this.values.delete(id);
  }

  setInput(id, on) {
    this.gates.get(id).on = on;
    this.values.set(id, on);
  }

  readInputs() {
    const inputs = new Map();
    for (const gate of this.gates.values()) inputs.set(gate.id, Array(TYPES[gate.type].inputs).fill(0));
    for (const wire of this.wires.values()) inputs.get(wire.to)[wire.pin] = this.values.get(wire.from);
    return inputs;
  }

  stepSimulation() {
    const inputs = this.readInputs();
    const nextValues = new Map();
    this.tick++;
    for (const gate of this.gates.values()) {
      nextValues.set(gate.id, TYPES[gate.type].evaluate(inputs.get(gate.id), gate, this.tick));
    }
    this.values = nextValues;
  }

  toJSON() {
    return {
      format: FORMAT,
      tick: this.tick,
      gates: [...this.gates.values()].map((gate) => ({ ...gate, value: this.values.get(gate.id) })),
      wires: [...this.wires.values()],
    };
  }

  static fromJSON(data) {
    const fail = (reason) => {
      throw new Error(reason);
    };
    const isId = (value) => Number.isSafeInteger(value) && value > 0;
    if (data?.format !== FORMAT || !Array.isArray(data.gates) || !Array.isArray(data.wires)) {
      fail('this is not a GateCraft file');
    }

    const circuit = new Circuit();
    for (const { id, type, column, row, label, on, value } of data.gates) {
      if (!isId(id) || circuit.gates.has(id)) fail('a gate has a missing or repeated id');
      if (!Object.hasOwn(TYPES, type)) fail(`unknown part "${type}"`);
      if (!Number.isInteger(column) || !Number.isInteger(row) || !circuit.isFree(column, row)) {
        fail(`gate ${id} is off the board or on top of another one`);
      }
      const gate = { id, type, column, row, label: String(label ?? '').slice(0, 10) };
      if (type === 'INPUT') gate.on = on ? 1 : 0;
      circuit.gates.set(id, gate);
      circuit.values.set(id, value ? 1 : 0);
    }

    const usedPins = new Set();
    for (const { id, from, to, pin } of data.wires) {
      const source = circuit.gates.get(from);
      const target = circuit.gates.get(to);
      if (!isId(id) || circuit.wires.has(id) || circuit.gates.has(id)) fail('a wire has a missing or repeated id');
      if (!source || !target || !TYPES[source.type].output) fail(`wire ${id} is not attached to two gates`);
      if (!Number.isInteger(pin) || pin < 0 || pin >= TYPES[target.type].inputs || usedPins.has(`${to}:${pin}`)) {
        fail(`wire ${id} goes to a pin it can't use`);
      }
      usedPins.add(`${to}:${pin}`);
      circuit.wires.set(id, { id, from, to, pin });
    }

    circuit.tick = Number.isSafeInteger(data.tick) && data.tick >= 0 ? data.tick : 0;
    circuit.nextId = Math.max(0, ...circuit.gates.keys(), ...circuit.wires.keys()) + 1;
    return circuit;
  }
}

function buildPreset(parts, links) {
  const circuit = new Circuit();
  const byName = {};
  for (const [name, type, column, row, label = '', value = 0] of parts) {
    const gate = circuit.addGate(type, column, row);
    gate.label = label;
    circuit.values.set(gate.id, value);
    byName[name] = gate.id;
  }
  for (const [from, to, pin] of links) circuit.connect(byName[from], byName[to], pin);
  return circuit;
}

const PRESETS = {
  latch: () =>
    buildPreset(
      [
        ['r', 'INPUT', 14, 8, 'R'],
        ['s', 'INPUT', 14, 21, 'S'],
        ['q', 'NOR', 27, 9, 'NOR 1', 0],
        ['nq', 'NOR', 27, 20, 'NOR 2', 1],
        ['ledQ', 'LED', 41, 9, 'Q', 0],
        ['ledNq', 'LED', 41, 20, 'not Q', 1],
      ],
      [
        ['r', 'q', 0],
        ['nq', 'q', 1],
        ['q', 'nq', 0],
        ['s', 'nq', 1],
        ['q', 'ledQ', 0],
        ['nq', 'ledNq', 0],
      ],
    ),
  adder: () =>
    buildPreset(
      [
        ['a', 'INPUT', 14, 8, 'A'],
        ['b', 'INPUT', 14, 20, 'B'],
        ['xor', 'XOR', 28, 8],
        ['and', 'AND', 28, 20],
        ['sum', 'LED', 42, 8, 'sum'],
        ['carry', 'LED', 42, 20, 'carry'],
      ],
      [
        ['a', 'xor', 0],
        ['b', 'xor', 1],
        ['a', 'and', 0],
        ['b', 'and', 1],
        ['xor', 'sum', 0],
        ['and', 'carry', 0],
      ],
    ),
  oscillator: () =>
    buildPreset(
      [
        ['enable', 'INPUT', 9, 11, 'enable'],
        ['nand', 'NAND', 20, 12, '', 1],
        ['slow1', 'AND', 30, 12, '', 1],
        ['slow2', 'AND', 40, 12, '', 1],
        ['led', 'LED', 50, 12, 'out', 1],
      ],
      [
        ['enable', 'nand', 0],
        ['slow2', 'nand', 1],
        ['nand', 'slow1', 0],
        ['nand', 'slow1', 1],
        ['slow1', 'slow2', 0],
        ['slow1', 'slow2', 1],
        ['slow2', 'led', 0],
      ],
    ),
};
