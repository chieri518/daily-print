# Bring Your Own Key Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Readers can save their own Anthropic key, and optionally an OpenAI or Google image key. Their editions then use those keys. A saved Anthropic key lets readers outside `ALLOWED_EMAILS` make papers. The default writing model becomes Haiku, and a comic that wasn't drawn is left out instead of printed in words.

**Architecture:** Keys are AES-256-GCM encrypted in the app (`lib/keys.ts`) and stored in a service-role-only `api_keys` table. `payerFor(userId, kind)` is the only place that decides who pays. Each workflow step that spends money calls it itself, so plaintext keys never become step inputs or outputs. `ask()` and `drawPictures()` take the payer as a required argument.

**Tech Stack:** Next.js 16 server actions, Supabase (Postgres with row-level security, service-role client), Vercel Workflow SDK (`"use step"`, `FatalError`), `@anthropic-ai/sdk`, `node:crypto`, `node:test` via `tsx --test`.

**Spec:** `docs/superpowers/specs/2026-11-30-bring-your-own-key-design.md`. Read it first; it holds the reasons.

## Global Constraints

- CLAUDE.md: short and sweet, no speculative abstractions, reuse helpers, record decisions in `docs/DECISIONS.md`, keep `docs/OPEN_QUESTIONS.md` and `docs/TODO.md` current.
- AGENTS.md: this Next.js has breaking changes. Read `node_modules/next/dist/docs/` before writing Next-specific code.
- Commits are authored by `Keerthan <keerthanss@proton.me>` (already set in the worktree's git config). No `Co-Authored-By` trailer. **Exactly 5 commits**, one per task. Don't push.
- The env var is `API_KEY_SECRET`: 32 random bytes in base64 (`openssl rand -base64 32`).
- Table `public.api_keys(user_id uuid, provider text check in ('anthropic','openai','google'), encrypted_key text, hint text, updated_at timestamptz)`, primary key `(user_id, provider)`, row-level security on, no policies, grants only to `service_role`.
- Ciphertext format `<iv>.<tag>.<ciphertext>`, base64url. AAD is `` `${userId}:${provider}` ``.
- Reader-facing copy, verbatim:
  - `key_refused`: "Anthropic refused your API key. Check it in Customize, then try again."
  - `not_allowed`: "Add your Anthropic API key in Customize to make papers."
  - Anthropic box: "Optional. Papers are made with your key, and charged to your Anthropic account. Set a monthly limit in the Anthropic Console."
  - Image box: "For the comic strip. Without one, the paper has no comic."
  - Model option: `haiku: "Haiku: the cheapest (default)"`.
- Never log, return to the client, or pass as a workflow step argument or return value any plaintext key or `encrypted_key`.
- `npm run check` and `npm test` must pass at every commit.

## Review Focus

1. **A reader removes their key while an edition is being written.** The next step mustn't use the owner's key unless the reader is in `ALLOWED_EMAILS`. Test: the `payerFor` table in Task 2.
2. **A reader in `ALLOWED_EMAILS` saves a key that's later revoked.** The paper fails with `key_refused`, never falling back to the owner's key. Test: `ask` maps a 401 on `who: "reader"` to `FatalError("key_refused")` (Task 3).
3. **`API_KEY_SECRET` is unset or malformed on the server.** Saving says so, and an edition for a reader with a key fails closed. Test: `encryptKey` throws on a missing or short secret (Task 2).
4. **A pasted key with surrounding spaces or newlines.** It's trimmed before the shape check and validation. Test: `normalizeKey` (Task 5).
5. **Research's per-section `allSettled` swallows an auth error.** A `key_refused` rejection must fail the whole paper. Test: `research` with a stubbed `ask` (Task 3).

---

### Task 1: Haiku as the default writing model, and the design docs

**Files:**
- Modify: `lib/settings.ts` (`WRITING_MODELS`, and `model: ... .default("opus")`)
- Modify: `paper.json` (add `"model": "haiku"` after `readingLevel`)
- Modify: `docs/DECISIONS.md` (the "Writing" row: the default is Haiku)
- Modify: `docs/ARCHITECTURE.md` (the "Write" box in the mermaid diagram: "Haiku by default")
- Add: `docs/superpowers/specs/2026-11-30-bring-your-own-key-design.md`, `docs/superpowers/plans/2026-11-30-bring-your-own-key.md` (both already in the worktree)

- [ ] **Step 1:** In `WRITING_MODELS`, put `haiku: "Haiku: the cheapest (default)"` first, then `sonnet: "Sonnet: costs more"` and `opus: "Opus: the best writing"`. Change the default to `.default("haiku")` and update its comment.
- [ ] **Step 2:** Run `npm run check && npm test`. Expected: tsc exits 0, all tests pass.
- [ ] **Step 3: Commit.** `git add -A && git commit -m "Write the stories with Haiku by default"`. The body says research and extras stay on Sonnet because Haiku can't use the newer web search, and that the commit also adds the design and plan for bring-your-own-key.

### Task 2: Encrypted key storage and who pays

**Files:**
- Create: `supabase/migrations/20261130120000_api_keys.sql`
- Create: `lib/keys.ts`
- Create: `lib/keys.test.ts`
- Modify: `lib/allowed.ts` (`canGenerate(email, hasOwnKey)`)
- Modify: `lib/log.ts` (add `"apiKey"` to `secrets`)
- Modify: `next.config.ts` (add `logging: { serverFunctions: false }`, with a comment saying why)
- Modify: `.env.example` (`API_KEY_SECRET=`, with a comment on how to generate it)

**Interfaces (Produces):**
- `type Provider = "anthropic" | "openai" | "google"`
- `type Payer = { who: "reader" | "owner"; apiKey?: string }` (for Claude)
- `type ImagePayer = { provider: "openai" | "google"; apiKey: string } | null`
- `encryptKey(userId: string, provider: Provider, key: string): string`
- `decryptKey(userId: string, provider: Provider, stored: string): string`. Throws if tampered, on the wrong user or provider, or with a bad secret.
- `savedKeys(userId: string): Promise<{ provider: Provider; hint: string }[]>`. One `select provider, hint` with `admin()`. Never selects `encrypted_key`.
- `payerFor(userId: string, kind: "anthropic"): Promise<Payer>` and `payerFor(userId: string, kind: "image"): Promise<ImagePayer>` (overloads)
- `whoPays(saved: string | null, allowed: boolean): Payer`. A pure helper that `payerFor("anthropic")` uses: returns `{ who: "reader", apiKey: saved }` if `saved`, else `{ who: "owner" }` if `allowed`, else throws `new FatalError("not_allowed")`.
- `canGenerate(email: string | undefined, hasOwnKey: boolean): boolean`

- [ ] **Step 1: Write the failing tests** in `lib/keys.test.ts`. Set `process.env.API_KEY_SECRET` to a fixed 32-byte base64 value before importing `./keys.ts`.
  - `round-trips a key`: `decryptKey("u1","anthropic", encryptKey("u1","anthropic","sk-ant-abc"))` equals `"sk-ant-abc"`. Two encryptions of the same key differ (random IV).
  - `refuses another reader's or provider's ciphertext`: decrypting with `"u2"`, or with `"openai"`, throws.
  - `refuses a tampered ciphertext`: flip one character of the ciphertext part, and it throws.
  - `refuses a missing or short secret`: with `API_KEY_SECRET` set to `""`, then to `Buffer.alloc(16).toString("base64")`, `encryptKey` throws. Restore the secret afterwards.
  - `whoPays`:
    - `("sk-ant-x", false)` gives `{ who: "reader", apiKey: "sk-ant-x" }`
    - `(null, true)` gives `{ who: "owner" }`
    - `(null, false)` throws with message `"not_allowed"`
  - `canGenerate`:
    - `("a@b.c", true)` is true with `ALLOWED_EMAILS` empty
    - `("a@b.c", false)` is false
    - `("A@B.C", false)` is true with `ALLOWED_EMAILS="a@b.c"`
- [ ] **Step 2:** Run `npm test`. Expected: FAIL, because `./keys.ts` doesn't exist.
- [ ] **Step 3: Implement `lib/keys.ts`.**
  - `node:crypto` `createCipheriv("aes-256-gcm", secret, iv)` with `setAAD`, a 12-byte IV, and the tag from `getAuthTag()`.
  - `secret()` reads `API_KEY_SECRET` on each call and throws `Error("API_KEY_SECRET must be 32 bytes in base64")` unless it decodes to 32 bytes.
  - `payerFor`:
    - `"anthropic"` selects that provider's `encrypted_key` with `admin()`. If there's a row, it decrypts; otherwise it checks `canGenerate(email, false)`, with the email from `admin().auth.admin.getUserById` (throw on its error: fail closed). Then it returns `whoPays`.
    - `"image"` selects the reader's `openai` or `google` row. If there's one, it returns `{ provider, apiKey }`. If the reader is allowed and the owner has an env image key, it returns the owner's (provider from `IMAGE_PROVIDER || (OPENAI_API_KEY ? "openai" : GEMINI_API_KEY && "google")`, key from the matching env var). Otherwise `null`.
  - `import { FatalError } from "workflow"`.
- [ ] **Step 4: Write the migration**, matching the style of `supabase/migrations/20261022183025_init.sql`: create the table, a comment line explaining why there are no policies, `enable row level security`, and `grant all on public.api_keys to service_role`. No grants to `anon` or `authenticated`.
- [ ] **Step 5:** Update `canGenerate`'s callers so tsc passes. Each passes `(await savedKeys(id)).some((k) => k.provider === "anthropic")`:
  - `app/actions.ts` `generate`
  - `lib/printing/schedule.ts` `scheduleNext`
  - `app/page.tsx` and `app/editions/page.tsx`
- [ ] **Step 6:** Run `npm run check && npm test`. Expected: tsc exits 0, all tests pass.
- [ ] **Step 7: Commit.** `git commit -m "Store readers' API keys encrypted, and decide who pays"`

### Task 3: Every Claude call uses the payer

**Files:**
- Modify: `lib/edition/claude.ts` (`Options.payer: Payer`, required; client choice; `logCall` gets `payer`; 401/403 on a reader key → `FatalError("key_refused")`)
- Modify: `lib/edition/editor.ts` (`research(settings, date, reader, payer)` and `write(settings, date, notes, forecast, reader, payer)`; research rethrows reason codes)
- Modify: `lib/edition/revise.ts` (`fitStories(paper, layout, notes, userId: string | null)`, which calls `payerFor(userId, "anthropic")` only when there are misfits; `null` means the owner, for `scripts/paper.ts`)
- Modify: `workflows/edition.ts` (`researchStep`, `writeStep` and `fitStep` take `userId`; `failStep` saves a reason code in `error`)
- Modify: `app/editions/page.tsx` (`GIVEN_UP` gets the two entries from Global Constraints)
- Modify: `scripts/paper.ts` (passes `{ who: "owner" }` and `null`)
- Test: `lib/editor.test.ts` (new, top-level `lib/` so `npm test` picks it up)

**Interfaces:**
- Consumes: `Payer` and `payerFor` from Task 2.
- Produces: `REASONS = ["key_refused", "not_allowed"] as const`, exported from `lib/keys.ts` and used by `failStep` and `research`.

- [ ] **Step 1: Write the failing test** `research fails the paper when the reader's key is refused`. Call `research` with a settings object of two story sections and an injected `ask` stub that rejects with `new FatalError("key_refused")`; it rejects with message `"key_refused"`. To inject: `research` and `write` take `ask` through a default parameter, `deps = { ask }`, used only by this test. If that feels like a speculative layer, use `node:test`'s `mock.module` instead (Node 22.3+, `--experimental-test-module-mocks`) and add the flag to the `test` script.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL, because research swallows it today.
- [ ] **Step 3: Implement.**
  - `askApi` builds `payer.who === "reader" ? new Anthropic({ apiKey: payer.apiKey }) : new Anthropic()`.
  - Wrap the stream in a try/catch that maps `Anthropic.AuthenticationError` and `Anthropic.PermissionDeniedError` to `new FatalError("key_refused")`, only when `payer.who === "reader"`.
  - In `research`:
    - The retry is `call().catch((e) => (REASONS.includes(e?.message) ? Promise.reject(e) : call()))`.
    - After `allSettled`, rethrow the first rejection whose message is a reason.
  - `failStep(id, stage, message, stack)` saves `{ status: "failed", ...(REASONS.includes(message) && { error: message }) }`.
- [ ] **Step 4:** Inside each step, call `payerFor(userId, "anthropic")` and pass the result to `research` and `write`. Don't return it, and don't pass it to another step.
- [ ] **Step 5:** Run `npm run check && npm test`. Expected: tsc exits 0, all tests pass.
- [ ] **Step 6: Commit.** `git commit -m "Make each edition with the reader's own Anthropic key"`

### Task 4: Pictures use the image payer, and a missing comic is left out

**Files:**
- Modify: `lib/extras/illustrate.ts` (`drawPictures(settings, edition, payer: ImagePayer)`; `draw()` uses `payer.provider` and `payer.apiKey` instead of `process.env`; `IMAGE_MODEL` applies only when `payer` is the owner's; returns `{ illustration: null, comic: null }` when `payer` is null)
- Modify: `workflows/edition.ts` (`picturesStep(id, userId, settings, edition)` calls `payerFor(userId, "image")`)
- Modify: `scripts/paper.ts` (passes the owner's image payer)
- Modify: `lib/paper/newspaper.tsx` (comic: no `comic-text` branch; when `pictures.comic` is null the spot renders no heading and gets a `data-empty` marker)
- Modify: `lib/paper/css.ts` (remove the `.comic-text` rules)
- Modify: `lib/paper/render.ts` (`measureFit` offers sections with `[data-empty]` to the fillers first)

**Interfaces:**
- Consumes: `ImagePayer` and `payerFor(userId, "image")` from Task 2.
- Produces: `ownerImagePayer(): ImagePayer`, exported from `lib/keys.ts`. It's the env-based payer, reused by `payerFor` and `scripts/paper.ts`.

- [ ] **Step 1:** Implement the changes above. To find where the comic's section heading is drawn and how sections are rendered, read `Section` in `newspaper.tsx` (around line 205). An empty comic spot keeps its grid area but renders nothing except the `data-empty` attribute, so the layout doesn't move.
- [ ] **Step 2: Verify the rendering without paid calls.**
  - `npx tsx -e` a short script: `renderPdf` on `paper.json` settings with a minimal stub paper built from a saved edition's JSON, or the sample from `editions/` if one exists, with `pictures: { illustration: null, comic: null }`.
  - Open the PDF with the pdf skill or `pdftotext`. Check that the text has no comic panel words and the spot holds a filler.
  - If no sample paper exists locally, read one from Supabase (`editions.content` and `layout`) with the admin client. Never print keys.
- [ ] **Step 3:** Run `npm run check && npm test`. Expected: tsc exits 0, all tests pass.
- [ ] **Step 4: Commit.** `git commit -m "Draw pictures with the reader's image key, and leave out a comic that wasn't drawn"`

### Task 5: Customize lets readers add and remove keys, and the docs

**Files:**
- Modify: `app/actions.ts` (`saveApiKey(provider: Provider, key: string): Promise<{ error?: string }>` and `removeApiKey(provider: Provider): Promise<void>`)
- Create: `app/customize/api-keys.tsx` (a client component: the Anthropic box and the image box)
- Modify: `app/customize/page.tsx` (passes `keys={await savedKeys(reader.id)}`, hints only)
- Modify: `app/customize/customizer.tsx` (renders `<ApiKeys keys={keys} />` in the "Writing & sources" tab, under the model picker)
- Modify: `lib/keys.ts` (`normalizeKey(provider, raw): string`, which trims and checks the shape: Anthropic must start with `sk-ant-`; every key is at most 200 characters and has no whitespace inside; throws `Error` with a reader-facing sentence otherwise)
- Modify: `lib/keys.test.ts` (`normalizeKey` tests)
- Modify: `docs/DECISIONS.md`, `docs/ARCHITECTURE.md` (the `api_keys` table, the key flow, the Supabase box in the diagram), `docs/TODO.md` (set `API_KEY_SECRET` on Vercel; the migration is applied), `docs/OPEN_QUESTIONS.md` (refused keys aren't flagged automatically; revisit), `README.md` ("What you need" table: readers can bring their own keys, and self-hosters set `API_KEY_SECRET`)

- [ ] **Step 1: Write failing tests** for `normalizeKey`:
  - `("anthropic", "  sk-ant-abc\n")` returns `"sk-ant-abc"`
  - `("anthropic", "sk-proj-1")` throws
  - `("openai", "sk-" + "a".repeat(300))` throws
  - `("google", "AIza x")` throws
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement `normalizeKey`.
- [ ] **Step 4: Implement the actions.**
  - Each calls `requireReader()`, then `normalizeKey`, then validates with a free call:
    - Anthropic: `new Anthropic({ apiKey }).models.list()`
    - OpenAI: `fetch("https://api.openai.com/v1/models", { headers: { Authorization: "Bearer …" } })`
    - Google: `fetch("https://generativelanguage.googleapis.com/v1beta/models", { headers: { "x-goog-api-key": … } })`
  - A 401 or 403 returns `{ error: "<Provider> didn't accept this key." }`. Any other failure returns `{ error: "Couldn't check the key just now. Please try again." }`.
  - On success, upsert `{ user_id, provider, encrypted_key: encryptKey(...), hint: key.slice(-4), updated_at }` with `admin()`. For an image provider, first delete the other image provider's row.
  - Then `scheduleNext(reader.id, await loadSettings(reader))` and `revalidatePath("/customize")`.
  - Log `{ userId, provider }`, never the key.
  - Errors come back as values, not thrown, so the message reaches the form (Next masks thrown errors in production).
- [ ] **Step 5: Implement the UI.** Use `<input type="password" autoComplete="off">`, cleared after Save. Show "Using your key …abcd" with Replace and Remove. The image box has a provider `<select>` (OpenAI, Google). Use the copy from Global Constraints. Follow the existing look of `customizer.tsx` and `printing.tsx`: the `fields`, `wide` and `muted` classes and `button` buttons.
- [ ] **Step 6: Verify end to end in the browser** (the run skill):
  - `npm run dev` with a scratch `.env` copied from the main checkout if one exists (don't commit it). With no Supabase credentials, verify the component by rendering it directly or by type checks, and say so in the report.
  - Confirm that the page HTML never contains `encrypted_key` or a key value.
  - Confirm that the dev terminal never prints the key when saving.
- [ ] **Step 7:** Run `npm run check && npm test`. Expected: tsc exits 0, all tests pass.
- [ ] **Step 8: Commit.** `git commit -m "Let readers add and remove their own API keys in Customize"`
