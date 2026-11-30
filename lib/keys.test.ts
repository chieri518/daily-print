import assert from "node:assert/strict";
import { test } from "node:test";

const SECRET = Buffer.alloc(32, 7).toString("base64");
process.env.API_KEY_SECRET = SECRET;
const { encryptKey, decryptKey, whoPays, ownerImagePayer } = await import("./keys.ts");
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
  process.env.ALLOWED_EMAILS = "";
  assert.equal(canGenerate("a@b.c", true), true);
  assert.equal(canGenerate("a@b.c", false), false);
  process.env.ALLOWED_EMAILS = "a@b.c";
  assert.equal(canGenerate("A@B.C", false), true);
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
