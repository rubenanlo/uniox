import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { MoreHorizontal, X } from 'lucide-react';
import { useBrief } from '../../state/brief';
import type { DismissMode } from '../../lib/brief/dismiss';
import { CARD_SPRING, prefersReducedMotion } from './cardMotion';

/* ───────────── Motion ───────────── */

/** The menu grows out of its ··· button on the card spring; its options slide in after. */
function popMenu(el: HTMLElement) {
  if (prefersReducedMotion()) {
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120 });
    return;
  }
  el.animate(
    [
      { opacity: 0, transform: 'scale(.6) translateY(-6px)', filter: 'blur(4px)' },
      { opacity: 1, transform: 'none', filter: 'blur(0)' },
    ],
    { duration: 360, easing: CARD_SPRING },
  );
  el.querySelectorAll('[role=menuitem]').forEach((o, i) =>
    o.animate(
      [
        { opacity: 0, transform: 'translateX(6px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 260, delay: 60 + i * 50, easing: 'ease-out', fill: 'backwards' },
    ),
  );
}

/**
 * The item leaves: it slides a little to the right and fades, then its height
 * closes up so the items below glide into its place.
 */
export async function foldAway(el: HTMLElement): Promise<void> {
  if (prefersReducedMotion()) {
    await el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, fill: 'forwards' })
      .finished;
    return;
  }
  const h = el.offsetHeight;
  el.style.overflow = 'hidden';
  await el.animate(
    [
      { opacity: 1, transform: 'none' },
      { opacity: 0, transform: 'translateX(24px) scale(.98)' },
    ],
    { duration: 200, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' },
  ).finished;
  await el.animate(
    [
      {
        height: `${h}px`,
        paddingTop: getComputedStyle(el).paddingTop,
        paddingBottom: getComputedStyle(el).paddingBottom,
        opacity: 0,
      },
      {
        height: '0px',
        paddingTop: '0px',
        paddingBottom: '0px',
        marginTop: '0px',
        marginBottom: '0px',
        borderBottomWidth: '0px',
        opacity: 0,
      },
    ],
    { duration: 260, easing: 'cubic-bezier(.3,0,.2,1)', fill: 'forwards' },
  ).finished;
}

/* ───────────── Menu ───────────── */

export interface ExtraPick {
  label: string;
  run(): void | Promise<void>;
}

function Menu({
  onPick,
  extra,
  close,
}: {
  onPick: (mode: DismissMode) => void;
  extra?: ExtraPick;
  close: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const options: { label: string; key?: string; run: () => void }[] = [
    { label: 'Hide for today', key: '⌫', run: () => onPick('today') },
    { label: "Don't show this again", run: () => onPick('forever') },
    ...(extra ? [{ label: extra.label, run: () => void extra.run() }] : []),
  ];
  useLayoutEffect(() => {
    if (ref.current) popMenu(ref.current);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowDown') setAt((a) => (a + 1) % options.length);
      else if (e.key === 'ArrowUp') setAt((a) => (a - 1 + options.length) % options.length);
      else if (e.key === 'Enter') {
        close();
        options[at]?.run();
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onDown, true);
    };
  });
  return (
    <div ref={ref} role="menu" data-mb-menu className="mb-menu">
      {options.map((o, i) => (
        <button
          key={o.label}
          role="menuitem"
          className={i === at ? 'mb-menu-on' : undefined}
          onMouseEnter={() => setAt(i)}
          onClick={() => {
            close();
            o.run();
          }}
        >
          {o.label}
          {o.key && <kbd>{o.key}</kbd>}
        </button>
      ))}
    </div>
  );
}

/**
 * A brief list item the person can take out: ✕ on hover (or ⌫ when it has
 * focus) hides it for today; ··· also offers "Don't show this again" and, for
 * a task, marking it done in Notion. The item folds away, then Undo shows.
 */
export function BriefLi({
  dkey,
  className,
  extra,
  children,
  as = 'li',
}: {
  dkey: string;
  className?: string;
  extra?: ExtraPick;
  children: ReactNode;
  as?: 'li' | 'div';
}) {
  const hidden = useBrief((s) => {
    const d = s.dismissed[dkey];
    return !!d && (d.mode === 'forever' || d.day === s.brief?.day);
  });
  const el = useRef<HTMLLIElement & HTMLDivElement>(null);
  const [menu, setMenu] = useState(false);
  const [leaving, setLeaving] = useState(false);
  if (hidden) return null;

  const leave = (after: () => void) => {
    if (leaving || !el.current) return;
    setLeaving(true);
    const next = nextItem(el.current);
    void foldAway(el.current).finally(() => {
      after();
      next?.focus({ preventScroll: true });
    });
  };
  const pick = (mode: DismissMode) => leave(() => useBrief.getState().dismiss(dkey, mode));
  const more: ExtraPick | undefined = extra && {
    label: extra.label,
    run: () => leave(() => void extra.run()),
  };

  const Tag = as;
  return (
    <Tag
      ref={el}
      data-mb-part
      data-mb-item
      tabIndex={0}
      className={`mb-dis ${className ?? ''} ${menu ? 'mb-dis-open' : ''}`}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Backspace' || e.key === 'Delete') {
          e.preventDefault();
          pick('today');
        }
      }}
    >
      {children}
      <span className="mb-dis-tools">
        <button aria-label="More" title="More" onClick={() => setMenu((m) => !m)}>
          <MoreHorizontal size={14} />
        </button>
        <button
          aria-label="Hide for today"
          title="Hide for today (⌫)"
          onClick={() => pick('today')}
        >
          <X size={14} />
        </button>
      </span>
      {menu && <Menu onPick={pick} extra={more} close={() => setMenu(false)} />}
    </Tag>
  );
}

function nextItem(el: HTMLElement): HTMLElement | null {
  const all = [...document.querySelectorAll<HTMLElement>('[data-mb-item]')];
  const i = all.indexOf(el);
  return all[i + 1] ?? all[i - 1] ?? null;
}

/** "Dismissed for today · Undo ⌘Z", springing up from the bottom edge. */
export function UndoToast() {
  const undo = useBrief((s) => s.undo);
  if (!undo) return null;
  return (
    <div className="mb-toast" role="status">
      {undo.label} ·{' '}
      <button
        onClick={() => {
          undo.run();
          useBrief.getState().offerUndo(null);
        }}
      >
        Undo
      </button>{' '}
      <kbd>⌘Z</kbd>
    </div>
  );
}
