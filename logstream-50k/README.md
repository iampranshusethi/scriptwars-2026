# LogStream 50K

50,000 logs plus 25 more every second, with never more than 60 rows on the page. **[Live](https://iampranshusethi.github.io/scriptwars-2026/logstream-50k/)**

![Live logs](screenshots/live.png)
![Searching with a level filter on](screenshots/search.png)

**[Watch the demo (30 s)](https://iampranshusethi.github.io/scriptwars-2026/logstream-50k/demo.mp4)**

Filter by level, search with highlights, jump between matches (`Enter` and `Shift+Enter`), pause the stream. Two extras: regex search, and a small chart of errors per second.

The brief mentions a starter `generator.js`, but I couldn't find one on the site, so the one here is my own. A few of its logs contain HTML on purpose, to show that log text is never treated as markup.

## How it works

- `logs` holds everything. `view` is the part that passes the level filter. `matches` holds positions in `view`.
- A spacer is as tall as all rows together (`view.length * 22px`), so the scrollbar is right.
- `getVisibleRange()` picks the rows on screen plus 4 extra on each side.
- New logs are added to those arrays, and everything is drawn at most once per frame.
- After 200,000 logs the oldest 20,000 are dropped, so memory stays flat.

## Questions

**1. Show me how you update .log-row elements on scroll. Are you reusing a fixed pool of nodes or re-rendering the visible slice, and how do you guarantee it never goes above 60 nodes even if I zoom out?**

A fixed pool. The nodes are created once, and scrolling only changes what's written in them. The line that does it is in `render()`:

```js
for (let index = start; index < end; index++) fillRow(pool[index % pool.length], view[index], index);
```

The `%` is the useful bit. With 40 nodes, log 100 always uses node 20, and so does log 140. So when you scroll down one row, 39 rows are already correct and `fillRow()` leaves their text alone. Only the node that fell off the top gets moved to the bottom and rewritten.

Zooming out is the sneaky one, because a small enough zoom makes the window thousands of pixels tall and it would happily show 200 rows. Two things stop that. In CSS the list can't grow past 50 rows, so beyond that you just see empty page under it. And in code:

```js
const count = Math.min(MAX_ROWS, Math.ceil(height / ROW) + 1 + OVERSCAN * 2);
```

On a 5120 x 4400 page it settles at 59. The "dom rows" number in the header is a real `querySelectorAll('.log-row').length`, not a calculated one, so you can watch it.

**2. While 25 new logs are coming in every second, how does your code know the difference between me scrolling up and your own auto-scroll? And how does "Next Match" figure out the exact scrollTop when a level filter is turned on?**

The browser fires the same `scroll` event for both, so the code remembers where it put the scrollbar:

```js
function scrollTo(top) {
  viewport.scrollTop = top;
  expectedTop = viewport.scrollTop;
}
```

When a `scroll` event arrives and `scrollTop` is where `expectedTop` says, that was auto-scroll. If it's anywhere else, that was you, and following stops unless you've landed at the bottom. It reads `scrollTop` back instead of trusting `top`, because the browser may round or limit the value.

Scrolling up with the wheel doesn't even wait for that. The `wheel` listener turns following off immediately, otherwise the next batch of logs could pull you back down before you'd moved.

For Next Match, the trick is what gets stored. `matches` doesn't hold positions in all 50,000 logs, it holds positions in `view`, the list after the level filter. If the third ERROR row is a match, it stores 2, whether that's log #31 or log #31,000. Every row is 22px, so the rest is one multiplication:

```js
scrollTo(matches[currentMatch] * ROW - viewport.clientHeight / 2 + ROW / 2);
```

The second half just puts the row in the middle of the screen instead of at the top edge. Switching a level on or off rebuilds `view` and `matches` together, so the positions can't go stale.
