import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { fetchable, ogImage, photoFor } from "./extras/photo.ts";

const NYT = [{ name: "NYT", domain: "nytimes.com", on: true }];

test("ogImage reads og:image, then twitter:image, resolved against the page", () => {
  assert.equal(ogImage('<meta content="/i.jpg" property="og:image">', "https://nytimes.com/a"), "https://nytimes.com/i.jpg");
  assert.equal(
    ogImage(`<meta name='twitter:image' content='https://static01.nyt.com/t.jpg?w=1&amp;h=2'>`, "https://nytimes.com/a"),
    "https://static01.nyt.com/t.jpg?w=1&h=2",
  );
  assert.equal(ogImage('<meta name="description" content="/i.jpg"><title>x</title>', "https://nytimes.com/a"), null);
});

test("ogImage prefers og:image, reads unquoted values and entities, and skips a bad URL", () => {
  const page = "https://nytimes.com/a";
  assert.equal(ogImage('<meta name="twitter:image" content="/t.jpg"><meta property="og:image" content="/o.jpg">', page), "https://nytimes.com/o.jpg");
  assert.equal(ogImage("<meta property=og:image content=/u.jpg>", page), "https://nytimes.com/u.jpg");
  assert.equal(ogImage('<meta property="og:image" content="/e.jpg?a=1&#38;b=2">', page), "https://nytimes.com/e.jpg?a=1&b=2");
  assert.equal(ogImage('<meta property="og:image" content="https://[bad"><meta name="twitter:image" content="/t.jpg">', page), "https://nytimes.com/t.jpg");
});

test("fetchable allows only https on public hostnames, and pages only on enabled sites", () => {
  assert.equal(fetchable("https://www.nytimes.com/a", NYT), true);
  assert.equal(fetchable("https://static01.nyt.com/i.jpg", null), true);
  for (const bad of [
    "http://nytimes.com/a",
    "https://127.0.0.1/a",
    "https://2130706433/a", // 127.0.0.1 as a number
    "https://0x7f.1/a",
    "https://[::1]/a",
    "https://localhost/a",
    "https://localhost./a",
    "https://a.localhost/a",
    "https://intranet/a",
    "https://nytimes.com:8443/a",
    "javascript:alert(1)",
  ]) {
    assert.equal(fetchable(bad, null), false, bad);
  }
  assert.equal(fetchable("https://evil.com/a", NYT), false);
});

// Stubs fetch with a function from URL to response, and records every URL fetched.
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
function stub(respond: (url: string) => Response) {
  const fetched: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    fetched.push(String(input));
    return respond(String(input));
  }) as typeof fetch;
  return fetched;
}
const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });
const story = { sources: [{ name: "NYT", url: "https://www.nytimes.com/a" }] };
// The article at https://www.nytimes.com/a (or /b), and then `image` for any other URL.
const article = (image: () => Response) => (url: string) =>
  url.startsWith("https://www.nytimes.com/")
    ? new Response('<meta property="og:image" content="https://static01.nyt.com/i.jpg">')
    : image();
const jpeg = (bytes: number) => new Response(new Uint8Array(bytes), { headers: { "content-type": "image/jpeg" } });

test("photoFor refuses a redirect to a private address", async () => {
  const fetched = stub(() => redirect("https://127.0.0.1/"));
  assert.equal(await photoFor(story, NYT), null);
  assert.deepEqual(fetched, ["https://www.nytimes.com/a"]);
});

test("photoFor refuses a page that redirects off the reader's sites", async () => {
  const fetched = stub(() => redirect("https://evil.com/a"));
  assert.equal(await photoFor(story, NYT), null);
  assert.deepEqual(fetched, ["https://www.nytimes.com/a"]);
});

test("photoFor follows a relative redirect", async () => {
  const respond = article(() => jpeg(3));
  const fetched = stub((url) => (url === "https://www.nytimes.com/a" ? redirect("/b") : respond(url)));
  assert.equal((await photoFor(story, NYT))?.credit, "NYT");
  assert.deepEqual(fetched, ["https://www.nytimes.com/a", "https://www.nytimes.com/b", "https://static01.nyt.com/i.jpg"]);
});

test("photoFor refuses a photo over 3 MB", async () => {
  stub(article(() => jpeg(3 * 1024 * 1024 + 1)));
  assert.equal(await photoFor(story, NYT), null);
});

test("photoFor gives up after 3 redirects", async () => {
  const fetched = stub((url) => redirect(`${url}x`));
  assert.equal(await photoFor(story, NYT), null);
  assert.equal(fetched.length, 4);
});

test("photoFor returns the article's og:image as a data URL, credited", async () => {
  stub(article(() => jpeg(3)));
  const photo = await photoFor(story, NYT);
  assert.equal(photo?.credit, "NYT");
  assert.match(photo?.dataUrl ?? "", /^data:image\/jpeg;base64,/);
});

test("photoFor refuses an image a browser can't safely draw", async () => {
  for (const type of ["image/svg+xml", "image/heic", "image/tiff", "text/html"]) {
    stub(article(() => new Response("x", { headers: { "content-type": type } })));
    assert.equal(await photoFor(story, NYT), null, type);
  }
});
