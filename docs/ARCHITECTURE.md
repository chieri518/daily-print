# Architecture

How Daily Print works today, and what's planned. Decisions behind it are in [DECISIONS.md](DECISIONS.md).

## The parts

```mermaid
flowchart LR
  subgraph You["Reader"]
    BROWSER["Browser<br/>landing · Paper · Editions · Customize"]
    BOX["Printer box<br/>Mac or Raspberry Pi + printer"]
  end

  subgraph App["Next.js app (Vercel, or npm run dev)"]
    PAGES["Pages and server actions<br/>sign in · save settings · Generate · Stop"]
    CRON["Scheduler<br/>once a day"]
    PAPI["Printer API<br/>next paper · report"]
    WF["Edition workflow<br/>a background job that makes one edition"]
  end

  subgraph Supabase
    AUTH["Auth<br/>Google sign-in"]
    DB[("Database<br/>papers · editions · printers · google_connections · followed_stories · known_words<br/>api_keys: readers' encrypted API keys, server only")]
    FILES[("Storage<br/>edition PDFs and pictures")]
  end

  subgraph Outside["Outside services"]
    CLAUDE["Claude<br/>research + writing"]
    IMG["OpenAI / Google<br/>illustration + comic"]
    METEO["Open-Meteo<br/>weather + air quality"]
    GCAL["Google Calendar<br/>birthdays"]
  end

  BROWSER --> PAGES
  PAGES --> AUTH
  PAGES --> DB
  PAGES -- "Generate starts" --> WF
  PAGES -- "saving a print time schedules" --> WF
  CRON -- "schedules each reader's next paper" --> WF
  PAGES -- "pictures, PDF link" --> FILES
  WF -- "reads status, saves the edition" --> DB
  WF -- "saves the PDF and pictures" --> FILES
  WF --> CLAUDE & IMG & METEO & GCAL
  BOX -- "every 2 minutes: anything to print?" --> PAPI
  PAPI --> DB
  PAPI -- "PDF link" --> FILES
```

| Part | What it does | Code |
|---|---|---|
| **Pages and server actions** | The screens, plus the small server functions they call: save settings, start an edition, stop one, connect Google | [app/](../app/) |
| **Edition workflow** | Makes one edition from start to finish, in steps (below) | [workflows/edition.ts](../workflows/edition.ts) |
| **Scheduler** | Schedules each reader's next paper for the printer box | [lib/printing/schedule.ts](../lib/printing/schedule.ts), [app/api/cron](../app/api/cron/route.ts) |
| **Printer API** | Answers the printer box: the paper to print, if any, and its report afterwards | [app/api/printer](../app/api/printer/), [lib/printing/printer.ts](../lib/printing/printer.ts) |
| **Printer box** | A Mac or Raspberry Pi (or other Linux computer) that checks every 2 minutes, prints the paper through CUPS with the owner's printer settings, and reports back | [public/printer/](../public/printer/), [PRINTER_SETUP.md](PRINTER_SETUP.md) |
| **Edition pipeline** | The work itself, shared by the workflow and `npm run paper`: research, writing, pictures, puzzles, layout, PDF | [lib/](../lib/) |
| **Logs** | What the app did and where it failed, as one line per event | [lib/log.ts](../lib/log.ts) |
| **Supabase** | Who you are (Auth), your settings (`papers`), each edition and its status (`editions`), your printer box's key (`printers`), your Google connection (`google_connections`), the stories you follow (`followed_stories`), the hard terms you know (`known_words`), your encrypted API keys (`api_keys`, readable only by the server) and the PDFs (Storage) | [supabase/migrations/](../supabase/migrations/) |

## Making an edition

Pressing **Generate** adds a row to `editions` with status **writing**, starts the edition workflow, and returns at once. The workflow then runs these steps:

```mermaid
flowchart LR
  R["Reader<br/>followed stories · known words<br/>what they've read (recall)"] --> B & C
  A["Forecast<br/>Open-Meteo"] --> C
  B["Research<br/>Claude Sonnet, one call per section, all at once<br/>Your Desk: the followed stories"] --> C["Write<br/>stories (the reader's model: Haiku by default, or Sonnet or Opus) + extras (Sonnet), at once"]
  C --> D["Pictures<br/>illustration + comic, at once"]
  D --> E["Yesterday's puzzles<br/>+ birthdays"]
  E --> G["Fit<br/>lay out, then rewrite the sections that don't fit<br/>(one call, only when needed)"]
  G --> F["Print<br/>layout · PDF · upload"]
```

