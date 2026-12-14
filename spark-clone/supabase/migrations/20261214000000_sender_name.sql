-- The From name for mail the phone sends. accounts.display_name is the
-- account's label in the app ("UNSDSN", "Shopping"), and it went out as the
-- sender name on phone mail. Keep the two apart.
alter table public.accounts add column if not exists sender_name text;

-- Backfill with the name the user signs most of their sent mail from each
-- account with (skipping bare addresses and the address's local part).
update public.accounts a
set sender_name = (
  select n
  from (
    select trim(m.from_addr ->> 'name') as n
    from public.messages m
    where m.account_id = a.id and m.from_me
  ) s
  where coalesce(n, '') <> ''
    and position('@' in n) = 0
    and lower(n) <> lower(split_part(a.email, '@', 1))
  group by n
  order by count(*) desc
  limit 1
)
where a.sender_name is null;

-- Accounts with no sent mail take the name kept on the user's other accounts.
update public.accounts a
set sender_name = (
  select o.sender_name
  from public.accounts o
  where o.user_id = a.user_id and o.id <> a.id and o.sender_name is not null
  group by o.sender_name
  order by count(*) desc
  limit 1
)
where a.sender_name is null;
