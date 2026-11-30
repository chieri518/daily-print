import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// Refreshes the reader's Supabase session on every request, so sign-in doesn't expire mid-visit.
export async function proxy(request: NextRequest) {
  // Demo day: the poster's QR code points at the deployed app, so every visitor goes on to the demo running on the
  // laptop (its tunnel's address, see lib/demo.ts). Temporary (307), so browsers don't remember it after the day.
  const demoUrl = process.env.DEMO_URL;
  if (demoUrl) return NextResponse.redirect(new URL(request.nextUrl.pathname + request.nextUrl.search, demoUrl), 307);

  let response = NextResponse.next({ request });
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
          Object.entries(headers).forEach(([key, value]) => response.headers.set(key, value));
        },
      },
    },
  );
  await supabase.auth.getClaims();
  return response;
}

export const config = {
  // Skip static files, the workflow runtime's own routes, and routes called by machines (the printer box, the scheduler),
  // which have no session to refresh.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.well-known/workflow/|api/printer|api/cron).*)"],
};
