import assert from "node:assert/strict";
import { test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";

// Every request gets the answer Anthropic gives a key it refuses: 401 for a revoked key, 403 for one without access.
// Nothing reaches the network.
process.env.ANTHROPIC_API_KEY = "sk-ant-owner";
let status = 401;
globalThis.fetch = async () =>
  new Response(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }), {
    status,
    headers: { "content-type": "application/json" },
  });
const { ask } = await import("./edition/claude.ts");
const options = { label: "Test", model: "haiku" } as const;

test("a refused reader key fails the paper with key_refused", async () => {
  await assert.rejects(ask("Hi", { ...options, payer: { who: "reader", apiKey: "sk-ant-revoked" } }), {
    name: "FatalError",
    message: "key_refused",
  });
});

test("a reader key without access fails the paper with key_refused", async () => {
  status = 403;
  try {
    await assert.rejects(ask("Hi", { ...options, payer: { who: "reader", apiKey: "sk-ant-no-access" } }), {
      name: "FatalError",
      message: "key_refused",
    });
  } finally {
    status = 401;
  }
});

test("a refused owner key is an ordinary error", async () => {
  await assert.rejects(ask("Hi", { ...options, payer: { who: "owner" } }), Anthropic.AuthenticationError);
});
