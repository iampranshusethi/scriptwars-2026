# CadenceLock

Unlocks with how you type, not just what you type. **[Live](https://iampranshusethi.github.io/scriptwars-2026/cadence-lock/)**

![Unlocked](screenshots/unlocked.png)
![Denied](screenshots/denied.png)

Type a passphrase three times to save your rhythm, then try to unlock it. The bars show the gap before each key: dashed is expected, solid is you. Two extras: a "rhythm only" mode that ignores overall speed, and a log of the last 5 attempts.

The passphrase itself is never stored, only a salted SHA-256 hash and the average gaps. This is a demo of the idea, not real security.

## How the score works

1. `getIntervals()` turns key timestamps (`performance.now()`) into gaps.
2. `buildProfile()` averages each gap over the three repetitions.
3. `scoreGap()` gives each gap 0 to 100, depending on how far off it is compared with the expected gap.
4. The similarity is the average of those scores. It unlocks if that reaches `100 - tolerance`.

In "rhythm only" mode, your gaps are first scaled so your average speed matches the profile's.

## Questions

**1. If I type 5 letters, hit Backspace twice, and then hold Shift for a capital letter, how does your keydown handler keep the timestamps synced with the actual text?**

By not keeping two things that need syncing. There's no text in one place and timestamps in another, just one array called `strokes`, where every character carries its own time:

```js
strokes.push({ char: event.key, at: performance.now(), resumed: afterBackspace });
```

The input box is only a display. `syncInput()` rewrites it from `strokes` after every key.

So for your example: five letters give five entries. Each Backspace runs `strokes.pop()`, which takes the letter and its time out together, leaving three. Holding Shift does nothing, however long you hold it, because its `event.key` is the word `"Shift"` and the handler ignores anything longer than one character. Then the capital goes in as the fourth entry.

There's one catch. The gap before that capital isn't rhythm, it's you noticing a typo. That's what `resumed` is for: `getIntervals()` turns that gap into `null`, and the score skips it. And since that would let someone cheat by pressing Backspace after every letter, an attempt with less than 70% clean gaps isn't scored at all.

**2. If the saved gap between two keys is 200ms and I type it in 300ms, what exact score does your code give me, and what changes when I drag the tolerance slider?**

Exactly 50.

```js
const error = Math.abs(actual - expected) / Math.max(expected, FLOOR_MS);
return Math.max(0, 100 * (1 - error));
```

You were 100ms off on a 200ms gap, so the error is 0.5 and half the points are gone. At 400ms or slower you'd get 0. `FLOOR_MS` is 60, so on very quick key pairs a few milliseconds don't wreck the score.

The slider never touches that 50. It only moves the pass mark for the whole attempt, `100 - tolerance`. At the default 20% your gaps have to average 80. Drag it to 50% and the same typing might get in.

The default used to be 35%, until typing every key at one flat speed scored 75.5% and got in. That's why it's 20% now.

(All of this is for "exact milliseconds" mode. In "rhythm only", your gaps are scaled to the saved speed first, so a 300ms gap can still score full marks if you typed everything 1.5 times slower.)
