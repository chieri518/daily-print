import { z } from "zod";

// The news sites a reader's editor may search and cite.

const HOSTNAME = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

// A site's plain domain from a domain or URL a reader typed ("https://www.NYTimes.com/world" gives "nytimes.com"), or
// null if it isn't a public hostname.
export function normalizeDomain(input: string) {
  const domain = input
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    .replace(/[/?#:].*$/, "")
    .replace(/^www\./, "");
  return isHostname(domain) ? domain : null;
}

// A public hostname: dotted, letters in the last part, so never an IP address or "localhost".
export const isHostname = (host: string) => HOSTNAME.test(host);

// The URL if it's http(s), else null. Story sources are model output, so only this may reach an href.
export function safeUrl(url: string) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

export const Source = z.object({
  name: z.string().trim().min(1).max(40), // the short name printed in citations
  domain: z.string().refine((d) => normalizeDomain(d) === d, "Use a plain domain like nytimes.com"),
  on: z.boolean(),
  custom: z.literal(true).optional(), // added by the reader, not from the catalog
});
export type Source = z.infer<typeof Source>;

const outlets: [string, string][] = [
  ["AP", "apnews.com"],
  ["Reuters", "reuters.com"],
  ["BBC", "bbc.com"],
  ["NPR", "npr.org"],
  ["PBS", "pbs.org"],
  ["NYT", "nytimes.com"],
  ["WSJ", "wsj.com"],
  ["Washington Post", "washingtonpost.com"],
  ["The Guardian", "theguardian.com"],
  ["Al Jazeera", "aljazeera.com"],
  ["FT", "ft.com"],
  ["Bloomberg", "bloomberg.com"],
  ["The Economist", "economist.com"],
  ["Forbes", "forbes.com"],
  ["CNBC", "cnbc.com"],
  ["Axios", "axios.com"],
  ["Politico", "politico.com"],
  ["The Atlantic", "theatlantic.com"],
  ["Nature", "nature.com"],
  ["Science", "science.org"],
  ["Scientific American", "scientificamerican.com"],
  ["Ars Technica", "arstechnica.com"],
  ["The Verge", "theverge.com"],
  ["Wired", "wired.com"],
  ["ESPN", "espn.com"],
  ["Variety", "variety.com"],
];

// Established, widely trusted outlets covering the preset sections. Every reader starts with all of them on.
export const CATALOG: Source[] = outlets.map(([name, domain]) => ({ name, domain, on: true }));

export const enabledDomains = (list: Source[]) => list.filter((s) => s.on).map((s) => s.domain);

// The enabled source a hostname belongs to, on its domain or a subdomain of it.
export const outletFor = (host: string, list: Source[]) =>
  list.find((s) => s.on && (host === s.domain || host.endsWith(`.${s.domain}`)));

// A story's sources limited to safe URLs on the reader's enabled sites, named as in the list, one per outlet.
export function cleanSources(sources: { name: string; url: string }[], list: Source[]) {
  const clean: { name: string; url: string }[] = [];
  for (const { url } of sources) {
    const safe = safeUrl(url);
    if (!safe) continue;
    const outlet = outletFor(new URL(safe).hostname, list);
    if (outlet && !clean.some((c) => c.name === outlet.name)) clean.push({ name: outlet.name, url: safe });
  }
  return clean;
}
