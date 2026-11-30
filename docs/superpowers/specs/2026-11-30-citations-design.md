# Citations and a sources list: design

## Why

Readers should be able to check where a story came from and read the original. Every story should rest on reputable outlets that the reader can see and control.

## What exists today

- Each story already has `sources: [{ name, url }]`, written by the editor from the research notes. The paper prints them as plain text, "Sources: A, B", with no links (`Article` in `lib/paper/newspaper.tsx`, `.body .sources` in `lib/paper/css.ts`).
- Settings have `trustedSources` and `blockedSources`: free-text names typed one per line in "Writing & sources". They're only prompt hints, and nothing enforces them (see the "Sources" entry in `docs/OPEN_QUESTIONS.md`).
- Each section has optional `sources` (preferred names, also hints).
- Research uses Anthropic's `web_search_20260209` tool on Sonnet, with no domain limits.

## Goals

- **A citation line under every news story**, thin and quiet: `Sources • Forbes • NYT`. Each name links to the article the story drew on. It shows on the Paper page and in the PDF (Chromium keeps links clickable in PDFs).
- **A sources list in Customize** ("Writing & sources" tab) that replaces the two free-text boxes. Each source is an outlet with a name and a domain, plus a switch to turn it on or off and a button to delete it.
- **Research only searches the enabled sources.** The web search tool's `allowed_domains` enforces this; it's not a prompt hint. Every citation comes from the reader's list.
- **Reputable by default.** New and existing readers start with a vetted catalog of established outlets, all on.
- **The front-page picture is a real news photo** from one of the story's cited articles, credited ("Photo: Reuters"), instead of a generated illustration.
- **Readers can add sources:** any outlet from the catalog they removed, or any other site by name and domain. Their own additions are marked "added by you" in the list.

## Non-goals

- Reading RSS feeds. We considered it: feeds give headlines, not articles, are fragile and vary by outlet. Restricted search already guarantees list-only citations. Feeds can be added later as an extra input.
- Automatic vetting of sites readers add (no reputation scoring).
- Per-section allowlists. Each section's `sources` stay a prompt hint, within the global allowlist.
- Citations for pieces the editor writes itself (editorials, "From the editor" notes) or for Your Desk "no news" lines. They have no sources, so they get no line.

## Anti-goals

- A citation link that isn't `http(s)` (for example `javascript:`) ever reaching an `href`. Story sources are model output, so they're untrusted.
- A citation to a site not on the reader's enabled list.
- The citation line pushing stories off the page. It replaces the existing sources line at the same size, so the layout fit barely changes.
- Breaking older editions: their stored `sources` must still render, with links when the URL is safe.

## Approaches considered

1. **Restrict web search to the enabled domains and filter citations in code (chosen).** `allowed_domains` on `web_search_20260209` takes 1 to 64 hostnames, and subdomains are covered. After writing, code drops any story source whose URL isn't `https?://` on an enabled domain. This makes list-only citations a guarantee, not a hope.
2. **Prompt-only preference (what exists today).** Claude usually complies, but nothing enforces it. This is the weakness `OPEN_QUESTIONS.md` already calls out.
3. **Fetch the RSS feeds and research from them.** Rejected for now (see Non-goals).

## The design

### Data (`lib/sources.ts` and `lib/settings.ts`)

- `Source = { name: string (1–40), domain: string (a hostname), on: boolean, custom?: true }`.
  - `domain` is normalized: lower case, no scheme, path, port or leading `www.`. It must match a plain-hostname pattern with at least one dot.
  - `custom` marks outlets the reader typed in.
- `CATALOG: Source[]` in `lib/sources.ts` holds about 25 established outlets, chosen to cover the preset sections (top, world, business, tech, science, sports, culture). `name` is the short name printed in citations:
  - AP (apnews.com), Reuters (reuters.com), BBC (bbc.com), NPR (npr.org), PBS (pbs.org)
  - NYT (nytimes.com), WSJ (wsj.com), Washington Post (washingtonpost.com), The Guardian (theguardian.com), Al Jazeera (aljazeera.com)
  - FT (ft.com), Bloomberg (bloomberg.com), The Economist (economist.com), Forbes (forbes.com), CNBC (cnbc.com)
  - Axios (axios.com), Politico (politico.com), The Atlantic (theatlantic.com)
  - Nature (nature.com), Science (science.org), Scientific American (scientificamerican.com)
  - Ars Technica (arstechnica.com), The Verge (theverge.com), Wired (wired.com)
  - ESPN (espn.com), Variety (variety.com)

  The builder may adjust the list, but must keep it to established, widely trusted outlets and under 40 entries.
