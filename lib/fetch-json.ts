// Fetches a JSON reply. A failed request throws the service's own reason: OAuth's error_description, an error's
// message ({ error: { message } }, as OpenAI and Google send it), Open-Meteo's reason, a bare error string, or the
// HTTP status.
export async function fetchJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const json = await response.json();
  if (!response.ok) {
    const { error, error_description, reason } = json;
    const message = error_description ?? error?.message ?? reason ?? (typeof error === "string" ? error : null);
    throw new Error(message ?? response.statusText);
  }
  return json;
}
