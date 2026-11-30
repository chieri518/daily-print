# Bring your own Anthropic key: design

## Why

Every edition costs real money on the owner's Anthropic key, so only emails in `ALLOWED_EMAILS` can make papers today. Letting readers add their own Anthropic API key lets anyone make papers at their own expense, and lets invited readers take the cost off the owner. The owner's key stays the default for invited readers.

## Goals

- A reader can save, replace and remove their own Anthropic API key in Customize.
- When a reader has a key, **every** Claude call for their editions (research, writing, extras, fitting) uses it, for both Generate and the morning paper.
- A reader with a working key can make papers even if they're not in `ALLOWED_EMAILS`.
- The default writing model becomes **Haiku** (was Opus). Research and extras stay on Sonnet: Haiku can't use the newer web search tool, which the sources feature needs.
- Keys are handled by ordinary secret-handling practice: encrypted at rest, never sent back to the browser, never logged, never persisted in workflow state, and never silently swapped for the owner's key.
- A reader can also save **one image key**, from OpenAI or Google, for the pictures. The same who-pays rules apply:
  - Their own image key if they saved one.
  - Otherwise the owner's env image key, only for readers in `ALLOWED_EMAILS`.
  - Otherwise no pictures are drawn.
- **No comic in words, ever.** When the comic isn't drawn (no image key, or the drawing failed), it's left out, for every reader. Its spot takes the fillers instead (see "Comic without a picture").

## Non-goals

- Key rotation tooling, multiple keys per reader, usage dashboards or spending limits in the app. Readers set limits in the Anthropic Console.
- `USE_CLAUDE_CODE=1` (local testing on a subscription) ignores reader keys.

## Anti-goals (a failure even if it "works")

- The owner's key is ever charged for a reader who isn't in `ALLOWED_EMAILS`.
- A reader's key is ever charged after they removed it, or the owner's key is used because the reader's key failed. A reader who has a key gets their key or a failed paper, never a silent fallback.
- The plaintext key shows up in the database, the logs, the workflow's saved step inputs and outputs, an error message, or any HTML sent to the browser.

## Approaches considered

1. **Encrypt in the app with AES-256-GCM, store the ciphertext in a new table (chosen).** The encryption key lives in an env var (`API_KEY_SECRET`) on Vercel, separate from Supabase. Someone with only a database dump, or only the Supabase service key, can't read keys. It's about 30 lines with `node:crypto`, has no new dependencies, and works the same for self-hosters on any Supabase project.
2. **Supabase Vault.** Vault is installed on the project. But its decryption key sits with the database, and the app's service-role key can read `vault.decrypted_secrets`, so a leaked service key leaks every reader key. It also needs `security definer` SQL functions to scope access per reader. That's more SQL and weaker separation.
3. **Keep the key only in the browser and send it with each Generate.** This doesn't work for the morning paper, which runs on a schedule with no browser present.

## The design

### Storage

A new migration creates `public.api_keys`:

| column | type | notes |
|---|---|---|
| `user_id` | uuid, references `auth.users` on delete cascade | |
| `provider` | text not null, check in (`anthropic`, `openai`, `google`) | primary key (`user_id`, `provider`). A reader has at most one image key: saving an OpenAI key deletes a Google one, and the reverse |
| `encrypted_key` | text not null | `<iv>.<tag>.<ciphertext>`, each base64url |
| `hint` | text not null | the last 4 characters, for "sk-ant-…abcd" in Customize |
| `updated_at` | timestamptz not null default now() | |

