-- Structured search for the phone's search modal: emails by words, sender,
-- recipient, subject and attached file names. Runs as the caller, so the
-- "own messages" / "own threads" row policies keep it to their own mail.
-- Callers pass plain text; % and _ are treated as literals.
create or replace function public.search_messages(
  q text default null,
  from_q text default null,
  to_q text default null,
  subject_q text default null,
  file_q text default null,
  with_files boolean default false,
  invites_only boolean default false,
  lim integer default 200
)
returns table (
  id text,
  thread_id text,
  account_id uuid,
  date bigint,
  from_addr jsonb,
  attachments jsonb,
  subject text
)
language sql
stable
security invoker
set search_path = public
as $$
  with p as (
    select
      nullif('%' || replace(replace(replace(trim(coalesce(q, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%', '%%') as q,
      nullif('%' || replace(replace(replace(trim(coalesce(from_q, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%', '%%') as f,
      nullif('%' || replace(replace(replace(trim(coalesce(to_q, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%', '%%') as t,
      nullif('%' || replace(replace(replace(trim(coalesce(subject_q, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%', '%%') as s,
      nullif('%' || replace(replace(replace(trim(coalesce(file_q, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%', '%%') as fl
  )
  select m.id, m.thread_id, m.account_id, m.date, m.from_addr, m.attachments, t.subject
  from public.messages m
  join public.threads t on t.id = m.thread_id
  cross join p
  where (p.q is null
      or t.subject ilike p.q
      or m.snippet ilike p.q
      or m.body_text ilike p.q
      or m.from_addr ->> 'name' ilike p.q
      or m.from_addr ->> 'email' ilike p.q
      or exists (select 1 from jsonb_array_elements(m.attachments) a where a ->> 'filename' ilike p.q))
    and (p.f is null or m.from_addr ->> 'name' ilike p.f or m.from_addr ->> 'email' ilike p.f)
    and (p.t is null or exists (
      select 1 from jsonb_array_elements(m.to_addrs || m.cc_addrs) a
      where a ->> 'name' ilike p.t or a ->> 'email' ilike p.t))
    and (p.s is null or t.subject ilike p.s)
    and (p.fl is null or exists (select 1 from jsonb_array_elements(m.attachments) a where a ->> 'filename' ilike p.fl))
    and (not with_files or jsonb_array_length(m.attachments) > 0)
    and (not invites_only or m.invite is not null)
  order by m.date desc
  limit least(greatest(lim, 1), 500);
$$;

grant execute on function public.search_messages(text, text, text, text, text, boolean, boolean, integer) to authenticated;
