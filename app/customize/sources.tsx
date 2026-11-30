"use client";

import { useState } from "react";
import { CATALOG, normalizeDomain, type Source } from "@/lib/sources";

// The sites the editor may search and cite: switch them on and off, remove them, add from the catalog or add your own.
export function SourcesList({ sources, onChange }: { sources: Source[]; onChange: (sources: Source[]) => void }) {
  const [pick, setPick] = useState("");
  const [name, setName] = useState("");
  const [site, setSite] = useState("");
  const [error, setError] = useState("");

  const onCount = sources.filter((s) => s.on).length;
  const available = CATALOG.filter((c) => !sources.some((s) => s.domain === c.domain));
  const chosen = available.find((c) => c.domain === pick) ?? available[0];

  const add = (source: Source) => {
    onChange([...sources, source]);
    setError("");
  };
  const addCustom = () => {
    const domain = normalizeDomain(site);
    if (!domain) return setError("That doesn't look like a website address.");
    if (sources.some((s) => s.domain === domain)) return setError("That site is already in your list.");
    add({ name: (name.trim() || domain).slice(0, 40), domain, on: true, custom: true });
    setName("");
    setSite("");
  };
  // Enter in the site fields adds the site rather than saving the whole form.
  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    addCustom();
  };

  return (
    <div className="wide sources-list">
      <b>Sources</b>
      <p className="muted">The editor only searches these sites, and every story links to what it used.</p>
      <p className="muted">Have a Local News section? Add your local paper.</p>
      <ul>
        {sources.map((s) => {
          const last = s.on && onCount === 1;
          return (
            <li key={s.domain}>
              <label>
                <input
                  type="checkbox"
                  checked={s.on}
                  disabled={last}
                  onChange={(e) => onChange(sources.map((x) => (x === s ? { ...x, on: e.target.checked } : x)))}
                />
                {s.name} <span className="muted">{s.domain}</span>
                {s.custom && <span className="muted"> · added by you</span>}
              </label>
              <button
                type="button"
                className="link"
                disabled={last}
                aria-label={`Delete ${s.name}`}
                onClick={() => onChange(sources.filter((x) => x !== s))}
              >
                Delete
              </button>
            </li>
          );
        })}
      </ul>
      {onCount === 1 && <p className="muted">Keep at least one source on.</p>}
      {available.length > 0 && (
        <div className="source-add">
          <select aria-label="Add a news site" value={chosen.domain} onChange={(e) => setPick(e.target.value)}>
            {available.map((c) => (
              <option key={c.domain} value={c.domain}>
                {c.name} ({c.domain})
              </option>
            ))}
          </select>
          <button type="button" className="button" aria-label={`Add ${chosen.name}`} onClick={() => add(chosen)}>
            Add
          </button>
        </div>
      )}
      <div className="source-add">
        <input
          aria-label="Site name"
          placeholder="Another site: name"
          value={name}
          maxLength={40}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={onEnter}
        />
        <input
          aria-label="Site address"
          placeholder="address, e.g. thebugle.com"
          value={site}
          onChange={(e) => setSite(e.target.value)}
          onKeyDown={onEnter}
        />
        <button type="button" className="button" aria-label="Add another site" onClick={addCustom}>
          Add
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
