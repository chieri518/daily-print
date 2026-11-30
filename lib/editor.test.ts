import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { FatalError } from "workflow";
import type { Settings } from "./settings.ts";

// research's Claude calls, stubbed: Tech's is refused, as Anthropic does with a revoked key, and the rest succeed.
const asked: string[] = [];
mock.module("./edition/claude.ts", {
  namedExports: {
    ask: async (_prompt: string, { label }: { label: string }) => {
      asked.push(label);
      return label === "Research: Tech" ? Promise.reject(new FatalError("key_refused")) : { text: "Notes", usd: 0 };
    },
  },
});
const { research } = await import("./edition/editor.ts");
const { settingsOrDefaults } = await import("./settings.ts");

test("the writing model is Haiku unless the reader chose another", () => {
  const { model: _chosen, ...legacy } = settingsOrDefaults({}); // settings saved before the model picker
  assert.equal(settingsOrDefaults(legacy).model, "haiku");
  assert.equal(settingsOrDefaults({ ...legacy, model: "opus" }).model, "opus");
});

test("research fails the paper when the reader's key is refused", async () => {
  const section = (title: string) => ({ title, about: `news about ${title}` });
  const settings: Settings = {
    ...settingsOrDefaults({}),
    pages: [{ layout: "leadHalves", slots: [section("Tech"), section("Business"), null] }],
  };
  const reader = { followed: [], known: [], read: [] };
  await assert.rejects(research(settings, "Monday", reader, { who: "reader", apiKey: "sk-ant-test" }), {
    message: "key_refused",
  });
  assert.equal(asked.filter((label) => label === "Research: Tech").length, 1, "a refused key isn't retried");
});
