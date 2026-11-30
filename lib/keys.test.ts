import assert from "node:assert/strict";
import { mock, test } from "node:test";

const SECRET = Buffer.alloc(32, 7).toString("base64");
process.env.API_KEY_SECRET = SECRET;
// A database whose api_keys table holds one row, which remembers the columns asked for.
let selected = "";
const row = { provider: "anthropic", hint: "abcd", encrypted_key: "iv.tag.secret" };
const table = {
  select: (columns: string) => ((selected = columns), table),
  eq: async () => ({ data: [row], error: null }),
};
mock.module("./supabase/admin.ts", { namedExports: { admin: () => ({ from: () => table }) } });
const { encryptKey, decryptKey, whoPays, ownerImagePayer, normalizeKey, keyProblem, savedKeys } = await import(
  "./keys.ts"
);
const { canGenerate } = await import("./allowed.ts");

test("round-trips a key", () => {
  const stored = encryptKey("u1", "anthropic", "sk-ant-abc");
  assert.equal(decryptKey("u1", "anthropic", stored), "sk-ant-abc");
  assert.notEqual(stored, encryptKey("u1", "anthropic", "sk-ant-abc"));
});

test("refuses another reader's or provider's ciphertext", () => {
  const stored = encryptKey("u1", "anthropic", "sk-ant-abc");
  assert.throws(() => decryptKey("u2", "anthropic", stored));
  assert.throws(() => decryptKey("u1", "openai", stored));
});

test("refuses a tampered ciphertext", () => {
  const [iv, tag, data] = encryptKey("u1", "anthropic", "sk-ant-abc").split(".");
  const flipped = (data[0] === "A" ? "B" : "A") + data.slice(1);
  assert.throws(() => decryptKey("u1", "anthropic", [iv, tag, flipped].join(".")));
});

test("refuses a truncated auth tag", () => {
  const [iv, tag, data] = encryptKey("u1", "anthropic", "sk-ant-abc").split(".");
  const short = Buffer.from(tag, "base64url").subarray(0, 4).toString("base64url");
  assert.throws(() => decryptKey("u1", "anthropic", [iv, short, data].join(".")));
});

test("refuses a missing or short secret", () => {
  try {
    for (const bad of ["", Buffer.alloc(16).toString("base64")]) {
      process.env.API_KEY_SECRET = bad;
      assert.throws(() => encryptKey("u1", "anthropic", "sk-ant-abc"), /API_KEY_SECRET must be 32 bytes/);
    }
  } finally {
    process.env.API_KEY_SECRET = SECRET;
  }
});

test("whoPays: the reader's key, else the owner if allowed, else refuses", () => {
  assert.deepEqual(whoPays("sk-ant-x", false), { who: "reader", apiKey: "sk-ant-x" });
  assert.deepEqual(whoPays(null, true), { who: "owner" });
  assert.throws(() => whoPays(null, false), { message: "not_allowed" });
});

test("canGenerate: an own key or an allowed email", () => {
  const before = process.env.ALLOWED_EMAILS;
  try {
    process.env.ALLOWED_EMAILS = "";
    assert.equal(canGenerate("a@b.c", true), true);
    assert.equal(canGenerate("a@b.c", false), false);
    process.env.ALLOWED_EMAILS = "a@b.c";
    assert.equal(canGenerate("A@B.C", false), true);
  } finally {
    if (before === undefined) delete process.env.ALLOWED_EMAILS;
    else process.env.ALLOWED_EMAILS = before;
  }
});

test("ownerImagePayer: IMAGE_PROVIDER, else whichever key is set; IMAGE_MODEL rides along", () => {
  const env = (vars: Record<string, string>) => {
    for (const k of ["IMAGE_PROVIDER", "IMAGE_MODEL", "OPENAI_API_KEY", "GEMINI_API_KEY"]) delete process.env[k];
    Object.assign(process.env, vars);
  };
  env({});
  assert.equal(ownerImagePayer(), null);
  env({ GEMINI_API_KEY: "g" });
  assert.deepEqual(ownerImagePayer(), { provider: "google", apiKey: "g", model: undefined });
  env({ OPENAI_API_KEY: "o", GEMINI_API_KEY: "g", IMAGE_MODEL: "m" });
  assert.deepEqual(ownerImagePayer(), { provider: "openai", apiKey: "o", model: "m" });
  env({ OPENAI_API_KEY: "o", GEMINI_API_KEY: "g", IMAGE_PROVIDER: "google" });
  assert.equal(ownerImagePayer()?.provider, "google");
  env({ IMAGE_PROVIDER: "openai", GEMINI_API_KEY: "g" });
  assert.equal(ownerImagePayer(), null, "no key for the chosen provider");
});

