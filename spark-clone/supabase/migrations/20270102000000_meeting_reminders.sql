-- Meeting reminders on the phone: each event keeps the minutes-before-start of
-- its Google pop-up notifications, and the reminders already pushed are noted
-- so the every-minute sync sends each one once.
alter table public.events add column if not exists reminders integer[] not null default '{}';

create table if not exists public.reminders_sent (
  user_id uuid not null references auth.users (id) on delete cascade,
  key text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, key)
);
-- Server only: RLS on with no policies.
alter table public.reminders_sent enable row level security;