- In `Settings`, `sources: z.array(Source).min(1).max(64)`:
  - Refined so at least one source is on and domains are unique.
  - `.default(CATALOG)`, so saved settings from before this feature get the catalog.
  - `paper.json` gets **no** `sources`: the default fills it, so the catalog isn't repeated.
- **`settingsOrDefaults` falls back per field for `sources`.** If saved `sources` fail validation, replace just that field with `CATALOG` and parse again before trying the existing default-pages fallback. A bad sources list must never cost a reader their name, location and pages (settings.ts:189-194).
- `trustedSources` and `blockedSources` are **removed** from the schema, `paper.json` and the editor's prompts. Zod strips them from saved settings on the next read and save.
  - Blocked names no longer matter, since only listed domains are searched.
  - Trusted names were free text that can't be mapped to domains reliably. They're dropped, with a line in DECISIONS.
  - The live database has 0 rows in `papers`, so no reader loses anything today.

### Research (`lib/edition/claude.ts`, `lib/edition/editor.ts`)

- `ask()` takes an optional `domains: string[]`. On the API path, the web search tool gets `allowed_domains: domains`.
  - On the Claude Code path (local only), the domains go into the prompt as "Only use these sites: …", since its WebSearch has no allowlist flag here.
- `research()` passes the enabled domains to each section's call. The prompt also lists the enabled outlets by name, so Claude knows what it can search.
- Your Desk research uses the same allowlist.

### Clean citations (`lib/sources.ts`)

`cleanSources(story.sources, enabled)` runs on every story in `write()`, before the paper is assembled. That covers both callers, the workflow and `scripts/paper.ts`. `fitStories` never changes sources (revise.ts merges only paragraphs and the pull quote), so it needs no cleaning. For each source it:

- keeps only `http:` and `https:` URLs, using `safeUrl()` (below), so URLs are parsed in one place,
- keeps only URLs whose hostname is an enabled domain or a subdomain of one (`host === d || host.endsWith("." + d)`),
- renames the source to the matching list entry's `name`, so citations say "NYT" consistently, whatever the model wrote,
- drops repeat outlets: one link per outlet per story, the first URL wins.

If cleaning leaves a news story with no sources, the story still prints, with no citation line. It is never dropped: that would leave a hole the page plan doesn't expect. The writing prompt says to cite only URLs from the notes, which come only from listed sites, so this should be rare. **Builder's call.**

### Rendering (`lib/paper/newspaper.tsx`, `lib/paper/css.ts`)

- The existing `<p className="sources">` becomes:

  ```
  Sources • <a href=…>Forbes</a> • <a href=…>NYT</a>
  ```

  - `•` separators, with `target="_blank"` and `rel="noopener noreferrer"`.
  - **Every** `href` goes through `safeUrl()` from `lib/sources.ts`, every time. The renderer can't tell old editions from new, and stored content is rendered straight from the database. `safeUrl()` returns the URL only for `http:`/`https:`, and otherwise the name prints as plain text.
- Style: **"a thin line" means one slim line of text, not a drawn rule.**
  - Keep today's font size, margin and italic, so section heights don't change. Older editions are redrawn on the Paper page with their saved fit, and `.section` hides overflow (css.ts:23).
  - The only width change is `" • "` for `", "`, which we accept: there are only 4 editions in the live database.
  - Add `text-align: left` (`.body` is justified) and `overflow-wrap: anywhere` (a long custom name in a narrow column).
  - No hyphenation of names. The `.body p:not(:first-child, .sources)` rule must keep matching.
  - Links: `color: inherit; text-decoration: none` in css.ts. Underline on hover only inside css.ts's own `@media screen` block, so the PDF and its line breaks don't change.
- The line goes below the story's last paragraph, inside `.body`, where it is today. Layout measurement and `revise.ts` see it as before.
- Nothing at render time reads `layout.settings.sources`: old editions' saved settings don't have it.
- The masthead note "News stories cite their sources." stays.

### Front-page photo from a cited article (replaces the drawn illustration)

The owner asked for this: news gets a real photo from one of its sources, and we stop generating pictures for news.

- The editor still picks **one story** in the front page's illustrated spot for the picture, with the same "never with violence, death, injury, war, disasters, crime or grief" rule, and still writes that story shorter by `pictureCharacters`.
  - `Stories.illustration` keeps `headline` and drops `scene`.
  - Older editions with a drawn illustration still show it, without a caption. Older editions with a `scene` but no drawing now show no figure (the "Illustration: …" placeholder is removed).
- A new `lib/extras/photo.ts`, `photoFor(story, enabled)`, tries the story's **cleaned** sources in order:
  1. Fetch the article page: `https:` only, on an enabled domain (already true after `cleanSources`), a 5-second timeout, at most 2 MB read, and an honest `User-Agent: DailyPrint`.
  2. Read `<meta property="og:image">`, falling back to `twitter:image`, and resolve it against the page URL.
  3. Fetch the image: `https:` only, never an IP-literal or `localhost` host, a 5-second timeout, a type every browser draws (`image/jpeg`, `png`, `webp`, `gif` or `avif`), at most 3 MB.
  4. Return `{ dataUrl, credit: source.name }`, or try the next source.