test("normalizeKey: trims, then checks the shape", () => {
  assert.equal(normalizeKey("anthropic", "  sk-ant-abc\n"), "sk-ant-abc");
  assert.equal(normalizeKey("google", "\tAIzaabc "), "AIzaabc");
  assert.throws(() => normalizeKey("anthropic", "sk-proj-1"), /Anthropic key/);
  assert.throws(() => normalizeKey("openai", "sk-" + "a".repeat(300)), /too long/);
  assert.throws(() => normalizeKey("google", "AIza x"), /spaces/);
  assert.throws(() => normalizeKey("openai", "sk-a\nsk-b"), /spaces/);
  assert.throws(() => normalizeKey("openai", "sk-café"), /odd characters/);
  assert.throws(() => normalizeKey("openai", "  \n"), /Paste/);
  for (const bad of ["github", "toString", "__proto__", "constructor", ["anthropic"], 7, null]) {
    assert.throws(() => normalizeKey(bad as "openai", "sk-ant-abc"), /Unknown/, String(bad));
  }
});

// keyProblem asks each provider a question that costs nothing. `fetch` answers with `status` and remembers the request.
let status = 200;
let request = { url: "", headers: {} as Record<string, string> };
globalThis.fetch = async (input, init) => {
  const headers = new Headers(init?.headers);
  request = { url: String(input instanceof Request ? input.url : input), headers: Object.fromEntries(headers) };
  if (status === 0) throw new TypeError("fetch failed");
  return new Response(JSON.stringify({ data: [], error: { type: "authentication_error", message: "no" } }), {
    status,
    headers: { "content-type": "application/json" },
  });
};
const sent = () => request;
const problem = async (provider: "anthropic" | "openai" | "google", code: number) => {
  status = code;
  return keyProblem(provider, "the-key");
};

test("keyProblem: accepts a key the provider accepts", async () => {
  for (const provider of ["anthropic", "openai", "google"] as const) assert.equal(await problem(provider, 200), null);
});

test("keyProblem: 401 and 403 mean the provider didn't accept the key", async () => {
  for (const code of [401, 403]) {
    assert.equal(await problem("anthropic", code), "Anthropic didn't accept this key.");
    assert.equal(await problem("openai", code), "OpenAI didn't accept this key.");
    assert.equal(await problem("google", code), "Google didn't accept this key.");
  }
});

test("keyProblem: any other failure says to try again", async () => {
  const again = "Couldn't check the key just now. Please try again.";
  for (const code of [0, 400, 429, 500, 529]) {
    for (const provider of ["anthropic", "openai", "google"] as const) {
      assert.equal(await problem(provider, code), again);
    }
  }
});

test("keyProblem: sends the key in a header, never in the URL", async () => {
  await problem("openai", 200);
  assert.equal(sent().url, "https://api.openai.com/v1/models");
  assert.equal(sent().headers.authorization, "Bearer the-key");
  await problem("google", 200);
  assert.equal(sent().url, "https://generativelanguage.googleapis.com/v1beta/models");
  assert.equal(sent().headers["x-goog-api-key"], "the-key");
  await problem("anthropic", 200);
  assert.match(sent().url, /^https:\/\/api\.anthropic\.com\/v1\/models/);
  assert.equal(sent().headers.authorization, "Bearer the-key");
  assert.ok(!sent().url.includes("the-key"));
});

test("savedKeys asks only for the provider and hint, never the encrypted key", async () => {
  await savedKeys("u1");
  assert.equal(selected, "provider, hint");
});
