// Generates today's paper from paper.json without the web app: `npm run paper`.
// Output goes to editions/YYYY-MM-DD.pdf (+ .json with the text, puzzles and cost).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { useClaudeCode } from "../lib/edition/claude.ts";
import { assemble, research, write } from "../lib/edition/editor.ts";
import { fitStories } from "../lib/edition/revise.ts";
import { drawPictures } from "../lib/extras/illustrate.ts";
import { ownerImagePayer, type Payer } from "../lib/keys.ts";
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
const owner: Payer = { who: "owner" }; // there are no readers here: your own ANTHROPIC_API_KEY (or Claude Code) pays
const [forecast, notes] = await Promise.all([
  step("Getting the forecast", () => getForecast(settings.location, settings.temperature)),
  step("Researching the news", () => research(settings, date, reader, owner)),
]);
const { edition, usd } = await step("Writing the edition", () =>
  write(settings, date, notes.notes, forecast ? describeForecast(forecast) : "", reader, owner),
);
const imagePayer = ownerImagePayer(); // the keys in .env
const images = await step("Drawing the pictures", () => drawPictures(settings, edition, imagePayer));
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
const layout = { settings, date, yesterday, pictures: images, fit: null };
const written = assemble(edition, forecast, day, []);
save(written, notes.usd + usd);
const fitted = await step("Fitting the stories to the pages", () => fitStories(written, layout, notes.notes, null));
const { paper } = fitted;
const costUsd = notes.usd + usd + fitted.usd;
save(paper, costUsd);

const { pdf, overflowing } = await step("Printing the PDF", () => renderPdf(paper, layout));
writeFileSync(`${file}.pdf`, pdf);

if (!imagePayer) {
  console.warn("No pictures: add OPENAI_API_KEY or GEMINI_API_KEY to .env to draw the illustration and comic.");
  console.warn("Without them the paper has no comic.");
}
if (overflowing.length) console.warn(`Warning: text is cut off on page ${overflowing.join(", ")}.`);
const minutes = Math.round((Date.now() - started) / 60000);
log.info({ costUsd, minutes }, "Paper finished");
console.log(
  `Saved ${file}.pdf in ${minutes} minutes. Cost: $${costUsd.toFixed(2)}${
    useClaudeCode ? " (estimate; your Claude subscription covers it)" : ""
  } plus the pictures`,
);
