# Citations and Sources List Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- Every news story ends with a slim linked line, `Sources • Forbes • NYT`.
- Research searches only the reader's enabled sources, which they edit in Customize.
- The front-page picture is a credited photo from a cited article, not a generated illustration.

**Architecture:**
- `lib/sources.ts` holds the vetted catalog, domain normalization, `safeUrl` and `cleanSources`.
- `Settings.sources` replaces the old free-text trusted and blocked lists. Research passes the enabled domains to `web_search`'s `allowed_domains`.
- `write()` cleans every story's sources against that list, and the renderer only ever links through `safeUrl`.
- `lib/extras/photo.ts` fetches `og:image` from a story's cleaned source pages, with SSRF guards.

**Tech Stack:** Next.js 16, React 19 server components, zod 4, `@anthropic-ai/sdk` (`web_search_20260209`), Chromium layout through playwright-core, `node:test` via `tsx --test`.

**Spec:** `docs/superpowers/specs/2026-11-30-citations-design.md`. Read it first; it holds the reasons and every builder's call.

## Global Constraints

- CLAUDE.md: short and sweet, no speculative abstractions, reuse helpers, record decisions in `docs/DECISIONS.md`, keep `docs/OPEN_QUESTIONS.md` and `docs/TODO.md` current.
- AGENTS.md: this Next.js has breaking changes. Read `node_modules/next/dist/docs/` before writing Next-specific code.
- Commits are authored by `Keerthan <keerthanss@proton.me>` (already set in git config). No `Co-Authored-By` trailer. **Exactly 4 commits**, one per task. Don't push.
- `Source = { name: string (1–40, trimmed), domain: string, on: boolean, custom?: true }`. `Settings.sources`: 1 to 64 entries, at least one `on`, unique domains, `.default(CATALOG)`. Not in `paper.json`.
- `allowed_domains` takes 1 to 64 plain hostnames, and subdomains are covered.
- The citation line renders exactly as `Sources • <a>Name</a> • <a>Name</a>`, with each link `target="_blank" rel="noopener noreferrer"`. It keeps today's font size, margin and italic.
- UI copy, verbatim:
  - under the Sources heading: "The editor only searches these sites, and every story links to what it used."
  - the local news hint: "Have a Local News section? Add your local paper."
  - the error: "Keep at least one source on."
  - the per-section hint: "Only sites in your Sources list are searched."
  - the custom tag: "added by you"
- Photo caption: "Photo: <source name>".
- `npm run check` and `npm test` must pass at every commit.

## Review Focus

1. **A model-written source URL like `javascript:alert(1)`, `data:…` or a relative path,** in a new or an old edition. It must never become an `href`. Test: `safeUrl` (Task 1), and the render check (Task 3).
2. **Saved settings with an invalid `sources` field** (a bad domain, none on, 65 entries). Only `sources` resets to the catalog, and the name, location and pages survive. Test: `settingsOrDefaults` (Task 1).
3. **A reader types a domain as a URL** (`https://www.NYTimes.com/section/world`). It's normalized to `nytimes.com`, and a duplicate is refused. Test: `normalizeDomain` (Task 1).
4. **An og:image URL or a redirect pointing at a private address** (`https://127.0.0.1/…`, `http://…`, `https://localhost/…`). It's refused. Test: `photo.ts` (Task 4).
5. **A story whose every citation is off-list.** It prints with no sources line and isn't dropped. Test: `cleanSources` returns `[]` (Task 1), and the renderer prints no `.sources` element for an empty list (Task 3).

---

### Task 1: The sources catalog and the settings field

**Files:**
- Create: `lib/sources.ts`
- Create: `lib/sources.test.ts`
- Modify: `lib/settings.ts` (add `sources`; remove `trustedSources` and `blockedSources`; per-field fallback in `settingsOrDefaults`)
- Modify: `paper.json` (remove `trustedSources` and `blockedSources`)
- Modify: `app/customize/customizer.tsx` (remove the two textareas and their state, `trusted`, `blocked` and `lines(...)`, so tsc passes; the new list arrives in Task 3)
- Modify: `lib/edition/editor.ts` (remove the two trusted and blocked lines from `preferences()`)
- Add: `docs/superpowers/specs/2026-11-30-citations-design.md`, `docs/superpowers/plans/2026-11-30-citations.md` (already in the worktree)

