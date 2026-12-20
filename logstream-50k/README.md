# LogStream 50K

50,000 logs plus 25 more every second, with never more than 60 rows on the page. **[Live](https://iampranshusethi.github.io/scriptwars-2026/logstream-50k/)**

![Live logs](screenshots/live.png)
![Searching with a level filter on](screenshots/search.png)

Filter by level, search with highlights, jump between matches (`Enter` and `Shift+Enter`), pause the stream. Two extras: regex search, and a small chart of errors per second.

The brief mentions a starter `generator.js`, but I couldn't find one on the site, so the one here is my own. A few of its logs contain HTML on purpose, to show that log text is never treated as markup.

## How it works

- `logs` holds everything. `view` is the part that passes the level filter. `matches` holds positions in `view`.
- A spacer is as tall as all rows together (`view.length * 22px`), so the scrollbar is right.
- `getVisibleRange()` picks the rows on screen plus 4 extra on each side.
- New logs are added to those arrays, and everything is drawn at most once per frame.
- After 200,000 logs the oldest 20,000 are dropped, so memory stays flat.

## Questions

**1. Do you reuse nodes or re-render on scroll? How does it stay under 60, even zoomed out?**

It reuses a fixed pool. `render()` gives the log at position `index` the node `pool[index % pool.length]`. Scrolling down one row therefore changes one node, and `fillRow()` skips any row that already shows the right log.

Two things keep it under 60:

- The list is never taller than 50 rows (`max-height` in CSS), so zooming out adds empty space, not rows.
- `getVisibleRange()` also caps the count with `Math.min(MAX_ROWS, ...)`.

In my test on a 5120x4400 page it used 59.

**2. How do you tell my scrolling from your auto-scroll? How does Next Match find the right `scrollTop` with a filter on?**

Every time the code scrolls, `scrollTo()` saves the result in `expectedTop`. In the `scroll` event, if `scrollTop` matches `expectedTop`, it was the code. If not, it was you, and `setPinned()` turns auto-scroll off unless you're at the bottom. Scrolling up with the wheel turns it off straight away.

`matches` stores positions in `view`, the filtered list, not in `logs`. All rows are 22px high, so `goToMatch()` can work it out directly:

```js
scrollTo(matches[currentMatch] * ROW - viewport.clientHeight / 2 + ROW / 2);
```

That puts the row in the middle. Changing the filter rebuilds `view` and `matches` together, so the positions stay correct.
