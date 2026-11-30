// The front-page photo: the og:image of one of the chosen story's cited articles, credited to its outlet ("Photo: NYT").
// Model output decides these URLs, so every fetch is guarded against reaching private addresses (SSRF): https only, a
// public hostname, the page on one of the reader's enabled sites, redirects followed by hand and checked the same way,
// and a time limit and byte cap on each fetch.

import { log } from "../log.ts";
import type { Edition } from "../edition/editor.ts";
import { illustratedSpot } from "../edition/space.ts";
import { drawPictures } from "./illustrate.ts";
import type { Layout } from "../paper/newspaper.tsx";
import type { Settings } from "../settings.ts";
import { isHostname, outletFor, type Source } from "../sources.ts";

const MB = 1024 * 1024;
const MOST_REDIRECTS = 3;

// The paper's pictures, at the same time: the front-page photo, and the comic, drawn by an image model.
export async function getPictures(settings: Settings, edition: Edition): Promise<Layout["pictures"]> {
  const [photo, { comic }] = await Promise.all([frontPhoto(settings, edition), drawPictures(settings, edition)]);
  return { illustration: photo?.dataUrl ?? null, photoCredit: photo?.credit, comic };
}

// The photo for the story the editor chose for the front page's picture, or null if it chose none.
function frontPhoto(settings: Settings, edition: Edition) {
  const spot = illustratedSpot(settings);
  if (spot < 0 || !edition.illustration.headline) return null;
  const section = settings.pages[0].slots.slice(0, spot).filter(Boolean).length; // the editor skips empty spots
  const story = edition.pages[0]?.sections[section]?.stories.find((s) => s.headline === edition.illustration.headline);
  return story ? photoFor(story, settings.sources) : null;
}

// Tries the story's sources in order, and returns the first one's photo. Never throws: a paper without a photo still
// prints.
export async function photoFor(story: { sources: { name: string; url: string }[] }, list: Source[]) {
  for (const source of story.sources) {
    try {
      const page = await follow(source.url, list);
      const html = new TextDecoder().decode((await read(page.response, 2 * MB)).bytes);
      const src = ogImage(html, page.url);
      if (!src) throw new Error("The page has no og:image");
      const { response } = await follow(src, null); // images are often on other hosts (CDNs)
      const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
      // Only types every browser draws. SVG is left out: it can hold scripts, and news photos are never SVG.
      if (!/^image\/(jpeg|png|webp|gif|avif)$/.test(type)) {
        await response.body?.cancel();
        throw new Error(`Not a photo: ${type || "no type"}`);
      }
      const image = await read(response, 3 * MB);
      if (!image.whole) throw new Error("The photo is over 3 MB");
      return { dataUrl: `data:${type};base64,${image.bytes.toString("base64")}`, credit: source.name };
    } catch (error) {
      log.warn({ url: source.url, err: error }, `No photo from ${source.name}`);
    }
  }
  return null;
}

// The page's og:image (or else twitter:image) URL, or null. A small regex over its <meta> tags: no HTML parser, and no
// script runs. Attribute values may be in double quotes, single quotes or none.
export function ogImage(html: string, pageUrl: string) {
  const tags = html.match(/<meta\s[^>]*>/gi) ?? [];
  const attribute = (tag: string, name: string) =>
    tag
      .match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i"))
      ?.slice(1)
      .find((v) => v !== undefined);
  for (const key of ["og:image", "twitter:image"]) {
    for (const tag of tags) {
      const content = attribute(tag, "content");
      if (!content || ![attribute(tag, "property"), attribute(tag, "name")].includes(key)) continue;
      try {
        return new URL(decode(content.trim()), pageUrl).href;
      } catch {
        continue; // try the next tag
      }
    }
  }
  return null;
}

// Decodes the HTML entities found in URLs: &amp;, &quot; and numbered ones like &#38; or &#x26;.
const decode = (text: string) =>
  text.replace(/&(?:(amp)|(quot)|#(\d+)|#x([\da-f]+));/gi, (_, amp, quot, dec, hex) =>
    amp ? "&" : quot ? '"' : String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16)),
  );

// Whether a URL is safe to fetch: https, on the default port, and a public hostname (never an IP address, which the
// URL parser writes out in full however it was typed, or localhost). With a list, the host must be one of its enabled
// sites (for pages).
export function fetchable(url: string, list: Source[] | null) {
  try {
    const { protocol, port, hostname } = new URL(url);
    if (protocol !== "https:" || port || !isHostname(hostname) || hostname.endsWith(".localhost")) return false;
    return !list || !!outletFor(hostname, list);
  } catch {
    return false;
  }
}

// Fetches a URL, following up to 3 redirects by hand so that every hop is checked. The 5 seconds cover the redirects
// and reading the body. Returns the response and the URL it came from.
async function follow(url: string, list: Source[] | null) {
  const signal = AbortSignal.timeout(5000);
  for (let hop = 0; hop <= MOST_REDIRECTS; hop++) {
    if (!fetchable(url, list)) throw new Error(`Not safe to fetch: ${url}`);
    const response = await fetch(url, { redirect: "manual", signal, headers: { "User-Agent": "DailyPrint" } });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      url = new URL(location, url).href;
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`${response.status} from ${url}`);
    }
    return { response, url };
  }
  throw new Error(`More than ${MOST_REDIRECTS} redirects`);
}

// Reads at most `limit` bytes of a response, and whether that was all of it. Stops downloading past the limit.
async function read(response: Response, limit: number) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    chunks.push(chunk);
    size += chunk.length;
    if (size > limit) break;
  }
  return { bytes: Buffer.concat(chunks).subarray(0, limit), whole: size <= limit };
}
