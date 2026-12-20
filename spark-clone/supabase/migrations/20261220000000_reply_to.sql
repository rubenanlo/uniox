-- Reply-To header of each message, so phone replies go where the sender asked
-- (mailing lists, no-reply senders, assistants) instead of always to From.
-- Old rows stay empty until their thread syncs again; replies then use From.
alter table public.messages add column if not exists reply_to_addrs jsonb not null default '[]';
