import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// The log destination is chosen when log.ts loads, so set the scene first.
process.chdir(mkdtempSync(join(tmpdir(), "daily-print-log-")));
delete process.env.VERCEL;
process.env.LOG_LEVEL = ""; // what .env.example's empty LOG_LEVEL= loads as
const { log, step } = await import("./log.ts");

const text = () => readFileSync("logs/daily-print.log", "utf8");
const lines = () =>
  text().trim().split("\n").map((line) => JSON.parse(line));
const find = (msg: string | RegExp) => lines().find((line) => (typeof msg === "string" ? line.msg === msg : msg.test(line.msg)));

test("writes JSON lines with time, level and context", () => {
  log.child({ editionId: "e1" }).info({ userId: "u1" }, "hello");
  const line = find("hello");
  assert.equal(line.level, 30);
  assert.equal(line.editionId, "e1");
  assert.equal(line.userId, "u1");
  assert.equal(typeof line.time, "number");
});

test("logs debug by default", () => {
  log.debug("detail");
  assert.ok(find("detail"));
});

test("redacts secrets", () => {
  log.info({ refresh_token: "s1", headers: { authorization: "Bearer s2" } }, "r");
  assert.ok(!text().includes("s1") && !text().includes("Bearer s2"));
  assert.equal(find("r").refresh_token, "[Redacted]");
});

test("logs a plain error object", () => {
  log.error({ err: { message: "row not found", code: "PGRST116" } }, "save failed");
  assert.equal(find("save failed").err.message, "row not found");
});

test("step logs its duration", async () => {
  assert.equal(await step("Testing", async () => 42), 42);
  const line = find(/^Testing: finished in \d+\.\ds$/);
  assert.equal(line.step, "Testing");
  assert.equal(typeof line.ms, "number");
});

test("step logs and rethrows a failure", async () => {
  await assert.rejects(
    step("Breaking", async () => {
      throw new Error("boom");
    }),
    /boom/,
  );
  const line = find("Breaking: failed");
  assert.equal(line.level, 50);
  assert.equal(line.err.message, "boom");
  assert.ok(line.err.stack);
});

test("step adds its fields to every line inside it", async () => {
  await step("Context", async () => {
    log.info("inner");
  }, { editionId: "e2" });
  log.info("outside");
  assert.equal(find("inner").editionId, "e2");
  assert.equal(find(/^Context: finished/).editionId, "e2");
  assert.equal(find("outside").editionId, undefined);
});

test("fields logged inside a step don't leak to later lines", async () => {
  await step("Leak", async () => {
    log.info({ x: 1 }, "first");
    log.info("second");
  }, { editionId: "e3" });
  assert.equal(find("first").x, 1);
  assert.equal(find("second").x, undefined);
  assert.equal(find("second").editionId, "e3");
});
