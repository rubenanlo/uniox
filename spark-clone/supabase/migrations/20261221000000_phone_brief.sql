-- The morning brief on the phone.
-- desktop_handover: what the Mac's "Sync with phone" hands the server beyond
-- Google grants: the Notion token (sealed with TOKEN_KEY), the person's name
-- on the Notion board, and the brief's language/role/time zone settings.
-- briefs: the latest brief made for each user (one row, replaced each time).
-- Both are read and written only by edge functions (service role): RLS is on
-- with no policies, so the phone's own key can't reach them.
create table if not exists public.desktop_handover (
  user_id uuid primary key references auth.users (id) on delete cascade,
  notion_token text,
  notion_me text,
  brief_settings jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.desktop_handover enable row level security;

create table if not exists public.briefs (
  user_id uuid primary key references auth.users (id) on delete cascade,
  day text not null,
  data jsonb not null,
  made_at bigint not null,
  since bigint
);
alter table public.briefs enable row level security;