Row-level security is enabled, and there are **no policies and no grants** to `anon` or `authenticated`. Only `service_role` (the app's server code) can touch the table. The browser's Supabase client can't read even its own row; the server returns only `hint`.

### Encryption (`lib/keys.ts`)

- AES-256-GCM from `node:crypto`, with a random 12-byte IV per encryption and a 16-byte auth tag.
- The secret is `API_KEY_SECRET`, 32 random bytes in base64 (`openssl rand -base64 32`). If it's missing or the wrong length, saving a key fails with a clear error, and editions for readers with a key fail rather than falling back.
- **AAD = `<user_id>:<provider>`**, so a ciphertext copied onto another reader's row, or onto another provider's row, won't decrypt.
- No version prefix: rotation is a non-goal (CLAUDE.md, no speculative layers).
- Exports:
  - `encryptKey(userId, key)` and `decryptKey(userId, stored)`.
  - `savedKey(userId)` does one `select encrypted_key, hint` with `admin()` and returns `{ hint, key } | null`, where `key` is decrypted only when the caller asks for it. Customize reads `hint` from it, server-side only. Never pass the row to a client component: `encrypted_key` must not reach the RSC payload.
  - `payerFor(userId)` (below).

### Saving and removing (server actions in `app/actions.ts`)

- `saveApiKey(key)`:
  - Trims the key and checks its shape (starts with `sk-ant-`, at most 200 characters).
  - **Validates it with Anthropic** by calling `new Anthropic({ apiKey }).models.list()`, which costs no tokens. An invalid key is rejected with a plain sentence ("Anthropic didn't accept this key."). A network or 5xx error says to try again.
  - Encrypts the key and upserts it with `admin()`, after `requireReader()`. It writes only the reader's own `user_id`, taken from their session.
  - Calls `scheduleNext` again, because the reader may have just become able to get morning papers.
  - Logs "API key saved" with `userId` only. The key never goes in a log line.
- `removeApiKey()` deletes the row, then calls `scheduleNext` again (a reader not in `ALLOWED_EMAILS` loses their morning paper).
- Neither action returns the key. The Customize page gets `{ hint } | null` from a server-side read.

### Who can make papers (`lib/allowed.ts`)

- `canGenerate(email, hasOwnKey)` returns `hasOwnKey || email is in ALLOWED_EMAILS`.
- Every caller passes `hasOwnKey`, from `savedKey(userId) !== null`:
  - `generate` (actions.ts:56)
  - `scheduleNext` (schedule.ts:17)
  - the Paper page (page.tsx:54), which shows the Generate button or the samples
  - the Editions page (editions/page.tsx:54)
- A saved key counts even if it later stops working. A refused key shows up as a failed paper with a clear reason (below).

### Using the key in an edition

**Who pays: a required argument, never a default**

- `type Payer = { who: "reader" | "owner"; apiKey?: string }`. `ask()` takes `payer: Payer` as a **required** option.
  - With `who: "reader"` it builds `new Anthropic({ apiKey })`. With `who: "owner"` it builds `new Anthropic()` (the env key).
  - Because the option is required, `tsc` catches any call site that forgets it. Leaving it out can never quietly charge the owner.
  - `scripts/paper.ts` (local, no readers) passes `{ who: "owner" }`.
- `payerFor(userId)` in `lib/keys.ts` is the only place that decides who pays:
  - A reader with a saved key gets `{ who: "reader", apiKey }`.
  - A reader without a key gets `{ who: "owner" }`, but only if their email (from `auth.admin.getUserById`, as `schedule.ts` does) is in `ALLOWED_EMAILS`.
  - Otherwise it throws `FatalError("not_allowed")`.
  - **It fails closed:** any lookup or decryption error throws, and never falls back to the owner.

**The key is never a workflow step's input or output**

The Workflow SDK saves both, which would persist the plaintext key in Vercel's workflow store or `.next/workflow-data`.

- `researchStep` and `writeStep` get `userId` as a new argument; it's not secret. Each calls `payerFor(userId)` itself and passes the payer down through `research` and `write` to `ask`. These are plain function arguments inside the step, never saved.
- Because the check runs inside each step, a key removed mid-edition stops the later steps from using it.

**The fit step pays only when it rewrites**

- Most days `fitStories` makes no Claude call. `fitStep` passes `userId`, and `revise.ts` calls `payerFor` only when a rewrite is needed.
- If that throws, or the rewrite fails for any reason, the paper prints as written: today's existing behavior (revise.ts:30-33). A paper whose costs are already paid is never lost at the last stage.

**Refused keys fail the paper with a reason the reader understands**

- A step can't hand an `Anthropic.AuthenticationError` to the workflow body: errors arrive there serialized, in a sandbox without Node. So the step sorts the error out itself.
- In `ask()`, a 401 or 403 (`Anthropic.AuthenticationError` / `PermissionDeniedError`) on a reader key is rethrown as `FatalError("key_refused")`.
  - `FatalError` also stops the step's `maxRetries` from re-running a refused key.
  - `research()`'s per-call `call().catch(call)` retry and its `allSettled` must rethrow a `key_refused` (or `not_allowed`) rejection instead of leaving the section empty. Your Desk's fixed note can otherwise make one section "succeed".
- `makeEdition`'s catch passes the error message to `failStep`. When the message is a known reason code (`key_refused`, `not_allowed`), `failStep` saves it in `error`.
- The Editions page's `GIVEN_UP` (app/editions/page.tsx:12) gets:
  - `key_refused`: "Anthropic refused your API key. Check it in Customize, then try again."
  - `not_allowed`: "Add your Anthropic API key in Customize to make papers."
- Other key problems keep today's paths, and the reader sees the usual "Something went wrong while…":
  - A low credit balance (a 400) or rate limits (429) on a new key leave sections empty, or fail the paper if every section fails.
  - **Builder's call:** we don't string-match error messages.
- A refused key is **not** deleted or flagged automatically. Its morning paper fails visibly on the Editions page, and the reader fixes or removes it in Customize. **Builder's call:** this keeps the design small. Revisit if readers find it confusing.

**Logs**

- `logCall` adds `payer: "reader" | "owner"`. It's not called `key`, because pino already redacts any field named `key`.
- `apiKey` joins the redaction list (`lib/log.ts`) as a safety net.
- **Next 16 logs every server function call with its arguments in development**, so `saveApiKey(key)` would print the key in the dev terminal. `next.config.ts` sets `logging: { serverFunctions: false }`.

### Customize UI

- In the "Writing & sources" tab, next to the model picker, an **Anthropic API key** box:
  - With no key: a password input, **Save key**, and one line: "Optional. Papers are made with your key, and charged to your Anthropic account. Set a monthly limit in the Anthropic Console."
  - With a key: "Using your key sk-ant-…abcd", with **Replace** and **Remove** buttons.
  - The input uses `type="password"` and `autoComplete="off"`, and the field is cleared after saving. The key is saved by its own action, not as part of the settings JSON, so it never enters `papers.settings`.
- The model picker lists Haiku first: "Haiku: the cheapest (default)".

### Default model

- In `lib/settings.ts`, `model` gets `.default("haiku")`, and `paper.json` gets `"model": "haiku"`. Saved settings that already name a model keep it.

### Pictures: the reader's image key

- `saveApiKey(provider, key)` / `removeApiKey(provider)` cover all three providers. Image keys are checked the same way, with a call that costs nothing:
  - OpenAI: `GET https://api.openai.com/v1/models` with the bearer key.
  - Google: `GET https://generativelanguage.googleapis.com/v1beta/models` with the key in the `x-goog-api-key` header, never in the URL.
- `payerFor(userId, "anthropic" | "image")` decides who pays for each:
  - **For images:** the reader's OpenAI or Google key if saved. Otherwise the owner's env provider and key if the reader is in `ALLOWED_EMAILS`. Otherwise `null`, meaning no pictures are drawn.
  - Pictures are optional, so an image payer of `null` doesn't fail the paper (unlike Claude's).
