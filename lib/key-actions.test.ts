import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

// saveApiKey and removeApiKey with the database, sign-in and providers stubbed: who the rows are written for, what a
// refused or failed save says, and what reaches the log.
process.env.API_KEY_SECRET = Buffer.alloc(32, 7).toString("base64");
const KEY = "sk-ant-secret-key-1234";

let ops: unknown[][] = []; // every write to api_keys: [operation, ...details]
let dbError: { message: string } | null = null;
let deleteError: { message: string } | null = null; // for deletes only
let stored: { provider: string; encrypted_key: string }[] = []; // the reader's rows, for payerFor's lookups
let lookupError: { message: string } | null = null;
let user: { email: string } = { email: "a@b.c" };
let userError: { message: string } | null = null;
let userLookups = 0;
let providerStatus = 200;
let revalidated: string[] = [];
let scheduled: string[] = [];
let logged: unknown[][] = [];
let signedIn = true;

// select("…").eq().in(providers).order().limit(): the rows of those providers.
const lookup = () => {
  let providers: string[] = [];
  const query: Record<string, unknown> = {
    then: (resolve: (result: unknown) => void) =>
      resolve({ data: lookupError ? null : stored.filter((r) => providers.includes(r.provider)), error: lookupError }),
  };
  for (const name of ["eq", "order", "limit"]) query[name] = () => query;
  query.in = (_column: string, list: string[]) => ((providers = list), query);
  return query;
};
const keys = {
  select: lookup,
  upsert: async (row: unknown) => (ops.push(["upsert", row]), { error: dbError }),
  delete: () => {
    const filters: unknown[] = [];
    const query: Record<string, unknown> = {
      then: (resolve: (result: unknown) => void) => (
        ops.push(["delete", ...filters]), resolve({ error: deleteError ?? dbError })
      ),
    };
    for (const name of ["eq", "in", "neq"]) {
      query[name] = (...args: unknown[]) => (filters.push([name, ...args]), query);
    }
    return query;
  },
};
const reader = { id: "u1", email: "a@b.c", supabase: {} };
const getUserById = async () => (userLookups++, { data: { user }, error: userError });
mock.module("../lib/supabase/admin.ts", {
  namedExports: { admin: () => ({ from: () => keys, auth: { admin: { getUserById } } }) },
});
mock.module("../lib/supabase/server.ts", {
  namedExports: {
    getReader: async () => (signedIn ? reader : null),
    loadSettings: async () => ({ settings: true }),
    createClient: async () => ({}),
  },
});
mock.module("../lib/printing/schedule.ts", {
  namedExports: { scheduleNext: async (id: string) => scheduled.push(id), sweep: async () => {} },
});
const record = (...line: unknown[]) => logged.push(line);
mock.module("../lib/log.ts", { namedExports: { log: { debug: record, info: record, warn: record, error: record } } });
mock.module("../workflows/edition.ts", { namedExports: { makeEdition: () => {} } });
mock.module("next/cache", {
  namedExports: { refresh: () => {}, revalidatePath: (path: string) => revalidated.push(path) },
});
mock.module("next/headers", { namedExports: { headers: async () => new Headers() } });
const redirect = (to: string) => {
  throw new Error(`redirect ${to}`);
};
mock.module("next/navigation", { namedExports: { redirect } });
mock.module("workflow/api", { namedExports: { start: async () => {} } });

globalThis.fetch = async () => new Response("{}", { status: providerStatus });
const { saveApiKey, removeApiKey } = await import("../app/actions.ts");
const { encryptKey, payerFor } = await import("./keys.ts");

beforeEach(() => {
  ops = [];
  dbError = null;
  deleteError = null;
  stored = [];
  lookupError = null;
  user = { email: "a@b.c" };
  userError = null;
  userLookups = 0;
  process.env.ALLOWED_EMAILS = "";
  for (const name of ["IMAGE_PROVIDER", "IMAGE_MODEL", "OPENAI_API_KEY", "GEMINI_API_KEY"]) delete process.env[name];
  providerStatus = 200;
  revalidated = [];
  scheduled = [];
  logged = [];
  signedIn = true;
});

