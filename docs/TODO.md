# To-do

## Now: the paper prints by itself every morning

0. [ ] **Apply the database migration:** `npx supabase db push` (followed stories known by id). It drops follows saved by headline, so follow those stories again. Following fails until it's applied
1. [ ] **Deploy to Vercel:**
   - [ ] Add every variable from `.env.example` on Vercel, with `ANTHROPIC_API_KEY` (and without `USE_CLAUDE_CODE`). None are set there yet (2026-11-18)
   - [ ] Set monthly spending limits with Anthropic and the picture provider (OpenAI or Google)
   - [ ] Deploy, then add the Vercel URL in Supabase (Authentication → URL Configuration) and in Google Cloud (OAuth origins and redirect URIs)
2. [ ] **Check the first deployed edition:** the PDF renders on Vercel (`@sparticuz/chromium` is untried there), the fonts are right, each step finishes within Vercel's time limit, and what it cost on the API
3. [ ] **Point the printer box at Vercel:** in the deployed app, make a new printer key and run its command on the Pi
4. [ ] Watch the first few mornings
   - [ ] Repeats: does a story from an earlier paper come back only with real news, shorter, with `continues` set? Is anything important missing?

## Speed

- [ ] **Time one edition before and after the faster-editions change** (owner-approved, on the API): one edition on `main` and one on this branch, with the same settings, comparing each step's "finished in" line and the whole edition's time in the log. Expected: a few seconds now, ~10 to 30 seconds once the illustration is a fetched photo (see [the design](superpowers/specs/2026-11-30-faster-editions-design.md))
- [ ] **Measure research's slowest sections** from the logs of a week of editions: each "Research: <section>" call's `ms`, `turns` and `stopReason` (`pause_turn`). Is one section (Your Desk with 4 or 5 followed stories?) always last, and how often does a section pause or retry? Only then consider anything for it

## Quality

- [ ] Check the character estimates in `lib/edition/space.ts` against new editions (measured by drawing every layout with stories of typical length; see DECISIONS), using the empty space saved in each edition's fit (under the stories, before fillers, since 2026-11-28), and the puzzle heights
- [ ] Check what an edition really costs: local editions logged about $1.43 of Claude calls each (Nov 21 to 28: research ~$0.60, writing ~$0.55, fitting ~$0.25), before pictures. The demo-day poster says under 50¢
- [ ] Compare the first editions with 9pt story text and in-depth research notes with the November 9 edition: are the stories long enough to read like a real newspaper, and is 9pt comfortable on paper?
- [ ] After a week of editions: how often the fitting pass runs ("Rewriting to fit" in the log), whether its rewrites hit their lengths, how much space is still empty, and how often timelines and pull quotes fit
- [ ] Measure an edition's real cost on the API (not `USE_CLAUDE_CODE`, whose cost is Claude Code's own estimate) with research on Sonnet, and with each writing model
- [ ] Add the pictures' cost to each edition's cost
- [ ] Compare editions at different costs ($0.10, $0.50, $1) to see how quality changes

## Later

- [ ] Send logs to a log service through OpenTelemetry, so they're kept on Vercel
- [ ] Editions page: a front-page thumbnail for each edition
- [ ] Email the reader when a paper fails or is skipped (needs an email provider)
- [ ] Tell readers in Customize when automatic papers aren't available to them (not in `ALLOWED_EMAILS`)
- [ ] Printer box: pairing with a code instead of a key; printing a paper made with Generate; telling the reader when a paper was skipped
- [ ] Try the Mac printer box and `DOUBLE_SIDED` on real printers (written, untested)
- [ ] Sudoku difficulty as a setting
- [ ] Feedback on stories that shapes future editions
- [ ] Paper page on phones: scale the pages down to the screen width (they are print-sized, so a phone scrolls sideways)
- [ ] Make a real edition with followed stories and check Your Desk: are the updates right, do they fit its spot, and does the "no news" line read well?
- [ ] Saved pages from before Your Desk don't have it: the owner and testers drag it in, or use Default pages

## Ideas from traditional newspapers

- [ ] Horoscope (the reader picks their sign)
- [ ] Your sports teams: scores and schedule
- [ ] Markets snapshot, or your own watchlist
- [ ] Today's agenda from Google Calendar (the same connection as birthdays)
- [ ] Google Photos: an "N years ago today" photo
- [ ] Cryptoquote, recipe card, book or film pick, kids' corner
