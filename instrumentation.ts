import type { Instrumentation } from "next";

// Next calls this for every error a request throws (pages, routes and server actions).
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { log } = await import("@/lib/log");
  const path = request.path.split("?")[0]; // the query string can hold a sign-in code
  log.error({ err, path, method: request.method, route: context.routePath, kind: context.routeType }, "Request failed");
};