**Interfaces (Produces):**
- `Source` (zod schema and type), exported from `lib/sources.ts`.
- `CATALOG: Source[]`, the about-26 outlets listed in the spec, all `on: true`. `name` is the short citation name.
- `normalizeDomain(input: string): string | null`. Lower case; strip the scheme, path, query, port and leading `www.`. Returns `null` unless it matches `^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$`.
- `safeUrl(url: string): string | null`. The URL's `href` if `new URL(url)` parses with protocol `http:` or `https:`, else `null`.
- `cleanSources(sources: { name: string; url: string }[], list: Source[]): { name: string; url: string }[]`. Keeps safe URLs whose hostname equals, or ends with `.` plus, an `on` source's domain. Renames each to that source's `name`, and keeps one entry per outlet (the first wins).
- `enabledDomains(list: Source[]): string[]`.

- [ ] **Step 1: Write failing tests** in `lib/sources.test.ts`:
  - `normalizeDomain`:
    - `"https://www.NYTimes.com/section/world?x=1"` gives `"nytimes.com"`
    - `"bbc.co.uk"` gives `"bbc.co.uk"`
    - `"localhost"`, `"127.0.0.1"`, `"not a site"` and `""` give `null`
  - `safeUrl`:
    - `"https://apnews.com/a"` is kept
    - `"javascript:alert(1)"`, `"data:text/html,x"`, `"/relative"` and `"ftp://x.com/a"` give `null`
  - `cleanSources` with the list `[{name:"NYT",domain:"nytimes.com",on:true},{name:"FT",domain:"ft.com",on:false}]`:
    - `{name:"New York Times",url:"https://www.nytimes.com/a"}` becomes `{name:"NYT",url:"https://www.nytimes.com/a"}`
    - a second NYT URL is dropped
    - `https://ft.com/x` (off) is dropped
    - `https://evilnytimes.com/x` is dropped
    - `javascript:` is dropped
    - all off-list gives `[]`
  - `CATALOG`: has fewer than 40 entries, every domain passes `normalizeDomain` unchanged, and every domain is unique.
  - `settingsOrDefaults`:
    - `{...defaults, trustedSources:["x"], blockedSources:[]}` with no `sources` gives `sources` deep-equal to `CATALOG` and no `trustedSources` key
    - `{...defaults, name:"Mine", sources:[{name:"X",domain:"x.com",on:false}]}` (none on) gives `name === "Mine"` and `sources` equal to `CATALOG`
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** `lib/sources.ts`, the settings changes and `settingsOrDefaults`.
  - Refine `sources` in the schema: `.refine(l => l.some(s => s.on), "Keep at least one source on.")` and a unique-domains refine.
  - In `Source`, `domain` is `z.string().refine(d => normalizeDomain(d) === d)`.
  - `settingsOrDefaults`: try parsing as is; then `{ ...saved, sources: CATALOG }`; then the existing default-pages fallback, also with `sources: CATALOG`; then `Settings.parse(defaults)`.
- [ ] **Step 4:** Run `npm run check && npm test`. Expected: tsc exits 0, all tests pass.
- [ ] **Step 5: Commit.** `git add -A && git commit -m "Keep a list of trusted news sites in each reader's settings"`. The body says it replaces the free-text trusted and blocked lists, and adds the design and plan.

### Task 2: Research searches only the enabled sources, and the citations are cleaned

