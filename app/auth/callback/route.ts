import { NextResponse } from "next/server";
import { log } from "@/lib/log";
import { createClient } from "@/lib/supabase/server";

// Google sends the reader back here after sign-in. Exchanging the code sets the session cookie.
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) log.warn({ err: error }, "Sign-in failed");
  }
  return NextResponse.redirect(origin);
}
