// Readers' API keys: encrypted here with AES-256-GCM before they reach the database, and the one place that decides
// who pays for a call. Plaintext keys are never logged, returned to pages or passed between workflow steps.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { FatalError } from "workflow";
import { canGenerate } from "./allowed.ts";
import { admin } from "./supabase/admin.ts";

export type Provider = "anthropic" | "openai" | "google";
// Who pays for Claude. A reader always comes with their key: the Anthropic SDK falls back to the owner's
// ANTHROPIC_API_KEY when it's given none.
export type Payer = { who: "reader"; apiKey: string } | { who: "owner" };
// Who pays for pictures. `model` is set only for the owner's (IMAGE_MODEL); a reader's key uses its provider's default.
export type ImagePayer = { provider: "openai" | "google"; apiKey: string; model?: string } | null; // null: no pictures

// Why a paper failed, when it's about paying for it: the message of a FatalError, saved on the edition and told to the
// reader on the Editions page.
export const REASONS = ["key_refused", "not_allowed"] as const;
export const isReason = (message: unknown) => (REASONS as readonly unknown[]).includes(message);

function secret() {
  const bytes = Buffer.from(process.env.API_KEY_SECRET ?? "", "base64");
  if (bytes.length !== 32) throw new Error("API_KEY_SECRET must be 32 bytes in base64");
  return bytes;
}

// The reader and provider are authenticated data, so a ciphertext copied to another row won't decrypt.
const aad = (userId: string, provider: Provider) => Buffer.from(`${userId}:${provider}`);

// Stored as `<iv>.<tag>.<ciphertext>`, each base64url.
export function encryptKey(userId: string, provider: Provider, key: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secret(), iv, { authTagLength: 16 });
  cipher.setAAD(aad(userId, provider));
  const data = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((part) => part.toString("base64url")).join(".");
}

export function decryptKey(userId: string, provider: Provider, stored: string) {
  const [iv, tag, data] = stored.split(".").map((part) => Buffer.from(part, "base64url"));
  if (tag?.length !== 16) throw new Error("Stored key is malformed");
  const decipher = createDecipheriv("aes-256-gcm", secret(), iv, { authTagLength: 16 });
  decipher.setAAD(aad(userId, provider));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

// What Customize may show: which keys a reader has, and the last 4 characters of each. Never `encrypted_key`.
export async function savedKeys(userId: string) {
  const { data, error } = await admin().from("api_keys").select("provider, hint").eq("user_id", userId);
  if (error) throw error;
  return data as { provider: Provider; hint: string }[];
}

// Whether the reader saved an Anthropic key (even one that has since stopped working).
export async function hasOwnKey(userId: string) {
  return (await savedKeys(userId)).some((k) => k.provider === "anthropic");
}

// The reader's saved key for one of `providers`, decrypted, or null. Any failure throws: never a fallback to the owner.
async function readerKey(userId: string, providers: Provider[]) {
  const { data, error } = await admin()
    .from("api_keys")
    .select("provider, encrypted_key")
    .eq("user_id", userId)
    .in("provider", providers)
    .order("provider") // deterministic if a reader somehow has both image keys
    .limit(1);
  if (error) throw error;
  const row = data[0] as { provider: Provider; encrypted_key: string } | undefined;
  return row && { provider: row.provider, apiKey: decryptKey(userId, row.provider, row.encrypted_key) };
}

// Whether the owner pays for this reader: only when they're in ALLOWED_EMAILS.
async function ownerPays(userId: string) {
  const { data, error } = await admin().auth.admin.getUserById(userId);
  if (error) throw error; // fail closed
  return canGenerate(data.user?.email, false);
}

// The reader's own key if they saved one, else the owner's if the reader is allowed, else not at all.
export function whoPays(saved: string | null, allowed: boolean): Payer {
  if (saved) return { who: "reader", apiKey: saved };
  if (allowed) return { who: "owner" };
  throw new FatalError("not_allowed");
}

// The owner's image provider and key from the environment, or null: IMAGE_PROVIDER picks one, else whichever key is set.
export function ownerImagePayer(): ImagePayer {
  const { IMAGE_PROVIDER, IMAGE_MODEL, OPENAI_API_KEY, GEMINI_API_KEY } = process.env;
  const provider = IMAGE_PROVIDER || (OPENAI_API_KEY ? "openai" : GEMINI_API_KEY && "google");
  const apiKey = provider === "openai" ? OPENAI_API_KEY : provider === "google" ? GEMINI_API_KEY : undefined;
  return apiKey ? { provider: provider as "openai" | "google", apiKey, model: IMAGE_MODEL || undefined } : null;
}

export async function payerFor(userId: string, kind: "anthropic"): Promise<Payer>;
export async function payerFor(userId: string, kind: "image"): Promise<ImagePayer>;
export async function payerFor(userId: string, kind: "anthropic" | "image"): Promise<Payer | ImagePayer> {
  if (kind === "anthropic") {
    const saved = await readerKey(userId, ["anthropic"]);
    return whoPays(saved?.apiKey ?? null, !saved && (await ownerPays(userId)));
  }
  const saved = await readerKey(userId, ["openai", "google"]);
  if (saved) return { provider: saved.provider as "openai" | "google", apiKey: saved.apiKey };
  return (await ownerPays(userId)) ? ownerImagePayer() : null;
}
