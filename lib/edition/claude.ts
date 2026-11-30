import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { FatalError } from "workflow";
import { z } from "zod";
import type { Payer } from "../keys.ts";
import { log } from "../log.ts";

// USE_CLAUDE_CODE=1 runs Claude through the Claude Code CLI on this machine, using your Claude subscription
// instead of the API. It is for personal testing only: anything deployed must use ANTHROPIC_API_KEY. It ignores readers'
// own keys, so every paper runs on your subscription.
export const useClaudeCode = process.env.USE_CLAUDE_CODE === "1";

// The stories are written in the model the reader chose (Opus, Sonnet or Haiku); Sonnet does the rest.
// `alias` is the name Claude Code uses. Prices in USD per million tokens; web search is per request.
const MODELS = {
  opus: { id: "claude-opus-5-5", alias: "opus", input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  sonnet: { id: "claude-sonnet-5-5", alias: "sonnet", input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  haiku: { id: "claude-haiku-5-5", alias: "haiku", input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};
const SEARCH_PRICE = 0.01;

// `label` names the call in the log. `searches` is the most web searches it may make (none when left out).
// `payer` is whose Anthropic key pays (see payerFor in lib/keys.ts). It's required, so no call can charge the owner by
// leaving it out.
type Options = { label: string; model: keyof typeof MODELS; searches?: number; schema?: z.ZodType; payer: Payer };

// Sends one prompt to Claude, with web search and/or a JSON output schema.
// Returns the reply's text (JSON when a schema is given) and its cost in USD.
export function ask(prompt: string, options: Options) {
  return useClaudeCode ? askClaudeCode(prompt, options) : askApi(prompt, options);
}

async function askApi(prompt: string, { label, model: name, searches: maxSearches, schema, payer }: Options) {
  const model = MODELS[name];
  const client = payer.who === "reader" ? new Anthropic({ apiKey: payer.apiKey }) : new Anthropic();
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: prompt }];
  let usd = 0;
  while (true) {
    const started = Date.now();
    const message = await client.beta.messages
      .stream({
        model: model.id,
        max_tokens: 32000,
        // If Claude declines by mistake, retry on another model. Haiku has no model to fall back to.
        ...(name !== "haiku" && { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }),
        tools: maxSearches ? [{ type: "web_search_20260209", name: "web_search", max_uses: maxSearches }] : undefined,
        output_config: { effort: "medium", format: schema && betaZodOutputFormat(schema) },
        messages,
      })
      .finalMessage()
      .catch((error) => Promise.reject(refused(error, payer) ? new FatalError("key_refused") : error));

    const u = message.usage;
    const searches = u.server_tool_use?.web_search_requests ?? 0;
    const roundUsd =
      (u.input_tokens * model.input +
        u.output_tokens * model.output +
        (u.cache_read_input_tokens ?? 0) * model.cacheRead +
        (u.cache_creation_input_tokens ?? 0) * model.cacheWrite) /
        1e6 +
      searches * SEARCH_PRICE;
    usd += roundUsd;

    logCall(label, started, payer, {
      model: model.id,
      via: "api",
      turns: 1,
      searches,
      inputTokens: u.input_tokens,
      cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
      cacheReadTokens: u.cache_read_input_tokens ?? 0,
      outputTokens: u.output_tokens,
      usd: roundUsd,
      stopReason: message.stop_reason,
    });
    if (message.stop_reason === "refusal") throw new Error("Claude declined to write this edition.");
    if (message.stop_reason !== "pause_turn") {
      return { text: message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(""), usd };
    }
    // Long web searches can pause; send the partial turn back so Claude continues.
    messages.push({ role: "assistant", content: message.content });
  }
}

async function askClaudeCode(prompt: string, { label, model, searches: maxSearches, schema, payer }: Options) {
  const started = Date.now();
  const args = [
    "-p",
    "--output-format",
    "json",
    "--model",
    MODELS[model].alias,
    "--effort",
    "medium",
    "--no-session-persistence",
    // Leave out your own Claude Code setup (MCP servers, plugins, skills, settings). Sent with every request, it made
    // each call about 250,000 tokens; without it a call starts at about 4,000.
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--setting-sources",
    "project",
  ];
  // Claude Code has no limit on searches: the prompt asks for at most `searches`.
  args.push("--tools", maxSearches ? "WebSearch,WebFetch" : "");
  if (maxSearches) args.push("--allowedTools", "WebSearch,WebFetch");
  if (schema) args.push("--json-schema", JSON.stringify(z.toJSONSchema(schema, { target: "draft-07" })));

  // Without an API key in its environment, Claude Code uses your subscription login.
  // It runs in a temp folder so this repo's CLAUDE.md doesn't end up in the prompt.
  const { ANTHROPIC_API_KEY, ...env } = process.env;
  const run = promisify(execFile)("claude", args, { cwd: tmpdir(), env, maxBuffer: 50_000_000 });
  run.child.stdin?.end(prompt); // through stdin: Windows cuts a command line off at 32,767 characters
  // When Claude fails (e.g. a usage limit), Claude Code exits with an error but still prints the reason as JSON.
  const { stdout } = await run.catch((error) => (error.stdout?.startsWith("{") ? error : Promise.reject(error)));

  const result = JSON.parse(stdout);
  if (result.is_error) throw new Error(`Claude Code failed: ${result.result}`);
  // Claude Code runs web searches through a helper model, so count them across every model it used.
  const searches = Object.values(result.modelUsage as Record<string, { webSearchRequests?: number }>).reduce(
    (sum, m) => sum + (m.webSearchRequests ?? 0),
    0,
  );
  logCall(label, started, payer, {
    model: MODELS[model].alias,
    via: "claude-code",
    turns: result.num_turns,
    searches,
    inputTokens: result.usage.input_tokens,
    cacheWriteTokens: result.usage.cache_creation_input_tokens,
    cacheReadTokens: result.usage.cache_read_input_tokens,
    outputTokens: result.usage.output_tokens,
    usd: result.total_cost_usd,
  });
  // total_cost_usd is what the run would cost on the API. Your subscription covers it.
  return { text: schema ? JSON.stringify(result.structured_output) : result.result, usd: result.total_cost_usd };
}

// A reader's key that Anthropic won't take (revoked, or without access). It fails the paper: retrying won't help, and
// the owner's key never stands in for it. The owner's own key failing is an ordinary error.
const refused = (error: unknown, payer: Payer) =>
  payer.who === "reader" &&
  (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError);

// One line per finished Claude call (per round, when it uses the API), to see where the time and money go.
// Cached tokens count: most of a long prompt is written to and read from the cache, not sent as input.
// `payer` says whose key paid, never the key: a field named `key` would be redacted anyway.
function logCall(label: string, started: number, payer: Payer, fields: Record<string, unknown>) {
  log.info({ call: label, payer: payer.who, ...fields, ms: Date.now() - started }, `Claude call finished: ${label}`);
}
