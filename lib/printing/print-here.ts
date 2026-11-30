import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { log } from "../log.ts";

// Sends a PDF to this computer's default printer (on demo day, papers made on the laptop print by themselves).
// A printer problem is logged and never fails the paper, which is saved already.
export async function printHere(pdf: Uint8Array, title: string) {
  try {
    const run = promisify(execFile)("lp", ["-t", title]);
    run.child.stdin?.end(pdf); // with no file named, lp prints what it reads
    const { stdout } = await run;
    log.info({ job: stdout.trim() }, "Sent the paper to this computer's printer");
  } catch (err) {
    log.warn({ err }, "Couldn't print the paper on this computer");
  }
}
