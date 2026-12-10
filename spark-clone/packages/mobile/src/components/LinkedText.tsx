import { linkParts } from '@app/shared';
import { Fragment, useMemo } from 'react';

/**
 * Bubble text with its links drawn as links: the words an email linked
 * (kept by linkedBodyText) and bare addresses. A tap opens them in Safari,
 * never inside the app; the bubble's own tap (fold) leaves links alone.
 */
export function LinkedText({ text }: { text: string }) {
  const parts = useMemo(() => linkParts(text), [text]);
  return (
    <>
      {parts.map((p, i) =>
        p.href ? (
          <a key={i} className="te-link" href={p.href} target="_blank" rel="noreferrer noopener">
            {p.text}
          </a>
        ) : (
          <Fragment key={i}>{p.text}</Fragment>
        ),
      )}
    </>
  );
}
