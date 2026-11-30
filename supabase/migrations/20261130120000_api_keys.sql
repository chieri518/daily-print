-- Readers' own API keys, encrypted by the app (lib/keys.ts): one Anthropic key, and one image key from OpenAI or Google.
create table public.api_keys (
  user_id uuid not null references auth.users on delete cascade,
  provider text not null check (provider in ('anthropic', 'openai', 'google')),
  encrypted_key text not null, -- <iv>.<tag>.<ciphertext>, each base64url
  hint text not null, -- the last 4 characters, to show which key is saved
  updated_at timestamptz not null default now(),
  primary key (user_id, provider)
);

-- No policies, and all privileges revoked from anon and authenticated (the project's default privileges grant them,
-- TRUNCATE included, which row-level security doesn't cover): only the server's service role can reach this table.
alter table public.api_keys enable row level security;
revoke all on public.api_keys from anon, authenticated;
grant all on public.api_keys to service_role;