- `drawPictures` takes the image payer (`{ provider, apiKey }`, or `null`) instead of reading `process.env` inside `draw()`. `picturesStep` gets `userId` and calls `payerFor` itself, so the key is never a step input or output.
  - `IMAGE_PROVIDER` and `IMAGE_MODEL` still pick the owner's provider and model.
  - A reader's key uses that provider's default model.
- Customize: under the Anthropic key, an **Image key (optional)** box with a provider select (OpenAI or Google), the same Save, Replace and Remove behavior, and one line: "For the comic strip. Without one, the paper has no comic."

### Comic without a picture

- When `pictures.comic` is null, for any reason, the comic spot shows **no comic and no words**. `newspaper.tsx` drops the `comic-text` branch, and its CSS goes with it.
- Its "Comic Strip" heading goes too. The empty spot becomes a place for the fillers: the quote of the day, fun fact and on this day already fill sections with room left (`measureFit`).
- **Builder's call:** mark the empty spot so `measureFit` offers it first, before the sections of stories, so the space doesn't sit blank.
- Older editions saved without a comic picture show the same empty spot, now drawn without the words. That's acceptable.

> Note for the citations branch: the front-page illustration stops being drawn there; it becomes a photo from a cited article. After both branches merge, the image key is used only for the comic. On this branch the illustration still uses the same image payer, so nothing breaks while the branches are apart.

### Docs

- `.env.example` gets `API_KEY_SECRET`, with how to generate it.
- `README.md` "Run your own copy" mentions it.
- `docs/DECISIONS.md` records the decisions above.
- `docs/ARCHITECTURE.md` adds the `api_keys` table and how the key flows.
- `docs/TODO.md` gets "set `API_KEY_SECRET` on Vercel" and "apply the migration".

### Database rollout

The migration is additive (one new table). It's applied to the live project with the Supabase connector after review, then `get_advisors` checks the security lints.

## Testing

- Unit tests with `node:test` (`lib/keys.test.ts`):
  - encrypt and decrypt round-trip
  - a different `user_id` fails to decrypt
  - a tampered ciphertext fails
  - a missing or short secret throws
  - `canGenerate` truth table
  - the who-pays helper: own key, allowed without a key, neither
- `npm run check` (tsc) and `npm test` pass.
- Manual checks in the running app:
  - Customize shows and hides the key state.
  - An invalid key is refused.
  - The key never appears in the page HTML or the server log.
