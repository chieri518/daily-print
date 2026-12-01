"use server";

import { refresh, revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { start } from "workflow/api";
import { z } from "zod";
import { log } from "@/lib/log";
import { followedId, withIds, type Paper } from "@/lib/edition/editor";
import { MAX_FOLLOWED, Settings } from "@/lib/settings";
import { disconnect } from "@/lib/extras/google";
import { newPrinterKey } from "@/lib/printing/printer";
import { scheduleNext, sweep } from "@/lib/printing/schedule";
import { admin } from "@/lib/supabase/admin";
import { demo, mayGenerate, mostPages, onThisComputer } from "@/lib/demo";
import { MOST_EXTRAS, MOST_TOPICS, QUICK_EXTRAS, QUICK_TOPICS, quickPages } from "@/lib/quick-pages";
import { createClient, getReader, loadSettings, type Reader } from "@/lib/supabase/server";
import { today } from "@/lib/today";
import { makeEdition } from "@/workflows/edition";

async function requireReader() {
  const reader = await getReader();
  if (!reader) redirect("/");
  return reader;
}

export async function signIn() {
  const supabase = await createClient();
  const origin = (await headers()).get("origin");
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${origin}/auth/callback` },
  });
  if (error) throw error;
  redirect(data.url);
}

// Demo day (see lib/demo.ts): starts a guest session, keeping the visitor's name and email on it, then shows Customize.
const Guest = z.object({ name: z.string().trim().min(1).max(100), email: z.email().max(200) });

export async function startGuest(form: FormData) {
  if (!demo) throw new Error("Guest sign-in is off.");
  const data = Guest.parse({ name: form.get("name"), email: form.get("email") });
  const supabase = await createClient();
  const { error } = await supabase.auth.signInAnonymously({ options: { data } });
  if (error) throw error;
  log.info("Guest started");
  redirect("/customize");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/");
}

export async function saveSettings(json: string) {
  await writeSettings(await requireReader(), JSON.parse(json));
}

// Checks and saves the reader's settings, then schedules their next paper for the printer box (none if the print time
// is off, or for a guest).
async function writeSettings(reader: Reader, input: unknown) {
  const settings = Settings.parse(input);
  if (settings.pages.length > mostPages(reader.guest)) throw new Error(`Your paper can have at most ${mostPages(reader.guest)} pages.`);
  const { error } = await reader.supabase
    .from("papers")
    .upsert({ user_id: reader.id, settings, updated_at: new Date().toISOString() });
  if (error) throw error;
  log.info({ userId: reader.id, printTime: settings.printTime }, "Settings saved");
  await scheduleNext(reader.id, settings);
}

// Starts today's edition in the reader's time zone. It is written in the background and appears in the archive when ready.
export async function generate(form: FormData) {
  await startEdition(await requireReader(), String(form.get("timeZone")));
}

// Quick setup (a demo-day guest, see app/customize/quick-setup.tsx): saves the paper from its name, city and the sections
// the reader tapped, laid out for them (lib/quick-pages.ts), then starts it.
export async function makeQuickPaper(form: FormData) {
  const reader = await requireReader();
  const titles = form.getAll("section").map(String);
  const topics = QUICK_TOPICS.filter((s) => titles.includes(s.title));
  const extras = QUICK_EXTRAS.filter((s) => titles.includes(s.title));
  if (!topics.length || topics.length > MOST_TOPICS || extras.length > MOST_EXTRAS) {
    throw new Error(`Choose 1 to ${MOST_TOPICS} topics and up to ${MOST_EXTRAS} extras.`);
  }
  const timeZone = String(form.get("timeZone"));
  const current = await loadSettings(reader);
  const settings = {
    ...current,
    name: String(form.get("name")).trim(),
    location: String(form.get("location")).trim(),
    timeZone,
    pages: quickPages([...topics, ...extras], current.paperSize),
  };
  await writeSettings(reader, settings);
  await startEdition(reader, timeZone);
  redirect("/");
}

async function startEdition(reader: Reader, timeZone: string) {
  if (!(await mayGenerate(reader))) {
    log.warn({ userId: reader.id }, "Generate refused: account not allowed");
    throw new Error(reader.guest ? "Each guest makes one paper." : "Your account isn't allowed to generate editions yet.");
  }
  // One paper at a time: a double-click or a second tab would otherwise pay for two. A stuck one doesn't count.
  await sweep(reader.id);
  const { count } = await reader.supabase
    .from("editions")
    .select("id", { count: "exact", head: true })
    .eq("status", "writing");
  if (count) {
    log.warn({ userId: reader.id }, "Generate refused: a paper is already being written");
    throw new Error("A paper is already being written. It appears on the Paper page when it's ready.");
  }
  const settings = await loadSettings(reader);
  const { date, day } = today(timeZone);
  const { data, error } = await reader.supabase
    .from("editions")
    .insert({ user_id: reader.id, day })
    .select("id")
    .single();
  if (error) throw error;
  const print = demo && (await onThisComputer()); // demo day: a paper made on the laptop prints there
  await start(makeEdition, [data.id, reader.id, settings, date, day, print]);
  log.info({ userId: reader.id, editionId: data.id }, "Edition started");
  revalidatePath("/", "layout"); // the Paper and Editions pages
}

// Remembers a hard term the reader knows (the ✓ on the Paper page), so it's never explained again.
export async function knowWord(word: string) {
  const reader = await requireReader();
  const { error } = await reader.supabase
    .from("known_words")
    .upsert({ user_id: reader.id, word: word.toLowerCase() }, { ignoreDuplicates: true });
  if (error) throw error;
  log.debug({ userId: reader.id }, "Word known");
}

// Stops an edition that's scheduled or being written. The workflow sees the new status before its next step and quits.
// This works even when the workflow was lost, so an edition never stays "writing" forever.
export async function stopEdition(id: string) {
  const reader = await requireReader();
  const { error } = await reader.supabase.from("editions").select("id").eq("id", id).single(); // only your own
  if (error) throw error;
  const stopped = await admin()
    .from("editions")
    .update({ status: "stopped" })
    .eq("id", id)
    .in("status", ["scheduled", "writing"]);
  if (stopped.error) throw stopped.error;
  log.info({ userId: reader.id, editionId: id }, "Edition stopped");
  revalidatePath("/", "layout"); // the Paper and Editions pages
}

// Follows a story from one of the reader's editions, or stops following it. Updates on followed stories go in Your
// Desk; an update there stands for the story it updates. Returns false if the reader already follows the most allowed.
export async function follow(editionId: string, storyId: string, on: boolean) {
  const reader = await requireReader();
  const { data, error } = await reader.supabase.from("editions").select("content").eq("id", editionId).single();
  if (error) throw error;
  const pages = withIds((data.content as Paper).pages, editionId);
  const story = pages.flatMap((p) => p.sections.flatMap((s) => s.stories)).find((s) => s.id === storyId);
  if (!story) throw new Error("That story isn't in this edition.");
  const followed = () => reader.supabase.from("followed_stories");
  if (on) {
    const { count } = await followed().select("story_id", { count: "exact", head: true });
    if ((count ?? 0) >= MAX_FOLLOWED) return false;
    const row = { user_id: reader.id, story_id: followedId(story), headline: story.headline, deck: story.deck };
    const { error } = await followed().upsert(row, { ignoreDuplicates: true });
    if (error) throw error;
  } else {
    const { error } = await followed().delete().eq("story_id", followedId(story));
    if (error) throw error;
  }
  log.info({ userId: reader.id, storyId: followedId(story) }, on ? "Story followed" : "Story unfollowed");
  refresh(); // the Paper page, with the new follow buttons
  return true;
}

// Stops reading birthdays from the reader's Google Calendar, and tells Google to cancel the access.
export async function disconnectGoogle() {
  const reader = await requireReader();
  const db = admin();
  const { data } = await db.from("google_connections").select("refresh_token").eq("user_id", reader.id).maybeSingle();
  if (data) await disconnect(data.refresh_token);
  const { error } = await db.from("google_connections").delete().eq("user_id", reader.id);
  if (error) throw error;
  log.info({ userId: reader.id }, "Google disconnected");
}

// Makes a new key for the reader's printer box, replacing any old one. It's shown once; only its hash is kept.
export async function createPrinterKey() {
  const reader = await requireReader();
  const { key, hash } = newPrinterKey();
  const { error } = await admin()
    .from("printers")
    .upsert({ user_id: reader.id, key_hash: hash, last_seen_at: null, created_at: new Date().toISOString() });
  if (error) throw error;
  log.info({ userId: reader.id }, "Printer key made");
  return key;
}
