# Faster editions: design

## Intent

An edition takes 3 to 4 minutes. Make it faster **without changing its quality**: the same models, effort, prompts,
web searches and output schemas, and the same paper for the reader. Only the order of the work changes, so that work
that doesn't depend on other work stops waiting for it. The reader sees the same stages.

## Where the time goes today

Estimated from the calls' shapes and DECISIONS.md ("research about 80 seconds", "writing about 80 seconds"). The logs
of a real edition will give exact numbers (see TODO.md).

| Step | Time | What drives it |
|---|---|---|
| Stage check, reader's history | ~0.5 s | Three queries |
| Forecast ∥ research | **~80 s** | The slowest section: Sonnet 5.5, up to 3 searches each (Your Desk up to 5). A failed section is retried after it fails, adding ~60 to 80 s |
| Stories ∥ extras | **~35 to 80 s** | The stories call: 4 to 6 thousand output tokens and thinking (Haiku ~35 s, Opus ~70 s). Extras (Sonnet) ~30 s. If either fails, the step retries **both** |
| Pictures (illustration ∥ comic) | **~20 to 45 s** | The image model. The comic needs only the extras, but waits for the stories |
| Yesterday's puzzles, then birthdays | ~1 to 2 s | Two quick steps, one after the other |
| Fit | ~3 to 5 s, **+15 to 40 s** some days | Chromium, then a rewrite call when sections don't fit |
| Layout | ~4 to 7 s | Chromium, the PDF, three uploads |

The workflow's own overhead is about 0.1 s per step (the Workflow SDK's benchmarks). About 85% of the time is
model calls that only a quality trade could shorten. What can be won is the picture time, which today sits whole on
the critical path.

## The changes

1. **Load yesterday's puzzles and the birthdays during research**, in the same `Promise.all` as the forecast.
   Saves ~1 to 2 s.
2. **Write the stories and the extras in their own steps**, still at the same time. Each keeps `maxRetries = 1`,
   so a failed extras call no longer pays for the stories call again (and the reverse). It may still wait for the
   steps running beside it before it retries.
3. **Draw the comic as soon as the extras are written**, while the stories are still being written, and fit the
   stories while the comic is drawn. The illustration still comes before the fit (see "Checked" below).

```
reader ─┬─ forecast, yesterday, birthdays ─────────────────────────┐
        └─ research ─┬─ stories ─┬─ illustration ─ fit ─────────────┴─ layout
                     └─ extras ──┴─ comic ──────────────────────────┘
```

Expected: a few seconds less per edition while the illustration is still drawn, since it waits for the stories and
the fit waits for it. Once the citations branch replaces it with a fetched photo (a few seconds), the comic is off the
critical path entirely: ~10 s less with Haiku writing, ~30 s with Opus or on days the fitting pass rewrites.

Stop still works the same way: the stage check runs before each costly stage, as now (research, writing, the
illustration, the fit). The comic no longer starts after the "Drawing the pictures" check, so the extras check again
before it, and the stories wait for that check, so the two never save the stage out of order. The stages shown to the
reader don't change.

Accepted trade-off: the comic can now be paid for and thrown away when the stories call fails, or the reader presses
Stop while the stories are written. That's one picture, a few cents, and only on a failure or a Stop.

## Checked: the fit doesn't depend on the comic, but does on the illustration

`fitStories` measures story sections (their font size and the space left under them). Measured with no paid calls:
`measureLayout` on stub papers (paper.json on Letter, plus a strip comic on A4 and a tall comic on Letter), with
sections written too long and too short, and the pictures absent or present (OpenAI's and Google's shapes).

- **The comic never changes the story sections**: the same font sizes and space with the comic drawn, as words, or in
  any shape. Its spot is a fixed grid cell.
- **The illustration does, slightly**: its placeholder (dashed border, caption) leaves 0.04 inches less space under the
  front page's stories than a drawn picture (1.35 vs 1.39). That can change what the fitting pass asks for.

So the fit waits for the illustration, and not for the comic.

## Rejected

- **Writing each section's stories in its own call.** Breaks the rules that need the whole paper: no story told
  twice, the Opinion editorial about another section's story, Your Desk's "runs there", and consistent terms. A
  planning call to keep them would move editorial choices away from the editor and add a call in front of it. The
  notes would be sent once per section. With Haiku writing, the stories call is no longer the slowest anyway.
- **Starting the illustration from a streamed stories reply:** the citations branch removes the drawn illustration.
- **Prompt caching of shared prefixes:** research prompts share none, and the stories and extras calls use different
  models and run at the same time. The rewrite could reuse the stories' cache only if the notes moved to the front of
  the main prompt, for 1 to 3 s on some days.
- **One Chromium for fit and layout, or one step for both:** ~1 s, a browser kept alive between steps, and a retried
  upload would pay for the rewrite again.
- **Reusing the fit's measurement in the layout:** the fit is now measured before the comic is drawn.
- **`waitUntil: "load"` instead of `"networkidle"`:** ~1 s, but a page could print in a fallback font.
- **Fast mode** (`speed: "fast"`, Opus only): the same model with faster output, at twice the price. It trades money,
  not quality, and Haiku is becoming the default writer. The owner's call, later.
- **Skipping slow sections, fewer searches, lower effort, smaller models:** they trade quality.
- **Duplicate research calls for slow sections:** they cost money; measure the slowest sections first.
- **Fewer stage checks or fewer steps:** ~1 s, and Stop and resuming would suffer.

## How to verify

- `npm run check` and `npm test` at every commit.
- The fit check above (`measureLayout`, no paid calls).
- One owner-approved edition before and after, comparing the "finished in" lines of each step in the log.
