/**
 * Links inside chat-bubble text. Bubbles show an email as plain text, which
 * used to lose every link: Gmail's text part writes a link as
 * "document <https://…>" and the cleanup dropped the target, leaving the
 * word dead (and a stray "." when the target sat on its own line).
 *
 * Here a link is kept inline in the text as LINK_OPEN label LINK_MID href
 * LINK_CLOSE (private-use characters no email contains). `stripLinks` gives
 * the plain words back for previews, search and the AI; `linkParts` splits
 * the text into runs for a bubble to draw, making bare URLs links too.
 * DOM-free so desktop, phone and tests share it.
 */

export const LINK_OPEN = '';
export const LINK_MID = '';
export const LINK_CLOSE = '';

const MARKED = /([^-]*)([^-]*)/g;

/** Only these leave the app from a bubble. */
export function safeHref(raw: string): string | null {
  const href = raw.trim();
  if (/^https?:\/\/[^\s<>"]+$/i.test(href)) return href;
  if (/^mailto:[^\s<>"]+$/i.test(href)) return href;
  return null;
}

/** "label" kept as a link to href in bubble text; plain label when href is unsafe. */
export function markLink(label: string, href: string): string {
  const safe = safeHref(href);
  const words = label.replace(/\s+/g, ' ').trim();
  if (!safe || !words) return label;
  return `${LINK_OPEN}${words}${LINK_MID}${safe}${LINK_CLOSE}`;
}

/** The text with links reduced to their words. */
export function stripLinks(text: string): string {
  return text.replace(MARKED, '$1').replace(/[-]/g, '');
}

export interface TextPart {
  text: string;
  href?: string;
}

const BARE_URL = /\b(?:https?:\/\/|www\.)[^\s<>"-]+/gi;

/** Bare "https://…" / "www.…" in plain text as link runs (trailing punctuation left out). */
function bareUrls(text: string, out: TextPart[]): void {
  let last = 0;
  for (const m of text.matchAll(BARE_URL)) {
    let url = m[0];
    // A sentence's full stop or a closing bracket isn't part of the address.
    const trail = /[.,;:!?'"”’)\]}>]+$/.exec(url);
    if (trail) {
      const opens = (url.match(/\(/g) ?? []).length;
      const closes = (url.match(/\)/g) ?? []).length;
      let cut = trail[0];
      // Keep a ")" that closes a "(" inside the URL (Wikipedia-style links).
      if (opens > 0 && opens >= closes && cut.startsWith(')')) cut = cut.slice(1);
      url = url.slice(0, url.length - cut.length);
    }
    const start = m.index ?? 0;
    const href = safeHref(/^www\./i.test(url) ? `https://${url}` : url);
    if (!href || url.length < 5) continue;
    if (start > last) out.push({ text: text.slice(last, start) });
    out.push({ text: url, href });
    last = start + url.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
}

/** Text runs to draw: marked links, bare URLs, and the plain words between. */
export function linkParts(text: string): TextPart[] {
  const out: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(MARKED)) {
    const start = m.index ?? 0;
    if (start > last) bareUrls(text.slice(last, start), out);
    const href = safeHref(m[2] ?? '');
    out.push(href ? { text: m[1] ?? '', href } : { text: m[1] ?? '' });
    last = start + m[0].length;
  }
  if (last < text.length) bareUrls(text.slice(last), out);
  // Stray markers (a cut-off link) never show.
  return out
    .map((p) => (p.href ? p : { text: p.text.replace(/[-]/g, '') }))
    .filter((p) => p.text);
}

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, ref: string) => {
    if (ref[0] === '#') {
      const code = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    }
    return ENTITY[ref.toLowerCase()] ?? all;
  });
}

/** The links of an HTML body as { label, href }, in order (regex, no DOM). */
export function htmlAnchors(html: string): { label: string; href: string }[] {
  const out: { label: string; href: string }[] = [];
  const re = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi;
  for (const m of html.matchAll(re)) {
    const href = decode((m[1] ?? m[2] ?? m[3] ?? '').trim());
    const label = decode((m[4] ?? '').replace(/<[^<>]*>/g, ''))
      .replace(/\s+/g, ' ')
      .trim();
    if (href && label) out.push({ label, href });
  }
  return out;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sameUrl = (a: string, b: string) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');

/**
 * Gmail-style plain text ("words <https://…>", the target possibly wrapped on
 * its own line) with each target folded into the words before it as a link.
 * The HTML part, when there is one, says which words the link covered;
 * without it, the last word before the target is used. A target with no
 * words before it on its line (a logo or address link) is left alone for the
 * cleanup to drop.
 */
export function linkPlainText(text: string, html?: string | null): string {
  const anchors = html ? htmlAnchors(html) : [];
  const target = /<((?:https?:\/\/|mailto:)[^<>\s]*(?:\n[^<>\s]+)*)>/gi;
  const src = text.replace(/\r\n?/g, '\n');
  let out = '';
  let last = 0;
  for (const m of src.matchAll(target)) {
    const start = m.index ?? 0;
    const href = (m[1] ?? '').replace(/\n/g, '');
    let before = src.slice(last, start);
    // The space or single line break between the words and their target.
    const gap = /[ \t]*\n?[ \t]*$/.exec(before)?.[0] ?? '';
    const head = before.slice(0, before.length - gap.length);
    if (!head || /\n[ \t]*$/.test(head) || !/\S$/.test(head)) {
      out += src.slice(last, start + m[0].length);
      last = start + m[0].length;
      continue;
    }
    let label: string | null = null;
    for (const a of anchors) {
      if (!sameUrl(a.href, href)) continue;
      const words = a.label.split(' ').filter(Boolean).map(escapeRe);
      if (!words.length) continue;
      const hit = new RegExp(`(?:^|[^\\S]|[(\\["'“‘])(${words.join('\\s+')})$`).exec(head);
      if (hit) {
        label = hit[1]!;
        break;
      }
    }
    if (label === null && !/^mailto:/i.test(href)) {
      // The last word, without a colon or opening bracket around it.
      const w = /([^\s(["'“‘]+?)[:]?$/.exec(head);
      if (w && /[\p{L}\p{N}]/u.test(w[1]!)) label = w[1]!;
    }
    if (label === null) {
      out += before + m[0];
    } else {
      const cut = head.length - (head.endsWith(':') && !label.endsWith(':') ? label.length + 1 : label.length);
      before = head.slice(0, cut) + markLink(label, href) + head.slice(cut + label.length);
      out += before;
    }
    last = start + m[0].length;
  }
  return out + src.slice(last);
}
