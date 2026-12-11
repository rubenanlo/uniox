import { linkPlainText, markLink, stripLinks, type MessageBodyPayload, type MessageMeta } from '@app/shared';
import { useAssistant } from '../state/assistant';
import { COMPOSER_PROMPTS, type AssistantAction } from './assistantContext';
import { looksLikeMarkup, parseReplyIdeas, visibleText, type ReplyIdeas } from './quickReply';
import { ensureStyleProfile, styleSystem } from './writingStyle';
import { parseInviteText } from './inviteDraft';

/** The draft rewrites the widget's AI menu offers (the composer's own set). */
export type DraftRewrite =
  'rewrite-composer' | 'style-composer' | 'formal-composer' | 'informal-composer' | 'translate-composer';

/** The words of an HTML email: no <style>, <script> or <head> text, block elements on their own lines. */
export function htmlToText(html: string, keepLinks = false): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('style, script, head, title, noscript, template').forEach((n) => n.remove());
  // Linked words stay links for the chat bubbles (see @app/shared mailLinks).
  if (keepLinks)
    doc.querySelectorAll('a[href]').forEach((a) => {
      const words = (a.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (words) a.replaceWith(markLink(words, a.getAttribute('href') ?? ''));
    });
  doc.querySelectorAll('br').forEach((n) => n.replaceWith('\n'));
  doc.querySelectorAll('p, div, tr, li, h1, h2, h3, h4, blockquote').forEach((n) => n.append('\n'));
  return (doc.body?.textContent ?? '')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * The HTML to render for a message that won't read as text, else null: a
 * text part that is really HTML, or text that still came out as markup.
 */
export function markupSource(body: MessageBodyPayload | undefined): string | null {
  if (!body) return null;
  if (body.html) return body.html;
  return body.text && looksLikeMarkup(body.text) ? body.text : null;
}

/**
 * One message's new part with its links kept (mailLinks markers), for a
 * chat bubble to draw: Gmail's "words <https://…>" folded into the words.
 */
export function messageLinkedText(body: MessageBodyPayload | undefined, fallback: string): string {
  const text = body?.text?.trim();
  const raw =
    (text && !looksLikeMarkup(text) ? linkPlainText(text, body?.html) : '') ||
    (body?.html ? htmlToText(body.html, true) : text ? htmlToText(text, true) : '') ||
    fallback;
  return visibleText(raw);
}

/** Plain text of one message's new part. */
export function messageVisibleText(body: MessageBodyPayload | undefined, fallback: string): string {
  return stripLinks(messageLinkedText(body, fallback));
}

/** How many messages of a thread the assistant reads. */
const CONTEXT_MESSAGES = 5;

/**
 * The thread as the assistant reads it, oldest first: the opening message
 * (where an ask such as "suggest a time" usually sits) and the last few.
 * Replies hide their quoted history, so without the opener a long thread's
 * ask would be lost. "Me" is named, so "@Ruben" reads as the user.
 */
export function threadContext(
  messages: MessageMeta[],
  bodies: Record<string, MessageBodyPayload>,
  ownEmails: Set<string>,
): string {
  const recent =
    messages.length > CONTEXT_MESSAGES
      ? [messages[0]!, ...messages.slice(-(CONTEXT_MESSAGES - 1))]
      : messages;
  const skipped = messages.length - recent.length;
  const isMine = (email: string | undefined) => !!email && ownEmails.has(email.toLowerCase());
  const parts = recent.map((m) => {
    const who = isMine(m.from?.email) ? 'Me' : m.from?.name || m.from?.email || 'Unknown';
    const to = m.to.map((a) => (isMine(a.email) ? 'Me' : a.name || a.email)).join(', ');
    const cc = m.cc.map((a) => (isMine(a.email) ? 'Me' : a.name || a.email)).join(', ');
    return `From: ${who}${to ? `\nTo: ${to}` : ''}${cc ? `\nCc: ${cc}` : ''}\nDate: ${new Date(m.date).toISOString()}\n\n${messageVisibleText(
      bodies[m.id],
      m.snippet,
    ).slice(0, 4000)}`;
  });
  if (skipped > 0) parts.splice(1, 0, `(${skipped} message${skipped > 1 ? 's' : ''} in between left out)`);
  const subject = messages[messages.length - 1]?.subject || '(no subject)';
  const me = myName(messages, ownEmails);
  return `An email thread, subject "${subject}". "Me" is the user${me ? ` (${me}); a mention of ${me.split(/\s+/)[0]} is me` : ''}.\n\n${parts.join('\n\n---\n\n')}`;
}

/** The user's own name as the thread shows it (their From or a To/Cc entry), else null. */
export function myName(messages: MessageMeta[], ownEmails: Set<string>): string | null {
  for (const m of [...messages].reverse()) {
    for (const a of [m.from, ...m.to, ...m.cc]) {
      if (a?.name?.trim() && ownEmails.has(a.email.toLowerCase())) return a.name.trim();
    }
  }
  return null;
}

/** The opening summary, up to three reply ideas, and a forward when one is asked for. */
export async function replyIdeas(context: string): Promise<ReplyIdeas> {
  const raw = await useAssistant
    .getState()
    .complete(
      'Read the latest message in this thread, written to me. Reply with JSON only, no prose: ' +
        '{"summary": string, "suggestions": string[], "forwardTo": {"name": string, "email": string} | null, ' +
        '"meetingMinutes": number | null, "meetingDays": string[], "meetingTopic": string | null}. ' +
        'summary: one or two short sentences on what the sender wants from me, addressed to me ("Maya wants…"). ' +
        'suggestions: up to 3 distinct replies I might send, each a 2–5 word intent in my voice ' +
        '("Accept Tuesday", "Ask for the agenda", "Decline politely"); [] when no reply is needed. ' +
        'For a calendar invitation, leave out accept, decline and maybe (those are answered on the ' +
        'invite itself, not by email); suggest only replies with something to say, else []. ' +
        'forwardTo: when the email asks me to forward or send something to a specific person whose ' +
        'address appears in the thread, that person; else null. meetingMinutes: when anyone in the ' +
        'thread (this email or an earlier one) asks for or talks about availability (mine, theirs or ' +
        'everyone\'s), asks for a meeting, call, training or chat, asks someone to suggest, find or set ' +
        'up a time or send an invite, or proposes a day or timeframe to meet ("let\'s talk on Friday", ' +
        '"January works better"), whether or not it names me, the meeting length it asks for (30 when ' +
        'unstated, 60 for a training, workshop or course); null when there is no such talk, or the thread ' +
        'shows the time is already settled (an invite was sent or a time agreed). ' +
        'meetingDays: the days the thread proposes or narrows the meeting to, as YYYY-MM-DD, worked ' +
        'out from the Date each message was sent ("Friday" is the first Friday after that date; ' +
        '"next week" is that week\'s Monday to Friday; "tomorrow" the day after it was sent). When ' +
        'people narrow it to a period ("first week of January", "after 11 January", "January works ' +
        'better"), list the first weekdays everyone can do, up to 10. Leave out ' +
        'deadlines and dates that are not about when to meet; [] when none or no meeting. meetingTopic: ' +
        'when there is a meeting, what it would be about in 3 to 8 words ("Observer status updates"); ' +
        'else null. Use the language of the email.',
      context,
    );
  return parseReplyIdeas(raw);
}

/** A full reply body from a short intent (a chip) and any picked times. */
export function draftFromIntent(context: string, intent: string, timeLines: string[]): Promise<string> {
  const times = timeLines.length
    ? `\n\nOffer ${timeLines.length > 1 ? 'these times, one per line with "• ", and ask which works' : 'this time'}, copied exactly:\n${timeLines.join('\n')}`
    : '';
  return useAssistant
    .getState()
    .complete(
      `Write my reply to the latest message in this thread. What I want to say: "${intent}".${times}\n\n` +
        "Match the thread's language, tone and formality. Greet the sender by first name (or everyone " +
        'if several people are on it). Keep it short. Return only the body: no subject, no ' +
        'signature, no placeholders, no preamble.',
      context,
    )
    .then((s) => s.trim());
}

/** Rewrite the typed draft with one of the composer's AI options. */
export async function rewriteDraft(
  kind: DraftRewrite,
  draft: string,
  accountId: string,
  language?: string,
): Promise<string> {
  const a = useAssistant.getState();
  const current = `Current draft:\n\n${draft}`;
  if (kind === 'style-composer') {
    const profile = await ensureStyleProfile(accountId, a.complete);
    return (
      await a.complete(
        'Rewrite this email draft so it reads as if the user wrote it themselves, following their ' +
          'writing style below (greeting, sign-off, tone, length, phrasing). Keep the meaning, ' +
          "every specific, and the draft's language. Return only the rewritten body.\n\n" +
          current,
        styleSystem(profile),
      )
    ).trim();
  }
  if (kind === 'translate-composer') {
    const to = language?.trim() || 'English';
    return (
      await a.complete(
        `Translate this email into ${to}. Keep the tone and formatting. Return only the translated body.`,
        current,
      )
    ).trim();
  }
  const prompt = COMPOSER_PROMPTS[kind as AssistantAction]!.prompt;
  return (await a.complete(prompt, current)).trim();
}

/** A free question about the thread ("When did they first ask?"), answered briefly. */
export function askAbout(context: string, question: string): Promise<string> {
  return useAssistant
    .getState()
    .complete(`${question}\n\nAnswer briefly, from the thread only.`, context)
    .then((s) => s.trim());
}

/** The latest message in the thread, translated into English (as the ⌘. menu's "Translate into English"). */
export function translateLatest(context: string): Promise<string> {
  return useAssistant
    .getState()
    .complete(
      'Translate the latest message in this thread into English. Keep its paragraphs and lists. ' +
        'Return only the translation, no preamble. If it is already in English, say so in one line.',
      context,
    )
    .then((s) => s.trim());
}

export function summarizeThread(context: string): Promise<string> {
  return useAssistant
    .getState()
    .complete('Summarize this email thread in 2–4 short bullet points, then list anything I need to do.', context)
    .then((s) => s.trim());
}

/** A title and a short description for a meeting invite about this thread. */
export async function inviteText(
  context: string,
  fallbackTitle: string,
): Promise<{ title: string; description: string }> {
  const raw = await useAssistant
    .getState()
    .complete(
      'I am sending a calendar invite to talk about this email thread. Reply with JSON only, no prose: ' +
        '{"title": string, "description": string}. title: a short meeting title, 2–6 words, no "Re:", ' +
        'in the thread’s language. description: 1–3 plain sentences for the guests on what the meeting ' +
        'is for and what to cover, written as me ("we"), no greeting, no sign-off, no times.\n\n' +
        context,
    );
  return parseInviteText(raw, fallbackTitle);
}
