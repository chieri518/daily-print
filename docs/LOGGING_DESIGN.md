# Logging: design

**Why.** When a reader's paper fails or something else goes wrong, the owner needs a detailed record of what the app did, to find out why. Today there are only a dozen loose `console` lines with no levels, time or context, and the routes, actions and scheduler log nothing.

**Goals.** One structured logger for all server code. Every line is JSON with a time, a level, a message and context (edition, reader, step, duration, cost). Detailed enough to follow one edition from start to failure. Locally the lines go only to a log file.

**Non-goals (for now).** A log service, OpenTelemetry, alerts, a log viewer, browser-side logging.

**Anti-goals.** Logs shown in the app's pages or saved in its database. Secrets or readers' emails in the logs.

## Approaches

1. **A small logger of our own** (no dependency). Simplest, but rebuilds what a library already does well (levels, child loggers, redaction).
2. **pino** (picked). The standard Node logger: fast JSON lines, levels, child loggers for context, built-in redaction. Next.js already treats it as an external server package.
3. **A hosted log service through OpenTelemetry or Vercel Drains.** The full production setup, but needs an account (and Drains need Vercel Pro). Left for later; the logger's single destination makes it a small change.

## Design

- **`lib/log.ts`** exports `log` (a pino logger) and `step(label, work, context)`, which logs a step's start, end and duration (replacing `lib/edition/log.ts`). Code adds context with `log.child({ editionId, userId })`.
- **Where lines go** is decided in that one file: on Vercel (`VERCEL` is set) standard output, which Vercel's runtime logs keep for a short while; everywhere else `logs/daily-print.log` (gitignored), written synchronously so nothing is lost when `npm run paper` exits.
- **Level** from `LOG_LEVEL`; by default `debug` locally and `info` on Vercel.
- **Redaction**: tokens, keys and authorization headers are replaced with `[Redacted]` if they are ever logged. Readers are logged by id, never by email.
- **What is logged**: every workflow step (with edition and reader), each Claude call (model, turns, searches, tokens, cost, time), pictures, forecast and birthday problems, failures with the error and stack; the scheduler, sweeps, printer box polls and reports, Generate, Stop, settings saved, Google connect and disconnect, and refused requests (bad printer key, bad cron secret). Uncaught errors in any page, route or action are logged once by Next's `onRequestError` hook in `instrumentation.ts`.
- **`npm run paper`** keeps its own screen lines (start, warnings, "Saved …") as its interface and says where the log is; the details go to the file.
- **Workflow functions** run in a sandbox without Node, so they never log directly; only their steps do.

**Verification**: locally only (no access to the Vercel account). A unit test of `lib/log.ts`, `npm run check`, and a run of the dev server and routes, reading the log file.