**Files:**
- Modify: `lib/edition/claude.ts` (`Options.domains?: string[]`. API path: `allowed_domains: domains` on the web search tool when it's given. Claude Code path: append `\nOnly use these sites: ${domains.join(", ")}.` to the prompt.)
- Modify: `lib/edition/editor.ts`:
  - `research` passes `domains: enabledDomains(settings.sources)` on every section's call, Your Desk included.
  - Its prompt adds a line naming the enabled outlets: `Search only these news sites: ${names}.`
  - `write` maps every story through `cleanSources(story.sources, settings.sources)` (with `mapStories`), before `withRoom`.
  - The stories prompt's sources rule adds: "List only sources whose URLs appear in the notes."

**Interfaces:** Consumes `enabledDomains` and `cleanSources` from Task 1.

- [ ] **Step 1:** Implement. Keep `ask`'s signature otherwise unchanged; `domains` is optional because only research searches.
- [ ] **Step 2:** Check that only this request changes. Add a temporary `console.log` of the request's `tools`, or read the code path, and confirm `allowed_domains` is a string array of at most 64. Don't make a paid call. Remove any temporary logging.
- [ ] **Step 3:** Run `npm run check && npm test`. Expected: tsc exits 0, all tests pass.
- [ ] **Step 4: Commit.** `git commit -m "Search only the reader's sources, and keep only citations from them"`

### Task 3: The linked citation line, and the sources list in Customize

**Files:**
- Modify: `lib/paper/newspaper.tsx` (the `.sources` paragraph in `Article`, around line 301)
- Modify: `lib/paper/css.ts`:
  - `.body .sources`: add `text-align: left; overflow-wrap: anywhere;`
  - `.sources a { color: inherit; text-decoration: none; }`
  - in css.ts's own `@media screen` block: `.sources a:hover { text-decoration: underline; }`
  - keep the `:not(:first-child, .sources)` rule matching
- Create: `app/customize/sources.tsx` (a client component: `SourcesList({ sources, onChange })`)
- Modify: `app/customize/customizer.tsx`:
  - holds `sources` in the settings state
  - renders `<SourcesList>` in "Writing & sources"
  - adds the sources rules to `problem` (none on → "Keep at least one source on."; more than 64 → "At most 64 sources.")
- Modify: `app/customize/page-builder.tsx` (the copy "Only sites in your Sources list are searched." beside "Preferred sources")

**Interfaces:** Consumes `Source`, `CATALOG`, `normalizeDomain` and `safeUrl` from Task 1.

- [ ] **Step 1: Write the citation line.**
  - `{s.sources.length > 0 && <p className="sources">Sources{s.sources.map((src, n) => <Fragment key={n}>{" • "}{safeUrl(src.url) ? <a href={safeUrl(src.url)!} target="_blank" rel="noopener noreferrer">{src.name}</a> : src.name}</Fragment>)}</p>}`
  - Names aren't hyphenated. Compute `safeUrl` once per source rather than twice.
- [ ] **Step 2: Build the list.** Each row has a checkbox (`on`), the name, the muted domain, "added by you" when `custom`, and a Delete button. Turning off or deleting the last source that's on is blocked, with the hint.
  - Add a source:
    - a `<select>` of `CATALOG` entries whose domain isn't in the list, with an Add button
    - "Another site": name and domain inputs and an Add button. It uses `normalizeDomain` (invalid → "That doesn't look like a website address."; duplicate → "That site is already in your list.") and adds with `custom: true, on: true`.
  - Show the heading copy and the local-news hint.
  - Follow the existing `fields`, `wide`, `muted` and `button` classes.
- [ ] **Step 3: Check the render, no paid calls.**
  - Write a throwaway script in the scratchpad (not committed) that renders a paper whose story sources include a valid NYT link, a `javascript:` link and an off-list link. Use `renderPdf` from `lib/paper/render.ts` with `paper.json` settings and a stub paper. A saved edition's `content` from Supabase via `admin()` is fine as a base, read-only.
  - Check the HTML for `href="javascript:` (none), `Sources • ` and `target="_blank"`.
  - Look at a screenshot of the line (the run skill or Playwright, `deviceScaleFactor: 1`): it's one slim italic line with no rule.
- [ ] **Step 4: Check Customize in the browser** (the run skill). If Supabase env isn't available, render `SourcesList` in a scratch page and drive it: toggle a source, try to turn off the last one, delete one, add one from the catalog, and add a custom one including invalid and duplicate cases. Say in the report what was checked and how.
- [ ] **Step 5:** Run `npm run check && npm test`. Expected: tsc exits 0, all tests pass.
- [ ] **Step 6: Commit.** `git commit -m "Link each story's sources below it, and edit the sources list in Customize"`

### Task 4: The front-page photo from a cited article, and the docs

**Files:**
- Create: `lib/extras/photo.ts`
- Create: `lib/photo.test.ts` (top-level `lib/` so `npm test` runs it; it imports `./extras/photo.ts`)
- Modify: `lib/edition/editor.ts`:
  - `Stories.illustration` becomes `z.object({ headline })`. Keep the description and the "never with violence…" rule, and say "a photo from the story's sources" instead of an illustration.
  - `pictureRule()` updated to match.
  - `Edition` type: `illustration: { headline: string; scene?: string }` so older editions still type-check.
- Modify: `lib/extras/illustrate.ts` (remove `illustrate()` and `STYLE`; `drawPictures` draws only the comic and returns `{ comic }`)
- Modify: `lib/paper/newspaper.tsx`:
  - `Layout.pictures` becomes `{ illustration: string | null; comic: string | null; photoCredit?: string }`
  - `figureFor` matches on `paper.illustration.headline`
  - the figure is `<figure className="illustration photo"><img …/><figcaption>Photo: {credit}</figcaption></figure>` when there's a picture, and nothing otherwise. The "Illustration: {scene}" placeholder is removed.
  - Older editions with a drawn illustration and no credit render without a caption.
- Modify: `lib/paper/css.ts` (`.illustration.photo img { width: 100%; aspect-ratio: 3 / 1; object-fit: cover; filter: grayscale(1); }`, plus a tiny right-aligned caption)
- Modify: `workflows/edition.ts` and `scripts/paper.ts` (the pictures step runs `photoFor` and `drawPictures` in parallel. `photoFor` gets the story the editor chose, found by headline in `edition.pages`, plus `settings.sources`. The result goes to `pictures.illustration` and `photoCredit`, and is uploaded as today.)
- Modify: `docs/DECISIONS.md`, `docs/ARCHITECTURE.md` (pictures box: photo from a source, comic drawn), `docs/OPEN_QUESTIONS.md` (resolve "Sources"; add local outlets, On This Day under the allowlist, and photo reprint rights under Legal), `docs/TODO.md`, `README.md` ("How it works" step 2: pictures, and the sources list in Customize)

**Interfaces (Produces):**
- `photoFor(story: { sources: { name: string; url: string }[] }, list: Source[]): Promise<{ dataUrl: string; credit: string } | null>`. Never throws: it logs a warning and returns `null`.
- `ogImage(html: string, pageUrl: string): string | null`. Regex over `<meta …>` tags, either attribute order, `property="og:image"` and then `name="twitter:image"`, resolved with `new URL(content, pageUrl)`.
- `fetchable(url: string, list: Source[] | null): boolean`.
  - `https:` only, the hostname has a dot, not an IPv4 or IPv6 literal, not `localhost`.
  - When `list` is given, the hostname must be on an enabled domain (pages). Images pass `null`, since they're often on CDNs.

**Fetch rules (from the spec):**
- `redirect: "manual"`, at most 3 hops, `fetchable` re-checked on every `Location`.
- `AbortSignal.timeout(5000)`.
- Read at most 2 MB of HTML or 5 MB of image, by streaming and counting.
- The image's `content-type` must start with `image/`.
- `User-Agent: DailyPrint`.

- [ ] **Step 1: Write failing tests** in `lib/photo.test.ts`:
  - `ogImage`:
    - `'<meta content="/i.jpg" property="og:image">'` at `https://nytimes.com/a` gives `"https://nytimes.com/i.jpg"`
    - the twitter fallback works
    - none gives `null`
  - `fetchable`:
    - `https://www.nytimes.com/a` with the NYT list is true
    - `http://nytimes.com/a` is false
    - `https://127.0.0.1/a`, `https://[::1]/a` and `https://localhost/a` are false
    - `https://evil.com/a` with the list is false
    - `https://static01.nyt.com/i.jpg` with `null` is true
  - `photoFor` with `globalThis.fetch` stubbed:
    - a page that 302-redirects to `https://127.0.0.1/` gives `null`
    - a page with an og:image and an `image/jpeg` response gives `{ credit: "NYT", dataUrl: /^data:image\/jpeg;base64,/ }`
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement `photo.ts`, then the schema, render, workflow and script changes above.
- [ ] **Step 4: Check the render, no paid calls.** Render a stub paper with a small local data-URL photo and a credit. Check that the figure is 3:1, in grayscale, and captioned, and that a paper with no photo shows no figure and no "Illustration:" text.
- [ ] **Step 5:** Run `npm run check && npm test`. Expected: tsc exits 0, all tests pass.
- [ ] **Step 6: Commit.** `git commit -m "Print a photo from a cited article on the front page, instead of drawing one"`
