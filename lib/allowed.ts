// Each edition costs real money (Claude and pictures). Readers who saved their own Anthropic key pay for their papers;
// everyone else needs their email in ALLOWED_EMAILS, and then the owner pays. Anyone else can sign in and customize,
// but not more. Editions are made by pressing Generate, or every morning for the printer box.
export function canGenerate(email: string | undefined, hasOwnKey: boolean) {
  const allowed = (process.env.ALLOWED_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase());
  return hasOwnKey || (!!email && allowed.includes(email.toLowerCase()));
}
