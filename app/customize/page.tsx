import { redirect } from "next/navigation";
import { Customizer } from "./customizer";
import { QuickSetup } from "./quick-setup";
import { mayGenerate, mostPages } from "@/lib/demo";
import { admin } from "@/lib/supabase/admin";
import { getReader, loadSettings } from "@/lib/supabase/server";

export default async function CustomizePage({
  searchParams,
}: {
  searchParams: Promise<{ google?: string; layout?: string }>;
}) {
  const reader = await getReader();
  if (!reader) redirect("/");
  const { google, layout } = await searchParams;

  // A guest starts with quick setup (?layout=1 is the full page editor). Once their paper is made, there's nothing to set.
  if (reader.guest && !layout) {
    if (!(await mayGenerate(reader))) redirect("/");
    const { data } = await reader.supabase.auth.getClaims();
    const first = String(data?.claims.user_metadata?.name ?? "").trim().split(" ")[0];
    return (
      <>
        <h1>Make your paper</h1>
        <QuickSetup name={first ? `The ${first} Times` : "My Daily Paper"} location={(await loadSettings(reader)).location} />
      </>
    );
  }
  const db = admin();
  const { data } = await db.from("google_connections").select("user_id").eq("user_id", reader.id).maybeSingle();
  const { data: printer } = await db.from("printers").select("last_seen_at").eq("user_id", reader.id).maybeSingle();
  return (
    <>
      <h1>Customize</h1>
      {google === "failed" && <p className="muted">Connecting Google Calendar didn't work. Please try again.</p>}
      <Customizer
        initial={await loadSettings(reader)}
        googleConnected={!!data}
        printer={printer && { lastSeenAt: printer.last_seen_at }}
        guest={reader.guest}
        maxPages={mostPages(reader.guest)}
      />
    </>
  );
}
