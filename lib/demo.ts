import { headers } from "next/headers";
import { canGenerate } from "./allowed.ts";
import { MAX_PAGES } from "./settings.ts";
import type { Reader } from "./supabase/server.ts";

// Demo day: visitors try Daily Print as guests, with no Google account (Supabase's anonymous sign-in, turned on in
// the Supabase dashboard for the day). A guest gives a name and email, then makes one paper of at most 2 pages.
// A paper started on this computer prints on its printer by itself; one started on a phone, through the tunnel, doesn't.
// On while DEMO=1 in .env.
export const demo = process.env.DEMO === "1";

// The most pages a reader's paper may have: 2 for a guest.
export const mostPages = (guest: boolean) => (guest ? 2 : MAX_PAGES);

// Whether the reader may start a paper: an invited reader any time, a guest on demo day until they have one.
// A paper that failed or was stopped doesn't count.
export async function mayGenerate(reader: Reader) {
  if (canGenerate(reader.email)) return true;
  if (!demo || !reader.guest) return false;
  const { count, error } = await reader.supabase
    .from("editions")
    .select("id", { count: "exact", head: true })
    .in("status", ["writing", "ready"]);
  if (error) throw error;
  return !count;
}

// Whether the request comes from this computer's own browser: not through the tunnel, which Cloudflare marks with cf-ray.
export async function onThisComputer() {
  const h = await headers();
  return !h.get("cf-ray") && /^(localhost|127\.0\.0\.1)(:|$)/.test(h.get("host") ?? "");
}
