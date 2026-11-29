# Logging Implementation Plan

**Goal:** One structured pino logger for all server code, writing detailed JSON lines to `logs/daily-print.log` locally and to standard output on Vercel.

**Architecture:** `lib/log.ts` owns the logger and the only decision about where lines go. Everything else imports `log` (or a `log.child({...})` with context) and `step()`. Uncaught request errors are caught once in `instrumentation.ts`.

**Tech Stack:** pino 10, Next.js 16, Workflow SDK, `node:test` run through `tsx`.

**Design:** [LOGGING_DESIGN.md](LOGGING_DESIGN.md)

## Global Constraints

- Log file: `logs/daily-print.log`, relative to the working directory; `/logs/` is gitignored.
- On Vercel (`process.env.VERCEL` set): standard output only. Elsewhere: the file only, written synchronously.
- `LOG_LEVEL` sets the level; default `debug` locally, `info` on Vercel.
- Redacted keys (any depth used here): `refresh_token`, `key`, `authorization`, `cookie`, `token`.
- Readers are logged as `userId`, never by email. Editions as `editionId`.
- Nothing is logged from a `"use workflow"` function body, only from `"use step"` functions and plain server code.
- No log text reaches pages or the database. Reader-facing error sentences stay as they are.
- Code style per CLAUDE.md: short, no speculative options, reuse `log`/`step`.

## Review Focus

- A Supabase error (a plain object, not an `Error`) is logged with its message, not `[object Object]`: pass it as `err` and pino's serializer keeps its fields. Test in Task 1 (`logs a plain error object`).
- A secret passed by mistake (`refresh_token`, `authorization`) is redacted, also when nested one level down. Test in Task 1.
- A step that throws is logged at `error` with its duration and still rethrows, so retries and the failure path work. Test in Task 1.
- `npm run paper` exits right after its last step, and the last lines must already be in the file (sync writes). Checked in Task 4 by running `step` in a short script and reading the file.
- The dev server must still build the workflow bundles with pino imported from step code. Checked in Task 4 by starting the dev server and reading its output for errors.

---

### Task 1: The logger

**Files:**
- Create: `lib/log.ts`, `lib/log.test.ts`
- Delete: `lib/edition/log.ts` (its `step` moves to `lib/log.ts`)
- Modify: `package.json` (add `pino`, `"test": "tsx --test lib/*.test.ts"`), `.gitignore` (`/logs/`), `workflows/edition.ts` and `scripts/paper.ts` imports of `step`

**Interfaces:**
- Produces: `log: pino.Logger`; `step<T>(label: string, work: () => Promise<T>, logger?: pino.Logger): Promise<T>` (defaults to `log`). Logs `debug` "<label> started", then `info` "<label> done" with `{ step: label, ms }`, or `error` "<label> failed" with `{ step, ms, err }` and rethrows.

- [ ] **Step 1: Write the failing tests** in `lib/log.test.ts`. Before importing, `process.chdir()` into a fresh `mkdtempSync` folder and delete `VERCEL`/`LOG_LEVEL`, then `await import("./log.ts")`. A helper `lines()` reads and parses `logs/daily-print.log`.
  - `writes JSON lines with time, level and context`: `log.child({ editionId: "e1" }).info({ userId: "u1" }, "hello")` → a line with `msg: "hello"`, `level: 30`, `editionId: "e1"`, `userId: "u1"`, numeric `time`.
  - `logs debug by default`: `log.debug("detail")` is in the file.
  - `redacts secrets`: `log.info({ refresh_token: "s1", headers: { authorization: "Bearer s2" } }, "r")` → neither `s1` nor `s2` in the file text; `refresh_token === "[Redacted]"`.
  - `logs a plain error object`: `log.error({ err: { message: "row not found", code: "PGRST116" } }, "save failed")` → line has `err.message === "row not found"`.
  - `step logs its duration`: `await step("Testing", async () => 42)` returns 42; a line with `msg: "Testing done"`, `step: "Testing"`, numeric `ms`.
  - `step logs and rethrows a failure`: `step("Breaking", async () => { throw new Error("boom") })` rejects with `boom`; a line with `level: 50`, `msg: "Breaking failed"`, `err.message: "boom"`, `err.stack` present.
- [ ] **Step 2: Run `npm test`.** Expected: FAIL, `./log.ts` not found.
- [ ] **Step 3: Implement `lib/log.ts`**: `pino({ level, redact: { paths: [...], censor: "[Redacted]" } }, destination)` where destination is `pino.destination(1)` on Vercel, else `pino.destination({ dest: "logs/daily-print.log", mkdir: true, sync: true })`. Redact paths: each key and `*.<key>`. Use `pino.stdSerializers.err` for `err` (default). Move `step` here.
- [ ] **Step 4: Run `npm test`.** Expected: all 6 pass.
- [ ] **Step 5: Run `npm run check`.** Expected: no errors (after updating the two `step` imports).
- [ ] **Step 6: Commit** `Add a pino logger that writes to logs/daily-print.log`.

### Task 2: Log the edition pipeline

**Files:**
- Modify: `lib/edition/claude.ts` (`logCall`), `lib/edition/editor.ts:269`, `lib/extras/illustrate.ts:75`, `lib/extras/weather.ts:33`, `workflows/edition.ts`, `scripts/paper.ts`

