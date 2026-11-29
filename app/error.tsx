"use client";

// Readers see a plain sentence. The technical error is logged on the server (instrumentation.ts).
export default function Error({ reset }: { reset: () => void }) {
  return (
    <>
      <h1>Something went wrong</h1>
      <p className="muted">Please try again.</p>
      <button className="button" onClick={reset}>Try again</button>
    </>
  );
}