const leaked = () => JSON.stringify(logged).includes(KEY);

test("saves the key encrypted, for the signed-in reader only", async () => {
  assert.deepEqual(await saveApiKey("anthropic", `  ${KEY}\n`), {});
  assert.equal(ops.length, 1);
  const [name, row] = ops[0] as ["upsert", Record<string, string>];
  assert.equal(name, "upsert");
  assert.equal(row.user_id, "u1");
  assert.equal(row.provider, "anthropic");
  assert.equal(row.hint, "1234");
  assert.ok(!JSON.stringify(row).includes(KEY), "only the ciphertext is stored");
  assert.deepEqual(scheduled, ["u1"]);
  assert.deepEqual(revalidated, ["/customize"]);
  assert.ok(!leaked());
});

test("saving an image key deletes the reader's other image key", async () => {
  assert.deepEqual(await saveApiKey("google", "AIza-secret"), {});
  assert.deepEqual(ops[1], [
    "delete",
    ["eq", "user_id", "u1"],
    ["in", "provider", ["openai", "google"]],
    ["neq", "provider", "google"],
  ]);
});

test("a key the provider refuses isn't saved", async () => {
  providerStatus = 401;
  assert.deepEqual(await saveApiKey("anthropic", KEY), { error: "Anthropic didn't accept this key." });
  providerStatus = 500;
  const again = "Couldn't check the key just now. Please try again.";
  assert.deepEqual(await saveApiKey("openai", "sk-x"), { error: again });
  assert.deepEqual(ops, []);
  assert.deepEqual(revalidated, []);
  assert.ok(!leaked());
});

test("a badly shaped key is refused before the provider hears of it", async () => {
  globalThis.fetch = async () => assert.fail("the provider was asked");
  try {
    assert.match((await saveApiKey("anthropic", "sk-proj-1")).error!, /Anthropic key/);
  } finally {
    providerStatus = 200;
    globalThis.fetch = async () => new Response("{}", { status: providerStatus });
  }
});

test("a database error comes back as a sentence, without its text in the log", async () => {
  dbError = { message: `Failing row contains (${KEY})` };
  assert.deepEqual(await saveApiKey("anthropic", KEY), { error: "Couldn't save the key. Please try again." });
  assert.deepEqual(scheduled, []);
  assert.ok(!JSON.stringify(logged).includes("Failing row"));
});

test("a server without API_KEY_SECRET says so, and asks no provider", async () => {
  const secret = process.env.API_KEY_SECRET;
  delete process.env.API_KEY_SECRET;
  try {
    assert.deepEqual(await saveApiKey("anthropic", KEY), { error: "Saving keys isn't set up on this server." });
    assert.deepEqual(ops, []);
  } finally {
    process.env.API_KEY_SECRET = secret;
  }
});

test("log lines carry the reader and provider only", async () => {
  await saveApiKey("anthropic", KEY);
  assert.deepEqual(logged, [[{ userId: "u1", provider: "anthropic" }, "API key saved"]]);
});

test("removes only the signed-in reader's key for that provider", async () => {
  await removeApiKey("openai");
  assert.deepEqual(ops, [["delete", ["eq", "user_id", "u1"], ["eq", "provider", "openai"]]]);
  assert.deepEqual(scheduled, ["u1"]);
  assert.deepEqual(revalidated, ["/customize"]);
});

