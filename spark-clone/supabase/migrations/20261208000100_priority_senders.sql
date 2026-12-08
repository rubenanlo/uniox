-- Priority senders shared with the Mac. The source of truth is Gmail's
-- "Uniox/Priority" label (the Mac mirrors its list there); this table is the
-- phone's read of it, kept in step by the sync and the mail function.
create table public.priority_senders (
  user_id uuid not null references auth.users (id) on delete cascade,
  email text not null,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  primary key (user_id, email)
);
alter table public.priority_senders enable row level security;
create policy "own priority senders" on public.priority_senders for select using (user_id = (select auth.uid()));
