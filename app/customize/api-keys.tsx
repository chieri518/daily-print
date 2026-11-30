"use client";

import { useState, useTransition } from "react";
import { removeApiKey, saveApiKey } from "../actions";
import type { Provider } from "@/lib/keys";

export type SavedKey = { provider: Provider; hint: string }; // all the browser ever gets: never the key itself

// The reader's own API keys: Anthropic for the writing, and optionally OpenAI or Google for the comic.
export function ApiKeys({ keys }: { keys: SavedKey[] }) {
  return (
    <>
      <KeyBox
        title="Anthropic API key"
        help="Optional. Papers are made with your key, and charged to your Anthropic account. Set a monthly limit in the Anthropic Console."
        providers={{ anthropic: "Anthropic" }}
        saved={keys.find((k) => k.provider === "anthropic")}
      />
      <KeyBox
        title="Image key (optional)"
        help="For the comic strip. Without one, the paper has no comic."
        providers={{ openai: "OpenAI", google: "Google" }}
        saved={keys.find((k) => k.provider !== "anthropic")}
      />
    </>
  );
}

function KeyBox({
  title,
  help,
  providers,
  saved,
}: {
  title: string;
  help: string;
  providers: Partial<Record<Provider, string>>;
  saved?: SavedKey;
}) {
  const [provider, setProvider] = useState((saved?.provider ?? Object.keys(providers)[0]) as Provider);
  const [replacing, setReplacing] = useState(false);
  const [key, setKey] = useState("");
  const [error, setError] = useState("");
  const [pending, run] = useTransition();
  const entering = !saved || replacing;
  const several = Object.keys(providers).length > 1;

  const save = () =>
    run(async () => {
      try {
        const result = await saveApiKey(provider, key);
        setError(result.error ?? "");
        if (!result.error) setReplacing(false);
      } finally {
        setKey(""); // never kept after sending
      }
    });

  return (
    <div className="wide api-key">
      <b>{title}</b>
      {entering ? (
        <div className="api-key-entry">
          {several && (
            <select aria-label="Image provider" value={provider} onChange={(e) => setProvider(e.target.value as Provider)}>
              {Object.entries(providers).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          )}
          <input
            type="password"
            autoComplete="off"
            aria-label={title}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault(); // this sits inside the settings form: Enter must not save the settings
              if (key.trim() && !pending) save();
            }}
          />
          <button type="button" className="button" disabled={pending || !key.trim()} onClick={save}>
            {pending ? "Checking…" : "Save key"}
          </button>
          {replacing && (
            <button type="button" className="link" onClick={() => (setReplacing(false), setKey(""), setError(""))}>
              Cancel
            </button>
          )}
        </div>
      ) : (
        <p>
          Using your {several && `${providers[saved.provider]} `}key …{saved.hint}{" "}
          <button type="button" className="link" onClick={() => setReplacing(true)}>
            Replace
          </button>{" "}
          <button
            type="button"
            className="link"
            disabled={pending}
            onClick={() => run(async () => void (await removeApiKey(saved.provider)))}
          >
            Remove
          </button>
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <p className="muted">{help}</p>
    </div>
  );
}