First it loads what the editor should know about the **reader**: the stories they follow, the hard terms they know, and what they've already read. **Recall** ([lib/edition/recall.ts](../lib/edition/recall.ts)) works that out from their ready editions of the last 14 days, with no Claude call and no table of its own. Each story becomes a **thread** with the stories that `continues` it, listed once with its latest id and the days it ran. Only the newest edition of each day counts as read, and Your Desk is left out. Each section's research gets the threads from that section and looks for other news unless one has a real development; the editor gets them all, writes only what's new on a thread, and sets `continues` to its id. This is the start of the reader's knowledge graph.

Before each costly step, the workflow checks that the edition is still **writing**, and in the same query saves the step it's starting (`stage`, for example "Researching the news"), which the Paper and Editions pages show. When it finishes, it sets the status to **ready** and saves the text and puzzles. If anything fails, it sets **failed** and logs the technical error. The Editions page words the failure itself, from the `stage` it reached ("Something went wrong while researching the news"), or from a reason code the sweep records (`timeout`, `lost`, below); it never shows what else is in `error`.

The paper is drawn by React components ([lib/paper/newspaper.tsx](../lib/paper/newspaper.tsx)) with one stylesheet ([lib/paper/css.ts](../lib/paper/css.ts), scoped to `.paper`). The **layout step** (`layoutStep`, run once when the paper is made, never when it's printed) draws them in Chromium and measures the **fit**: the font size of each section whose text shrank to fit (one long section doesn't shrink the rest of its page), which timelines and pull quotes there was room for, which section each filler went into, the comic's height, and the empty space left under each section's stories (before the fillers, which move when stories are rewritten). It tries timelines, then pull quotes, then fillers, keeping each only where its section still fits (see `measureFit` in [lib/paper/render.ts](../lib/paper/render.ts)). Before it, the **fit step** lays the paper out once to check it ([lib/edition/revise.ts](../lib/edition/revise.ts)): a section whose text shrank below 9.5pt (story text is 0.9em of that, so about 8.5pt), or that has 0.4 inches or more of white space under its stories at full size, gets its stories rewritten to the length that fits, all such sections in one Claude call (the reader's writing model) with the research notes, and only once. Most days nothing needs it, and it costs nothing but a second layout. It prints the PDF from the pages drawn with that fit, and saves the edition's **layout** (settings, date, yesterday's puzzles, picture paths and the fit) next to its text. The pictures go to Storage (`<reader>/<edition>-illustration` and `-comic`). The **Paper** page draws the latest edition with the same components, layout and stylesheet, so it lays out exactly like the PDF, and it's a real web page that new features can build on. Story text is hyphenated by the code (soft hyphens), not the browser, so every browser breaks lines where the PDF does. Hard terms the editor picked are wrapped in `.term` spans; only the site's stylesheet underlines them, and the Paper page shows their definitions. The Paper page also passes `Newspaper` a **follow button** for each story (`app/client.tsx`), which the PDF never gets: it sits on the rule above the story, positioned so it moves no text. Each story has a short **id** (`withIds` in [lib/edition/editor.ts](../lib/edition/editor.ts)), from its edition's id and its place in the paper, so older papers get the same ids when read. Following saves the story's id, headline and deck in `followed_stories`; the next edition's research looks up what's new on each, and the editor writes an update on each in **Your Desk**, with the id of the story it `updates`. On screen, a small `@media screen` block shows the pages as sheets on a gray background.

```mermaid
stateDiagram-v2
  [*] --> scheduled: print time saved, or the daily scheduler
  scheduled --> writing: 20 minutes before the print time
  [*] --> writing: Generate
  writing --> ready: PDF saved
  writing --> failed: an error, or over 10 minutes
  scheduled --> failed: still waiting at the print time
  scheduled --> stopped: Cancel
  writing --> stopped: Stop
```

### Readers' own API keys

A reader can save an Anthropic key (for the writing) and one OpenAI or Google key (for the pictures) in Customize. They are the only secrets a reader hands the app, so they are handled like secrets ([lib/keys.ts](../lib/keys.ts)):

- **Saving** (`saveApiKey` in [app/actions.ts](../app/actions.ts)): checks who the reader is, trims the key and checks its shape, encrypts it with AES-256-GCM (before the provider is asked, so a server without `API_KEY_SECRET` fails without a provider call), asks the provider something that costs nothing (each provider lists its models; the key goes in a header, never a URL), and upserts it into `api_keys` for the signed-in reader's own id. The encryption key is `API_KEY_SECRET`, in the app's environment and not in Supabase; the reader's id and the provider are authenticated data, so a ciphertext copied to another row won't decrypt. Saving an image key deletes the reader's other image key. Then the reader's next morning paper is scheduled again, since an Anthropic key is what lets a reader outside `ALLOWED_EMAILS` get one.
- **Storage:** `api_keys(user_id, provider, encrypted_key, hint, updated_at)`, with row-level security on and no policies, and no grants to `anon` or `authenticated`: only the server (the service role) can touch it. The browser gets only the provider and `hint` (the last 4 characters) of each key.
- **Using it:** `payerFor(userId, "anthropic" | "image")` is the one place that decides who pays. The reader's own key if they saved one, else the owner's (`ANTHROPIC_API_KEY`, or the image key in the environment) only if the reader is in `ALLOWED_EMAILS`, else a paper fails with `not_allowed` (or, for pictures, none are drawn). Any lookup or decryption error fails the call, never falling back to the owner. Each workflow step that spends money calls `payerFor` itself, with just the reader's id, so a plaintext key is never a step's input or output (the workflow saves both). A key removed in the middle of an edition stops the later steps from using it.
- **A refused key:** Anthropic answering 401 or 403 to a reader's key fails the paper with `key_refused`, which the Editions page words for the reader. The owner's key never stands in for it. Pictures with a refused image key are skipped, as with any picture failure.
- **Logs:** a Claude call logs `payer: "reader" | "owner"`, never a key; `apiKey` is redacted as a safety net; and `next.config.ts` turns off Next's development log of server function arguments, which would print a pasted key.

### Why a background job

An edition takes 3 to 4 minutes. That's too long for a web request: the browser would wait, and Vercel ends requests after a few minutes. So Generate starts a **workflow** (the [Workflow SDK](https://workflow-sdk.dev)) and returns right away. A workflow is a function split into steps, where each finished step's result is saved. If the server restarts mid-edition, the workflow carries on from the last finished step, instead of starting over and paying for Claude again.

### Who controls it

**The edition's status in the database is the only control.** **Stop** sets the status to **stopped**. The workflow reads the status before each costly step and quits when it isn't **writing**. A step already running (for example, a 1-minute Claude call) finishes first, and its result is thrown away.

The app never keeps track of the workflow itself. That way, Stop works the same everywhere, including when a workflow has been lost: the edition is marked stopped either way and never stays **writing** forever.

### Where the workflow runs

| | Deployed (Vercel) | Local (`npm run dev`) |
|---|---|---|
| Runs the steps | Vercel Functions | Your dev server |
| Saves its progress | Vercel's workflow service | Files in `.next/workflow-data` |
| After a restart | Carries on | Carries on the next time you run `npm run dev` |
| See what's running | Vercel dashboard → Workflows | `npx workflow web` |
| Database and PDFs | Supabase | The same Supabase project |

Two things to know about local runs:
- **Stopping `npm run dev` only pauses editions.** They carry on the next time it starts. Use **Stop** to end one.
- **`next build` deletes `.next`, including the progress of editions being written.** Don't build while the dev server is running. A lost edition stays **writing** until the sweep marks it failed (below), or you press Stop.

## Printing every morning

Readers set a **print time** in Customize. Their time zone comes from their browser.

1. **Scheduling.** Each reader's next paper is added as a **scheduled** edition, with the moment it should print (`print_at`). This happens when they save their settings, and once a day for everyone, from a Vercel cron job (see [vercel.json](../vercel.json)). Vercel's free plan only allows a job once a day, at a time that can drift by up to an hour, so the job schedules the **next** paper rather than making it.
2. **Waiting.** Each scheduled paper is a workflow that **sleeps** until 20 minutes before its print time. Sleeping uses no computing. Changing the print time deletes the waiting paper and schedules a new one. A paper the reader cancels stays cancelled: it isn't scheduled again.
3. **Making it.** The workflow wakes, sets the edition to **writing**, loads the reader's settings as they are by then, and makes the edition as usual.
4. **Printing.** The printer box asks the printer API every 2 minutes whether there's a paper. It gets one only when the paper is ready, its print time has come, and it's less than an hour late. It downloads the PDF, prints it, and reports **printed** or the error.
5. **Skipping.** A paper not printed within an hour of its print time is skipped (printer off, out of paper, box offline). The Editions page says what happened: "Prints at 6:30 am", "Printed at 6:31 am", or "Not printed".
6. **Sweeping up.** A workflow can be lost (for example, `next build` locally) or crash, leaving its paper **writing** or **scheduled** forever, which would also stop the reader's next paper being scheduled. `sweep` in [lib/printing/schedule.ts](../lib/printing/schedule.ts) marks **failed** any paper written for over 10 minutes (counted from when it was made, or 20 minutes before its print time, whichever is later), or still waiting after its print time. It runs in the daily scheduler (for everyone, before scheduling), each time a printer box checks in (for its reader) and before Generate. A paper made after this for the same edition is thrown away, since the workflow only saves editions that are still **writing**.

**The printer key.** The box proves which reader it belongs to with a secret key, made with **Set up a printer box** in Customize. The key is shown once, inside a setup command to run on the Pi. The app keeps only a scrambled copy (a hash), so the key can't be read back from the database. The Pi saves the key in `/etc/daily-print.conf` and sends it with every request. Making a new key replaces the old one, which stops working.

## Logs

The app logs with [pino](https://getpino.io), from [lib/log.ts](../lib/log.ts): one JSON line per event.

- **Where:** `logs/daily-print.log` (not committed), written as it happens, so a crash can't lose the last lines. On Vercel, standard output, which Vercel's runtime logs keep only briefly.
- **Levels:** `debug` shows each step starting, `info` each step finishing and every action, `warn` refused requests and problems the paper works around (a missing picture, no forecast), `error` failures with the message and stack. `LOG_LEVEL` sets the lowest level shown: `debug` by default on your computer, `info` on Vercel.
- **What's logged:** each workflow step of an edition with its time, each Claude call (model, turns, searches, input, cache and output tokens, cost, time; a failed Claude Code call logs Claude's own reason), the server actions (Generate, Stop, settings, follow, Google disconnect, printer key), the API routes (scheduler, printer, Google and sign-in callbacks, PDF), the scheduler and sweep, and uncaught request errors (`onRequestError` in [instrumentation.ts](../instrumentation.ts), without the query string). Readers are logged by id, never by email. The keys `refresh_token`, `access_token`, `client_secret`, `key`, `token`, `authorization` and `cookie` are redacted, at the top level of a line and one level down.
- **Following one edition:** every line logged inside a step carries its `editionId`, so `grep <editionId> logs/daily-print.log` shows that edition from start to finish.
- **In the workflow:** a workflow body (`"use workflow"`) may only call steps. What it imports is bundled where Node isn't available, and the logger can't load there. Log inside the steps.

`npm run paper` prints its own progress on screen and sends the details to the same file.

## Without the web app: `npm run paper`

[scripts/paper.ts](../scripts/paper.ts) runs the same pipeline in one go, in the terminal, from [paper.json](../paper.json), and saves the PDF to `editions/`. It doesn't use the workflow or Supabase, so it doesn't resume: Ctrl+C ends it. With `USE_CLAUDE_CODE=1`, Claude runs through Claude Code on your subscription instead of the API key. That's for testing on your own computer only.

## Planned

- **Pairing with a code** instead of copying a key, for readers who aren't comfortable with a terminal.
- **Printing a paper made with Generate**, on demand.
