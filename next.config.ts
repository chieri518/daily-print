import type { NextConfig } from "next";
import { withWorkflow } from "workflow/next";

const nextConfig: NextConfig = {
  // Demo day: phones reach `npm run dev` on the laptop through a Cloudflare tunnel (see lib/demo.ts).
  allowedDevOrigins: ["*.trycloudflare.com"],
  devIndicators: process.env.DEMO === "1" ? false : undefined, // visitors shouldn't see Next's developer tools button
  // Vercel uploads only the files a route is traced to use, and the trace misses two the PDF step reads at run time:
  // playwright-core's browsers.json (without it every page fails to load) and the Chromium build in
  // @sparticuz/chromium/bin.
  outputFileTracingIncludes: {
    "/**": ["./node_modules/playwright-core/browsers.json", "./node_modules/@sparticuz/chromium/bin/**"],
  },
};

export default withWorkflow(nextConfig);
