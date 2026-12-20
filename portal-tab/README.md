# PortalTab

One ball, two browser windows, and a portal between them. **[Live](https://iampranshusethi.github.io/scriptwars-2026/portal-tab/)**

![The ball halfway between two windows](screenshots/handoff.png)

**[Watch the demo (24 s)](https://iampranshusethi.github.io/scriptwars-2026/portal-tab/demo.mp4)**

## Try it

1. Open the page and click **open second window**, or open the same link in a second window yourself.
2. Put the windows side by side. They don't have to line up exactly.
3. The touching edges glow. Drag the ball and let go to throw it through.

Use two windows, not two tabs: a hidden tab doesn't animate. If the ball gets lost, **spawn ball here** brings it back. Windows stacked above each other work too.

## How it works

- Each window sends its position and size over `BroadcastChannel` every 200ms.
- `findPortals()` compares them. If two edges are close and overlap, the shared part becomes a portal. The rest of the edge is still a wall.
- A window that closes says `bye`. If it crashes, the others drop it after 1.3 seconds and the edge turns solid.
- Motion uses `requestAnimationFrame` and delta time.

## Questions

**1. What exact values are you sending over BroadcastChannel when the ball crosses over? If Window B is placed slightly lower than Window A, where do you adjust the ball's y position so it lines up?**

This is the whole message, from `handOff()`:

```js
{
  type: 'handoff',
  from, to,          // window ids
  handoffId,         // so it's only accepted once
  sentAt,            // so a late one is ignored
  side: 'right',     // the edge it left through
  beyond: 4.2,       // how far past the edge it already is
  along: 400,        // its height on the screen
  vx: 700, vy: 60
}
```

The important one is `along`. It's not the ball's y in Window A, because that number means nothing to Window B. It's the height on your actual monitor: `me.y + ball.y`.

Window B subtracts its own position in `enter()`:

```js
y: clamp(along - me.y, RADIUS, me.height - RADIUS)
```

Say A's page starts 100px down your screen, B's starts at 160, and the ball leaves A at y = 300. A sends 400, B works out 400 - 160 = 240. Different numbers, same spot on your monitor. Velocity goes across untouched, so the angle doesn't change either.

The awkward part is knowing where the page starts, since the tabs and address bar take up space and browsers don't tell you how much. `windowBounds()` starts with an estimate. The first time your mouse moves over the page, `calibrate()` replaces it with the exact value, because `event.screenY - event.clientY` is precisely that offset.

**2. Walk me through the exact frame where the ball hits the portal edge. How do you stop the first window from sending multiple handoff messages and spawning duplicate balls?**

By the time the message goes out, the first window no longer has a ball.

In that frame, `moveBall()` moves the ball, sees its centre is past the right edge, finds an open portal at that height and calls `handOff()`. These lines run in this order:

```js
outgoing = { message, ball, startedAt: performance.now() };
ball = null;
trail = [];
send(message);
```

Then `moveBall()` returns. On the next frame `loop()` checks `if (ball && !grab)`, finds nothing, and there's nothing left to send twice.

Window B keeps the last 50 `handoffId`s it accepted, so a repeat is ignored. It creates the ball and answers with `ack`.

The harder case is Window B freezing at that exact moment. The first window kept a copy in `outgoing`, and if there's no `ack` within 450ms it takes the ball back and bounces it. But then B could wake up late and create a second one, so B refuses any handoff older than 350ms. That 100ms difference is what keeps it to one ball.

One visual detail: while the ball is halfway over the edge, the window that has it sends small `ghost` messages so the other window can draw the half sticking out on its side. A ghost is only a picture. It has no physics and disappears after 60ms.