test("a failed delete of the other image key says what happened, and the new key counts", async () => {
  deleteError = { message: "nope" };
  const result = await saveApiKey("openai", "sk-image-9999");
  assert.match(result.error!, /saved, but your other image key wasn't removed/);
  assert.deepEqual(scheduled, ["u1"]);
  assert.deepEqual(revalidated, ["/customize"]);
  assert.ok(!JSON.stringify(logged).includes("nope"));
});

test("a provider that isn't one of ours is refused before anything else happens", async () => {
  globalThis.fetch = async () => assert.fail("a provider was asked");
  try {
    for (const bad of ["toString", "__proto__", ["anthropic"], 7, undefined]) {
      assert.deepEqual(await saveApiKey(bad as "openai", "sk-ant-abc"), { error: "Unknown provider." });
      await removeApiKey(bad as "openai");
    }
    assert.deepEqual(ops, []);
    assert.deepEqual(scheduled, []);
  } finally {
    globalThis.fetch = async () => new Response("{}", { status: providerStatus });
  }
});

test("nobody signed in: nothing is read, written or checked", async () => {
  signedIn = false;
  await assert.rejects(saveApiKey("anthropic", KEY), /redirect/);
  await assert.rejects(removeApiKey("anthropic"), /redirect/);
  assert.deepEqual(ops, []);
});

// payerFor: who pays, with the reader's rows and email stubbed. It must never fall back to the owner by mistake.
const row = (provider: "anthropic" | "openai" | "google", key: string, owner = "u1") => ({
  provider,
  encrypted_key: encryptKey(owner, provider, key),
});
const allow = () => (process.env.ALLOWED_EMAILS = "a@b.c");

test("payerFor anthropic: the reader's own key, without even looking at ALLOWED_EMAILS", async () => {
  stored = [row("anthropic", "sk-ant-mine")];
  assert.deepEqual(await payerFor("u1", "anthropic"), { who: "reader", apiKey: "sk-ant-mine" });
  assert.equal(userLookups, 0);
});

test("payerFor anthropic: no key means the owner, only for an allowed email", async () => {
  allow();
  assert.deepEqual(await payerFor("u1", "anthropic"), { who: "owner" });
  process.env.ALLOWED_EMAILS = "someone@else.com";
  await assert.rejects(payerFor("u1", "anthropic"), { name: "FatalError", message: "not_allowed" });
});

test("payerFor anthropic: any failure refuses, never the owner's key", async () => {
  allow();
  userError = { message: "auth is down" };
  await assert.rejects(payerFor("u1", "anthropic"), { message: "auth is down" });
  userError = null;
  lookupError = { message: "db is down" };
  await assert.rejects(payerFor("u1", "anthropic"), { message: "db is down" });
  lookupError = null;
  stored = [row("anthropic", "sk-ant-mine", "someone-else")]; // won't decrypt
  userLookups = 0;
  await assert.rejects(payerFor("u1", "anthropic"));
  assert.equal(userLookups, 0, "the owner wasn't considered");
});

test("payerFor image: the reader's own image key, else the owner's only for an allowed email, else none", async () => {
  process.env.OPENAI_API_KEY = "sk-owner-image";
  stored = [row("google", "AIza-mine")];
  assert.deepEqual(await payerFor("u1", "image"), { provider: "google", apiKey: "AIza-mine" });
  assert.equal(userLookups, 0);
  stored = [];
  assert.equal(await payerFor("u1", "image"), null, "not allowed: never the owner's image key");
  allow();
  assert.deepEqual(await payerFor("u1", "image"), { provider: "openai", apiKey: "sk-owner-image", model: undefined });
  delete process.env.OPENAI_API_KEY;
  assert.equal(await payerFor("u1", "image"), null, "allowed, but the owner has no image key either");
});

test("payerFor image: a failure draws nothing rather than using the owner's key", async () => {
  allow();
  process.env.OPENAI_API_KEY = "sk-owner-image";
  userError = { message: "auth is down" };
  await assert.rejects(payerFor("u1", "image"), { message: "auth is down" });
  userError = null;
  stored = [row("openai", "sk-mine", "someone-else")];
  await assert.rejects(payerFor("u1", "image"));
});
