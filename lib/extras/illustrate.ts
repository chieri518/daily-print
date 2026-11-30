// Draws the front-page illustration and the comic strip with an image model, paid for by the ImagePayer it's given (see
// payerFor in lib/keys.ts): OpenAI or Google, with the reader's key or the owner's. A null payer draws nothing.
// The illustration prints 3:1 (OpenAI draws it that shape; Google's widest is 21:9, trimmed slightly to fit). The comic
// takes the shape that suits its spot: a 3:1 strip, four panels stacked 1:2, or 2 × 2 (see comicShape).
// They return null without a payer or if drawing fails, so the paper still prints, with no comic.

import type { ImagePayer } from "../keys.ts";
import { log } from "../log.ts";
import type { Edition } from "../edition/editor.ts";
import { comicShape, type Settings } from "../settings.ts";
import { illustratedSpot, measure } from "../edition/space.ts";

// Draws the pictures this paper needs, at the same time: the illustration if the editor chose a story for it,
// and the comic if the paper has a Comic Strip section.
export async function drawPictures(settings: Settings, edition: Edition, payer: ImagePayer) {
  if (!payer) return { illustration: null, comic: null };
  const shape = comicSpot(settings);
  const [illustration, comic] = await Promise.all([
    edition.illustration.scene && illustratedSpot(settings) >= 0 ? illustrate(edition.illustration.scene, payer) : null,
    shape ? drawComic(settings.comicCast, edition.comic.panels, shape, payer) : null,
  ]);
  return { illustration, comic };
}

// The comic's shape in its spot, or null if the paper has no comic.
function comicSpot(settings: Settings) {
  for (const [i, page] of settings.pages.entries()) {
    const j = page.slots.findIndex((s) => s?.kind === "comic");
    if (j >= 0) return comicShape(measure(page, i === 0, settings.paperSize)[j]!);
  }
  return null;
}

// How the panels are arranged, and the picture's shape, for each comic shape.
const PANELS = {
  strip: { layout: "side by side in one row", shape: "wide" },
  tall: { layout: "stacked top to bottom in one column", shape: "tall" },
  square: { layout: "in a 2 × 2 grid", shape: "square" },
} as const;

// The illustration's house style, the same every day.
const STYLE =
  "Black-and-white pen-and-ink newspaper illustration with fine cross-hatching, on a plain white background. " +
  "Wide, panoramic composition with the subject in the middle. No color, no gray wash, no text or lettering.";

function illustrate(scene: string, payer: NonNullable<ImagePayer>) {
  return draw(`${STYLE}\n\nScene: ${scene}`, "wide", payer);
}

// Four panels, arranged for the comic's spot. The cast is described the same way every day, so it looks alike from day
// to day.
function drawComic(
  cast: string,
  panels: Edition["comic"]["panels"],
  shape: keyof typeof PANELS,
  payer: NonNullable<ImagePayer>,
) {
  const described = panels.map(
    (p, i) =>
      `Panel ${i + 1}: ${p.scene}${
        p.dialogue ? ` Speech bubble from ${p.speaker || "a character"}: "${p.dialogue}"` : ""
      }`,
  );
  return draw(
    `A cute, funny four-panel newspaper comic: four equal panels ${PANELS[shape].layout}, with black borders. ` +
      `Black-and-white ink drawing with clean lines and simple shading, on white. No color. ` +
      `Characters: ${cast}. Draw them exactly the same in every panel. ` +
      `Speech bubbles hold only the exact words given, in clear capital letters. No other text, titles or signatures.\n\n` +
      described.join("\n"),
    PANELS[shape].shape,
    payer,
  );
}

type Shape = "wide" | "tall" | "square"; // 3:1, 1:2 or 1:1

// A provider's error text can echo part of the reader's key, so a failure is logged by its status alone.
class HttpError extends Error {
  status: number;
  constructor(status: number) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

async function draw(prompt: string, shape: Shape, payer: NonNullable<ImagePayer>): Promise<string | null> {
  try {
    return await (payer.provider === "openai" ? openai : google)(prompt, shape, payer);
  } catch (error) {
    const status = error instanceof HttpError ? error.status : undefined;
    log.warn({ provider: payer.provider, status }, `A picture couldn't be drawn${status ? "" : ": the request failed"}`);
    return null;
  }
}

// Posts the request and returns the response's JSON.
async function post(url: string, headers: Record<string, string>, body: unknown) {
  const response = await fetch(url, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new HttpError(response.status);
  return response.json();
}

// OpenAI's sizes for each shape.
const OPENAI_SIZES = { wide: "1536x512", tall: "768x1536", square: "1024x1024" };

// Returns the image as a data URL, ready for an <img>.
async function openai(prompt: string, shape: Shape, payer: NonNullable<ImagePayer>) {
  const json = await post("https://api.openai.com/v1/images/generations", { Authorization: `Bearer ${payer.apiKey}` }, {
    model: payer.model || "gpt-image-2",
    prompt,
    size: OPENAI_SIZES[shape],
    quality: "medium",
    output_format: "jpeg",
  });
  return `data:image/jpeg;base64,${json.data[0].b64_json}`;
}

// Google's nearest aspect ratios.
const GOOGLE_RATIOS = { wide: "21:9", tall: "9:16", square: "1:1" };

async function google(prompt: string, shape: Shape, payer: NonNullable<ImagePayer>) {
  const model = payer.model || "gemini-3.1-flash-image";
  const json = await post(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    { "x-goog-api-key": payer.apiKey }, // in a header, never the URL
    {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: GOOGLE_RATIOS[shape] } },
    },
  );
  const image = json.candidates[0].content.parts.find((p: { inlineData?: unknown }) => p.inlineData).inlineData;
  return `data:${image.mimeType};base64,${image.data}`;
}
