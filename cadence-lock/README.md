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

**1. If I type 5 letters, hit Backspace twice, then hold Shift for a capital, how do the timestamps stay in sync with the text?**

There is only one array. Each item in `strokes` is `{ char, at, resumed }`, and the input's value is rebuilt from it in `syncInput()`, so text and timing can't go out of step.

In the `keydown` handler:

- 5 letters: 5 items.
- Backspace twice: `strokes.pop()` runs twice, so each character leaves together with its timestamp. 3 items.
- Holding Shift: its `event.key` is `"Shift"`, which is longer than one character, so the handler returns before touching the array.
- The capital letter: pushed as the 4th item, marked `resumed: true`.

That mark matters because the gap after a Backspace is the time spent fixing a typo, not rhythm. `getIntervals()` turns it into `null` and it's left out of the score. If fewer than 70% of the gaps are clean, the attempt isn't judged at all, so you can't dodge the check by pressing Backspace all the time.

**2. The saved gap is 200ms and I type it in 300ms. What's the score, and what does the slider change?**

```js
const error = Math.abs(actual - expected) / Math.max(expected, FLOOR_MS);
return Math.max(0, 100 * (1 - error));
```

`|300 - 200| / 200 = 0.5`, so that gap scores exactly **50**.

The slider doesn't change that number. It moves the pass mark: `requiredScore()` is `100 - tolerance`. At the default 20% the whole attempt needs an average of 80. Drag it to 50% and an average of 50 is enough.

(In "rhythm only" mode the 300ms is scaled first, so the score depends on how fast the rest was typed.)
