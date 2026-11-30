import { AsyncLocalStorage } from "node:async_hooks";
import pino from "pino";

const onVercel = Boolean(process.env.VERCEL);
const context = new AsyncLocalStorage<Record<string, unknown>>();
const secrets = ["refresh_token", "access_token", "client_secret", "key", "apiKey", "authorization", "cookie", "token"];

// On Vercel the platform collects standard output (file descriptor 1);
// elsewhere we write logs/daily-print.log. Both are synchronous so a crash
// or a function killed at its time limit can't lose the last lines.
const destination = pino.destination({ dest: onVercel ? 1 : "logs/daily-print.log", mkdir: !onVercel, sync: true });

export const log = pino(
  {
    mixin: () => ({ ...context.getStore() }),
    level: process.env.LOG_LEVEL || (onVercel ? "info" : "debug"),
    redact: {
      paths: secrets.flatMap((key) => [key, `*.${key}`]),
      censor: "[Redacted]",
    },
  },
  destination,
);

// Logs what the paper is working on, and how long each part took.
// Lines logged while a step runs carry its fields.
export async function step<T>(label: string, work: () => Promise<T>, fields: Record<string, unknown> = {}): Promise<T> {
  return context.run({ ...context.getStore(), ...fields }, async () => {
    const start = Date.now();
    log.debug({ step: label }, `${label}: started`);
    try {
      const result = await work();
      const ms = Date.now() - start;
      log.info({ step: label, ms }, `${label}: finished in ${(ms / 1000).toFixed(1)}s`);
      return result;
    } catch (err) {
      log.error({ step: label, ms: Date.now() - start, err }, `${label}: failed`);
      throw err;
    }
  });
}