- **Fetching safety, because model output decides the URLs (SSRF):**
  - Only `https:`, never IP literals or single-label hosts. The page must be on an enabled domain.
  - Follow redirects manually, re-checking every hop the same way, with at most 3 hops.
  - Byte caps and timeouts on every fetch.
  - Parse the meta tags with a small regex. No HTML parser dependency, and no script runs.
- The workflow's pictures step calls `photoFor` instead of drawing the illustration. The result is uploaded to Storage as today (`<reader>/<edition>-illustration`), and `Layout.pictures` gains `photoCredit`.
  - **No image key is involved**, so every reader gets photos.
  - `illustrate()` and its style prompt are removed. The image model now draws only the comic.
- **Rendering:**
  - `<figure className="illustration photo">` with an `<img>` cropped to the spot's 3:1 shape with `object-fit: cover`, so the space model is unchanged.
  - `filter: grayscale(1)` to match the black-and-white paper. **Builder's call:** it prints in black and white anyway.
  - A tiny right-aligned caption: "Photo: Reuters".
  - If no photo is found, there's no figure, no placeholder and no "Illustration: …" words. The fitting pass already lengthens a story that leaves a gap of 0.4 inches or more.
- `scripts/paper.ts` gets the same photo step.
- Open question to record: rights to reprint publishers' photos. This is a personal paper and every photo is credited, but it's not a license. It joins the existing "Legal" questions.

### Customize UI (`app/customize/customizer.tsx`, maybe a small `sources.tsx` component)

The "Sources to trust" and "Sources to never use" boxes are replaced by a **Sources** list:

- One row per source: a checkbox switch, the name, the domain (muted), "added by you" for custom ones, and a **Delete** button.
- Turning off or deleting the last source that's on is blocked, with a hint: "Keep at least one source on."
- **Add a source**: a select listing the catalog outlets not in the list (Add), and below it "Another site" with name and domain inputs (Add).
  - The domain is validated and normalized with the same function as the schema.
  - Duplicates are refused.
  - Up to 64 sources: the search tool's limit.
- One line under the heading: "The editor only searches these sites, and every story links to what it used."
- Changes are part of the settings form and saved with **Save**, like every other setting.
- The form's `problem` check (customizer.tsx:52-60) gets the sources rules: at least one on, no duplicates, at most 64. That way Save is blocked with a message, instead of `Settings.parse` throwing in `saveSettings`.
- The per-section "Preferred sources" field (page-builder.tsx) stays free text. It gets a hint: "Only sites in your Sources list are searched."
- `preferences()` in editor.ts feeds both prompts (research and writing). Its trusted and blocked lines come out of both.

### Scope decisions (builder's calls, recorded)

- **Paywalled outlets (NYT, WSJ, FT, Bloomberg, The Economist) are on by default.** They're reputable, the owner's own example cites NYT, and search snippets still work. Readers who don't subscribe can turn them off.
- **The allowlist applies to every section**, On This Day and Opinion included: every citation comes from the list. An On This Day piece may draw on the list's archives (BBC, NYT, PBS) or come out thin. This is noted as an open question.

### Docs

- `docs/DECISIONS.md` records the decisions above.
- `docs/OPEN_QUESTIONS.md`:
  - The "Sources" question is resolved.
  - New question: local news needs local outlets, which aren't in the catalog. Should the catalog suggest some from the reader's location?
- `docs/ARCHITECTURE.md` notes the allowlist in research.
- `README.md` mentions the sources list where it describes Customize.

## Known trade-off, for the owner

- The default catalog is national and international outlets. A **Local News** section, like the default paper's "San Francisco Bay Area", will find little unless the reader adds a local outlet ("Another site").
  - Builder's call: add a line under the list: "Have a Local News section? Add your local paper."
  - Recorded as an open question.

## Testing

- `node:test` (`lib/sources.test.ts`):
  - domain normalization and validation
  - `cleanSources`: keeps subdomains, drops off-list hosts, `javascript:` and malformed URLs, renames, dedupes
  - `safeUrl`
  - `photo.ts`: og:image extraction from sample HTML, and URL checks that refuse `http:`, IP literals, off-list pages and too many redirects (with `fetch` stubbed)
  - the settings default and the refine rules (`settingsOrDefaults` on old saved settings yields the catalog and strips the old fields)
- `npm run check` and `npm test` pass.
- Render check: lay out a sample paper with `renderPdf` or the Paper page and confirm the citation line looks right and its links work.
