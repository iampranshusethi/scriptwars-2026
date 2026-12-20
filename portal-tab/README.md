# PortalTab

One ball, two browser windows, and a portal between them. **[Live](https://iampranshusethi.github.io/scriptwars-2026/portal-tab/)**

![The ball halfway between two windows](screenshots/handoff.png)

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

**1. What do you send when the ball crosses? If Window B sits lower than Window A, where do you fix the ball's y?**

`handOff()` sends:

```js
{ type: 'handoff', from, to, handoffId, sentAt, side, beyond, along, vx, vy }
```

`beyond` is how many pixels the ball is past the edge. `along` is its height on the **screen**, not in the window: `me.y + ball.y`.

The receiving window turns that back into its own coordinates in `enter()`: `along - me.y`. Say Window A starts at y = 100, Window B at y = 160, and the ball leaves A at 300. It sends 400, and B places it at 240, the same height on your screen.

The browser doesn't say exactly where the page starts inside the window, so `windowBounds()` estimates it. Once you move the mouse over the page, `calibrate()` gets the exact offset from `event.screenY - event.clientY`.

**2. What happens on the frame the ball hits the portal? How do you avoid duplicate balls?**

1. `moveBall()` moves the ball and sees that its centre has passed the edge, inside a portal, while moving outwards.
2. It calls `handOff()`, which sets `ball = null` before sending the message, and `moveBall()` returns. From the next frame on there is no ball to move, so a second message can't be sent.
3. The other window checks `acceptedHandoffs`, so the same `handoffId` is never used twice, then creates the ball and replies with `ack`.
4. With no `ack` in 450ms, the first window takes the ball back and bounces it. The receiver ignores handoffs older than 350ms, so both can't end up with one.

While the ball is partly over the edge, small `ghost` messages let the other window draw its half.
