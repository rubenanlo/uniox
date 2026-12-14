import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.2';

/** The name the user signs most of their sent mail with, or null. */
function usualName(names: (string | null | undefined)[], email: string): string | null {
  const local = email.split('@')[0].toLowerCase();
  const counts = new Map<string, number>();
  for (const raw of names) {
    const n = (raw ?? '').trim();
    if (!n || n.includes('@') || n.toLowerCase() === local) continue;
    counts.set(n, (counts.get(n) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const [n, c] of counts) if (!best || c > counts.get(best)!) best = n;
  return best;
}

/**
 * The name to put on the From line of mail sent from an account, when the
 * account has no `sender_name` yet.
 *
 * `accounts.display_name` is the account's label in the app ("UNSDSN",
 * "Shopping"), which the desktop hands over when it links. It is not the
 * person's name and must never go out on a From line. Take instead the name
 * the user signs most of their sent mail from this account with; with no
 * sent mail, the name kept on another of their accounts. Remember it. With
 * nothing to go on, null: the From line then shows the bare address.
 */
export async function learnSenderName(
  db: SupabaseClient,
  acct: { id: string; user_id: string; email: string },
): Promise<string | null> {
  const { data } = await db
    .from('messages')
    .select('from_addr')
    .eq('account_id', acct.id)
    .eq('from_me', true)
    .order('date', { ascending: false })
    .limit(200);
  let name = usualName(
    (data ?? []).map((m) => (m.from_addr as { name?: string } | null)?.name),
    acct.email,
  );
  if (!name) {
    const { data: others } = await db
      .from('accounts')
      .select('sender_name')
      .eq('user_id', acct.user_id)
      .neq('id', acct.id)
      .not('sender_name', 'is', null);
    name = usualName((others ?? []).map((o) => o.sender_name as string), acct.email);
  }
  if (name) await db.from('accounts').update({ sender_name: name }).eq('id', acct.id);
  return name;
}
