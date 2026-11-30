import assert from "node:assert/strict";
import { test } from "node:test";
import defaults from "../paper.json" with { type: "json" };
import { settingsOrDefaults } from "./settings.ts";
import { CATALOG, cleanSources, normalizeDomain, safeUrl } from "./sources.ts";

test("normalizeDomain reduces a URL to its domain", () => {
  assert.equal(normalizeDomain("https://www.NYTimes.com/section/world?x=1"), "nytimes.com");
  assert.equal(normalizeDomain("bbc.co.uk"), "bbc.co.uk");
  for (const bad of ["localhost", "127.0.0.1", "not a site", ""]) assert.equal(normalizeDomain(bad), null);
});

test("safeUrl keeps only http(s) URLs", () => {
  assert.equal(safeUrl("https://apnews.com/a"), "https://apnews.com/a");
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "/relative", "ftp://x.com/a"]) {
    assert.equal(safeUrl(bad), null);
  }
});

test("cleanSources keeps listed outlets, renamed, once each", () => {
  const list = [
    { name: "NYT", domain: "nytimes.com", on: true },
    { name: "FT", domain: "ft.com", on: false },
  ];
  const clean = (...urls: string[]) => cleanSources(urls.map((url) => ({ name: "Other", url })), list);
  assert.deepEqual(clean("https://www.nytimes.com/a", "https://nytimes.com/b"), [
    { name: "NYT", url: "https://www.nytimes.com/a" },
  ]);
  assert.deepEqual(clean("https://ft.com/x", "https://evilnytimes.com/x", "javascript:alert(1)"), []);
  assert.deepEqual(cleanSources([{ name: "New York Times", url: "https://www.nytimes.com/a" }], list), [
    { name: "NYT", url: "https://www.nytimes.com/a" },
  ]);
});

test("CATALOG is a short list of unique, valid domains", () => {
  assert.ok(CATALOG.length < 40);
  assert.ok(CATALOG.every((s) => s.on && normalizeDomain(s.domain) === s.domain));
  assert.equal(new Set(CATALOG.map((s) => s.domain)).size, CATALOG.length);
});

test("settingsOrDefaults gives old settings the catalog and drops the old lists", () => {
  const old = settingsOrDefaults({ ...defaults, trustedSources: ["x"], blockedSources: [] });
  assert.deepEqual(old.sources, CATALOG);
  assert.ok(!("trustedSources" in old));
});

test("settingsOrDefaults resets only a bad sources list", () => {
  const pages = defaults.pages.slice(0, 1); // not the default pages, to check they're kept
  const site = (domain: string) => ({ name: "X", domain, on: true });
  for (const sources of [
    [{ name: "X", domain: "x.com", on: false }], // none on
    [site("https://x.com")], // not a plain domain
    [site("x.com"), site("x.com")], // the same domain twice
    Array.from({ length: 65 }, (_, k) => site(`x${k}.com`)), // more than the search tool takes
  ]) {
    const settings = settingsOrDefaults({ ...defaults, name: "Mine", pages, sources });
    assert.equal(settings.name, "Mine");
    assert.deepEqual(settings.pages, pages);
    assert.deepEqual(settings.sources, CATALOG);
  }
});

test("settingsOrDefaults resets only bad pages, keeping the sources", () => {
  const sources = [{ name: "The Bugle", domain: "thebugle.com", on: true, custom: true as const }];
  const settings = settingsOrDefaults({ ...defaults, name: "Mine", sources, pages: "an old format" });
  assert.equal(settings.name, "Mine");
  assert.deepEqual(settings.sources, sources);
  assert.deepEqual(settings.pages, defaults.pages);
});
