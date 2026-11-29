import { log } from "@/lib/log";
import { scheduleNext, sweep } from "@/lib/printing/schedule";
import { settingsOrDefaults } from "@/lib/settings";
import { admin } from "@/lib/supabase/admin";

// The scheduler. Vercel calls this once a day (see vercel.json) to schedule each reader's next paper.
// Readers who save their settings get scheduled then too, so this is a safety net that keeps every day covered.
export async function GET(request: Request) {
  // Without a secret, the header to match would be "Bearer undefined", which anyone can send.
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    log.warn("Cron refused: bad secret");
    return new Response("Unauthorized", { status: 401 });
  }
  await sweep(); // first, so a lost paper doesn't stop its reader's next one being scheduled
  const { data: papers, error } = await admin().from("papers").select("user_id, settings");
  if (error) throw error;
  let failed = 0;
  for (const paper of papers) {
    // One reader's error (say, a bad time zone) mustn't stop everyone else's paper.
    await scheduleNext(paper.user_id, settingsOrDefaults(paper.settings)).catch((error) => {
      log.error({ userId: paper.user_id, err: error }, "Couldn't schedule a reader's paper");
      failed++;
    });
  }
  log.info({ scheduled: papers.length - failed, failed }, "Cron scheduled papers");
  return Response.json({ scheduled: papers.length - failed, failed });
}