**Interfaces:**
- Consumes: `log`, `step` from Task 1.

- [ ] **Step 1: Claude calls.** `logCall` becomes `log.info({ call: label, model, turns, searches, inputTokens, outputTokens, usd, ms, via: "api" | "claude-code" }, "Claude call: <label>")`, once per finished call (for the API, once per round, with `stopReason`). Time each call with `Date.now()`.
- [ ] **Step 2: Soft failures** become `log.warn({ err }, ...)`: each skipped research section (`{ section }`), a picture that couldn't be drawn (`{ provider }`), the forecast (`{ location }`).
- [ ] **Step 3: Workflow steps.** In each `"use step"` function, `const logger = log.child({ editionId: id, userId })` (only the ids it has), passed to `step(...)`. `stageStep` logs `info` "Stage: <stage>"; a stopped edition logs `info` "Stopped by the reader". `wakeStep` logs woken or "stopped while it slept". Birthdays and overflow become `logger.warn`. `printStep` logs `info` "Edition ready" with `{ costUsd, pages: overflowing }`. `failStep` takes the error's message and stack (`(error as Error)?.stack`) and logs `error` "Edition failed" with `{ stage, err: { message, stack } }`.
- [ ] **Step 4: `npm run paper`.** Keep its screen lines; add one after the first: `Details go to logs/daily-print.log.` Also `log.info` the start (`{ claude: "api" | "claude-code" }`) and finish (`{ costUsd, minutes }`).
- [ ] **Step 5: Run `npm run check` and `npm test`.** Expected: both pass; `grep -rn "console\." lib workflows` shows nothing.
- [ ] **Step 6: Commit** `Log every step and Claude call of an edition`.

### Task 3: Log the web app

**Files:**
- Create: `instrumentation.ts`
- Modify: `app/actions.ts`, `app/api/cron/route.ts`, `app/api/printer/next/route.ts`, `app/api/printer/done/route.ts`, `app/api/google/callback/route.ts`, `app/auth/callback/route.ts`, `app/editions/[id]/route.ts`, `lib/printing/schedule.ts`

**Interfaces:**
- Consumes: `log` from Task 1.

- [ ] **Step 1: `instrumentation.ts`** exports Next's `onRequestError(err, request, context)`: when `process.env.NEXT_RUNTIME === "nodejs"`, dynamically import `log` and `log.error({ err, path: request.path, method: request.method, route: context.routePath, kind: context.routeType }, "Request failed")`.
- [ ] **Step 2: Server actions** log `info` with `{ userId }` (and `editionId` where there is one): edition started, edition stopped, settings saved (`{ printTime }`), story followed/unfollowed (`{ storyId }`), Google disconnected, printer key made. `knowWord` logs `debug`. Generate refused (not allowed, one already writing) logs `warn` before throwing.
- [ ] **Step 3: Routes.** Cron: `warn` on a bad secret, `info` `{ scheduled }`. Printer next: `warn` unknown key, `debug` nothing to print, `info` handed paper `{ userId, editionId }`. Printer done: `info` printed or `warn` print error `{ printError }`. Google callback: `warn` state mismatch, `info` connected. Auth callback: `warn` when `exchangeCodeForSession` returns an error (it's ignored today). Editions PDF: `warn` not found.
- [ ] **Step 4: Scheduler.** `scheduleNext` logs `info` scheduled `{ userId, editionId, printAt }` and cancelled `{ userId, editionIds }`; `sweep` adds `.select("id")` to both updates and logs `warn` `{ failedWriting, failedWaiting }` when either is non-zero.
- [ ] **Step 5: Run `npm run check`.** Expected: pass; `grep -rn "console\." app lib workflows proxy.ts instrumentation.ts` shows only `app/error.tsx` if anything (browser code).
- [ ] **Step 6: Commit** `Log the web app's actions, routes and scheduler`.

### Task 4: Verify locally and document

**Files:**
- Modify: `docs/ARCHITECTURE.md` (a "Logs" section), `docs/DECISIONS.md`, `docs/TODO.md`, `docs/OPEN_QUESTIONS.md`, `.env.example` (`LOG_LEVEL`), `README.md` (where logs are)

- [ ] **Step 1: Sync write on exit.** Run a one-line `tsx` script that awaits `step("Exit check", ...)` and exits; the file's last line is `Exit check done`.
- [ ] **Step 2: Dev server.** Start it with the preview tool; its output has no errors building workflow bundles. Request `/api/cron` without a secret (401), `/api/printer/next` with a wrong key (401), `/editions/x` signed out (401). The log file has the `warn` lines for the first two, and nothing appears in the pages beyond the existing responses.
- [ ] **Step 3: Docs.** ARCHITECTURE: where logs go, levels, `LOG_LEVEL`, how to follow an edition (`grep <editionId> logs/daily-print.log`). DECISIONS: pino, file locally, stdout on Vercel, no secrets or emails. TODO: send logs to a log service through OpenTelemetry. OPEN_QUESTIONS: which log service.
- [ ] **Step 4: Run `npm run check` and `npm test`.** Expected: both pass.
- [ ] **Step 5: Commit** `Document logging`.
