// Generates today's paper from paper.json without the web app: `npm run paper`.
// Output goes to editions/YYYY-MM-DD.pdf (+ .json with the text, puzzles and cost).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { useClaudeCode } from "../lib/edition/claude.ts";
import { assemble, research, writeExtras, writeStories } from "../lib/edition/editor.ts";
import { fitStories } from "../lib/edition/revise.ts";
import { drawComic, drawIllustration } from "../lib/extras/illustrate.ts";
import { log, step } from "../lib/log.ts";
import { renderPdf } from "../lib/paper/render.ts";
import { Settings } from "../lib/settings.ts";
import { today } from "../lib/today.ts";
import { describeForecast, getForecast } from "../lib/extras/weather.ts";

const settings = Settings.parse(JSON.parse(readFileSync("paper.json", "utf8")));
const { date, day } = today();
const file = `editions/${day}`;

console.log(
  `Writing ${settings.name} for ${date} with ${
    useClaudeCode ? "Claude Code" : "the Claude API"
  }. This takes a few minutes...`,
);
console.log("Details go to logs/daily-print.log.");
log.info({ claude: useClaudeCode ? "claude-code" : "api" }, "Writing today's paper");
const started = Date.now();
// The paper remembers its reader only in the web app: this command writes as if for a new reader, so Your Desk, if the
// paper has it, says how to follow a story.
const reader = { followed: [], known: [], read: [] };
const [forecast, notes] = await Promise.all([
  step("Getting the forecast", () => getForecast(settings.location, settings.temperature)),
  step("Researching the news", () => research(settings, date, reader)),
]);
// As in the workflow, the comic is drawn as soon as the extras are written, while the stories are written and fitted.
const extras = step("Writing the extras", () =>
  writeExtras(settings, date, notes.notes, forecast ? describeForecast(forecast) : ""),
);
const comic = extras.then((more) => step("Drawing the comic", () => drawComic(settings, more.extras.comic)));
comic.catch(() => {}); // a failure is thrown where the comic is awaited, below
const [stories, more] = await Promise.all([
  step("Writing the stories", () => writeStories(settings, date, notes.notes, reader)),
  extras,
]);
const edition = { ...stories.stories, ...more.extras };
const usd = stories.usd + more.usd;
const illustration = await step("Drawing the illustration", () => drawIllustration(settings, edition.illustration));
mkdirSync("editions", { recursive: true });

// The most recent earlier edition, whose answers this paper prints.
const previous = readdirSync("editions")
  .filter((f) => f.endsWith(".json") && f < `${day}.json`)
  .sort()
  .at(-1);
const yesterday = previous ? JSON.parse(readFileSync(`editions/${previous}`, "utf8")).paper?.puzzles ?? null : null;

// The text, puzzles and cost, saved as soon as they're paid for, and again once the stories fit.
const save = (paper: unknown, costUsd: number) =>
  writeFileSync(`${file}.json`, JSON.stringify({ date, costUsd, paper }, null, 2));

// Birthdays need a Google Calendar connected in the web app, so this command prints without them.
const layout = { settings, date, yesterday, pictures: { illustration, comic: null }, fit: null };
const written = assemble(edition, forecast, day, []);
save(written, notes.usd + usd);
const fitted = await step("Fitting the stories to the pages", () => fitStories(written, layout, notes.notes));
const { paper } = fitted;
const costUsd = notes.usd + usd + fitted.usd;
save(paper, costUsd);

const pictures = { illustration, comic: await comic };
const { pdf, overflowing } = await step("Printing the PDF", () => renderPdf(paper, { ...layout, pictures }));
writeFileSync(`${file}.pdf`, pdf);

if (!process.env.OPENAI_API_KEY && !process.env.GEMINI_API_KEY) {
  console.warn("No pictures: add OPENAI_API_KEY or GEMINI_API_KEY to .env to draw the illustration and comic.");
}
if (overflowing.length) console.warn(`Warning: text is cut off on page ${overflowing.join(", ")}.`);
const minutes = Math.round((Date.now() - started) / 60000);
log.info({ costUsd, minutes }, "Paper finished");
console.log(
  `Saved ${file}.pdf in ${minutes} minutes. Cost: $${costUsd.toFixed(2)}${
    useClaudeCode ? " (estimate; your Claude subscription covers it)" : ""
  } plus the pictures`,
);
