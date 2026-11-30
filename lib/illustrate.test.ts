import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { Edition } from "./edition/editor.ts";

// The logger, stubbed, to see what a failed picture writes.
const logged: unknown[][] = [];
mock.module("./log.ts", { namedExports: { log: { warn: (...args: unknown[]) => logged.push(args) } } });
const { drawPictures } = await import("./extras/illustrate.ts");
const { settingsOrDefaults } = await import("./settings.ts");

const settings = settingsOrDefaults({});
const panel = { scene: "A cat sighs.", speaker: "the cat", dialogue: "Hmm." };
const edition = {
  illustration: { headline: "", scene: "" },
  comic: { story: "", panels: [panel, panel, panel, panel] },
} as Edition;

test("a null image payer draws nothing and calls no one", async (t) => {
  t.mock.method(globalThis, "fetch", () => assert.fail("fetch was called"));
  assert.deepEqual(await drawPictures(settings, edition, null), { illustration: null, comic: null });
});

test("Google gets the key in a header, never the URL; a refused key logs only its status", async (t) => {
  const apiKey = "AIzaSyExampleKeyabcd";
  const calls: { url: string; headers: Record<string, string> }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: { headers: Record<string, string> }) => {
    calls.push({ url, headers: init.headers });
    return Response.json({ error: { message: `API key not valid: ${apiKey.slice(0, 4)}****abcd` } }, { status: 400 });
  });
  const pictures = await drawPictures(settings, edition, { provider: "google", apiKey });
  assert.deepEqual(pictures, { illustration: null, comic: null });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /^https:\/\/generativelanguage\.googleapis\.com\//);
  assert.ok(!calls[0].url.includes(apiKey));
  assert.equal(calls[0].headers["x-goog-api-key"], apiKey);
  assert.deepEqual(logged.at(-1), [{ provider: "google", status: 400 }, "A picture couldn't be drawn"]);
  assert.ok(!JSON.stringify(logged).includes("abcd"), "no key text in the logs");
});

test("OpenAI gets the key as a bearer token; a network failure logs no error text", async (t) => {
  let authorization = "";
  t.mock.method(globalThis, "fetch", async (_url: string, init: { headers: Record<string, string> }) => {
    authorization = init.headers.Authorization;
    throw new TypeError("fetch failed: sk-proj-secretabcd");
  });
  await drawPictures(settings, edition, { provider: "openai", apiKey: "sk-proj-secretabcd" });
  assert.equal(authorization, "Bearer sk-proj-secretabcd");
  assert.deepEqual(logged.at(-1), [{ provider: "openai", status: undefined }, "A picture couldn't be drawn: the request failed"]);
  assert.ok(!JSON.stringify(logged).includes("secret"));
});
