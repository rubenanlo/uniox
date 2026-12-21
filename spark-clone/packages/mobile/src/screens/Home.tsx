import { Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { MobileEvent } from "../data/types";
import { MorningBrief } from "../components/MorningBrief";
import { ParticleOrb } from "../components/ParticleOrb";
import { firstName, greeting, startOfDay } from "../lib/format";
import { go } from "../lib/router";
import { openSearch } from "../lib/search";
import { useStore } from "../lib/store";
import { useNow } from "../lib/useNow";
import "./home.css";

const DAY_MS = 86_400_000;

const reduceMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const hourOf = (ms: number) => {
  const d = new Date(ms);
  return d.getHours() + d.getMinutes() / 60;
};

/** Ambient motion only while the app is on screen and focused. */
function useActive(): boolean {
  const [on, setOn] = useState(() => !document.hidden);
  useEffect(() => {
    const sync = () => setOn(!document.hidden && document.hasFocus());
    window.addEventListener("focus", sync);
    window.addEventListener("blur", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.removeEventListener("focus", sync);
      window.removeEventListener("blur", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);
  return on;
}

/** How far the screen must be pulled down before letting go opens Search. */
const PULL_GO = 90;

/**
 * Pull the Home down to search. Vertical drags anywhere outside the two
 * sideways scrollers move the page with some resistance and grow a glass
 * search bubble under the navbar; letting go past PULL_GO opens the search modal.
 * Styles are written straight to the nodes so a drag never re-renders Home.
 */
function usePullToSearch(enabled: boolean) {
  const rootRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    const bubble = bubbleRef.current;
    if (!root || !bubble || !enabled) return;
    let g: { id: number; x: number; y: number; axis: "x" | "y" | null } | null =
      null;
    let pulled = 0;
    const paint = (d: number) => {
      pulled = d;
      const shift = d * 0.35;
      root.style.setProperty("--pull", `${shift}px`);
      bubble.style.opacity = String(Math.min(1, d / 60));
      bubble.style.transform = `translateY(${Math.min(d * 0.45, 56) - 24}px) scale(${0.6 + Math.min(d / PULL_GO, 1) * 0.4})`;
      bubble.classList.toggle("ready", d >= PULL_GO);
    };
    const reset = () => {
      root.classList.remove("pulling");
      root.style.removeProperty("--pull");
      bubble.style.opacity = "";
      bubble.style.transform = "";
      bubble.classList.remove("ready");
      pulled = 0;
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || g) return;
      g = { id: e.pointerId, x: e.clientX, y: e.clientY, axis: null };
    };
    const move = (e: PointerEvent) => {
      if (!g || e.pointerId !== g.id) return;
      const dx = e.clientX - g.x;
      const dy = e.clientY - g.y;
      if (!g.axis) {
        if (Math.hypot(dx, dy) < 8) return;
        g.axis = dy > 0 && dy > Math.abs(dx) ? "y" : "x";
        if (g.axis === "y") {
          root.classList.add("pulling");
          root.setPointerCapture(e.pointerId);
        }
      }
      if (g.axis !== "y") return;
      // Rubber band: easy at first, stiffer the further it goes.
      const d = Math.max(0, dy);
      paint(d < PULL_GO ? d : PULL_GO + (d - PULL_GO) * 0.4);
    };
    const up = (e: PointerEvent) => {
      if (!g || e.pointerId !== g.id) return;
      const go_ = g.axis === "y" && pulled >= PULL_GO;
      g = null;
      reset();
      if (go_) openSearch();
    };
    // A pull that ends on a button must not also tap it.
    const click = (e: MouseEvent) => {
      if (root.dataset.pulled) {
        e.stopPropagation();
        e.preventDefault();
        delete root.dataset.pulled;
      }
    };
    const mark = () => {
      if (g?.axis === "y") root.dataset.pulled = "1";
    };
    root.addEventListener("pointerdown", down);
    root.addEventListener("pointermove", move);
    root.addEventListener("pointerup", mark, true);
    root.addEventListener("pointerup", up);
    root.addEventListener("pointercancel", up);
    root.addEventListener("click", click, true);
    return () => {
      root.removeEventListener("pointerdown", down);
      root.removeEventListener("pointermove", move);
      root.removeEventListener("pointerup", mark, true);
      root.removeEventListener("pointerup", up);
      root.removeEventListener("pointercancel", up);
      root.removeEventListener("click", click, true);
      reset();
    };
  }, [enabled]);
  return { rootRef, bubbleRef };
}

export function Home() {
  const { threads, me, api, accounts } = useStore();
  const nowMs = useNow();
  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const [events, setEvents] = useState<MobileEvent[]>([]);
  const [briefOpen, setBriefOpen] = useState(false);
  const active = useActive();
  const { rootRef, bubbleRef } = usePullToSearch(!briefOpen);

  useEffect(() => {
    const from = startOfDay(nowMs);
    void api.events(from, from + 3 * DAY_MS).then(setEvents);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, threads]);

  const priority = useMemo(
    () =>
      threads
        .filter((t) => t.priority)
        .sort((a, b) => a.lastMessageAt - b.lastMessageAt),
    [threads],
  );
  const today0 = startOfDay(nowMs);
  const todays = events.filter(
    (e) =>
      !e.allDay &&
      !e.free &&
      e.startMs >= today0 &&
      e.startMs < today0 + DAY_MS,
  );
  const meetingsLeft = todays.filter((e) => e.startMs > nowMs).length;
  const unread = priority.filter((t) => t.unreadCount > 0).length;
  // Same count as the Notifications screen's Unread tab.
  const alerts = threads.filter(
    (t) => t.unreadCount > 0 && t.category !== "promotions",
  ).length;
  const full = accounts.find((a) => a.email === me?.email)?.displayName ?? "";
  const name = /\s/.test(full)
    ? firstName({ email: "", name: full })
    : (me?.email.split(/[.@]/)[0] ?? "there");

  const briefRef = useRef<HTMLButtonElement>(null);
  /** Brief me: a ring breathes out of the pill and the brief sheet rises. */
  const openBrief = () => {
    setBriefOpen(true);
    if (reduceMotion()) return;
    briefRef.current?.animate(
      [
        {
          boxShadow:
            "var(--glass-shadow), 0 0 0 0 color-mix(in oklab, var(--accent) 35%, transparent)",
        },
        {
          boxShadow:
            "var(--glass-shadow), 0 0 0 12px color-mix(in oklab, var(--accent) 0%, transparent)",
        },
      ],
      { duration: 700, easing: "ease-out" },
    );
  };

  // The sun's place in the sky follows the day.
  const p = Math.min(1, Math.max(0, (hourOf(nowMs) - 7.5) / 12));
  const skyPos = {
    "--sx": `${10 + p * 80}%`,
    "--sy": `${80 - Math.sin(p * Math.PI) * 55}%`,
  } as CSSProperties;

  return (
    <>
      <div ref={rootRef} className={`hz ${active ? "" : "hz-idle"}`}>
        <div className="hz-sky" style={skyPos}>
          <i />
          <i />
          <i />
        </div>
        {/* No top bar: the name opens Settings, notifications join the
            sentence, and Brief me is the only AI button. */}
        <div className="hz-top" aria-hidden />

        <div className="hz-head">
          <div className="eyebrow">
            {now.toLocaleDateString([], {
              weekday: "long",
              month: "long",
              day: "numeric",
            })}
          </div>
          <div className="greet">
            {greeting(now)},{" "}
            <button
              className="hz-w hz-name"
              aria-label={`${name}, open Settings`}
              onClick={() => go("settings")}
            >
              {name}
            </button>
          </div>
          <div className="sub">{workdayLine(now)}</div>
          <p className="hz-sent">
            You have{" "}
            <button className="hz-w" onClick={() => go("inbox")}>
              {count(unread, "priority email", "priority emails")}
            </button>{" "}
            and{" "}
            <button className="hz-w" onClick={() => go("calendar")}>
              {count(meetingsLeft, "meeting", "meetings")}
            </button>{" "}
            left today.{" "}
            <span className="hz-nb">
              <button className="hz-w" onClick={() => go("compose")}>
                Write something
              </button>
              ,
            </span>{" "}
            or pull down to{" "}
            <span className="hz-nb">
              <button className="hz-w" onClick={() => openSearch()}>
                search
              </button>
              .
            </span>
            {alerts > 0 && (
              <>
                {" "}
                You also have{" "}
                <span className="hz-nb">
                  <button
                    className="hz-w hz-alert"
                    onClick={() => go("notifications")}
                  >
                    {count(alerts, "notification", "notifications")}
                  </button>
                  .
                </span>
              </>
            )}
          </p>
        </div>

        <div className="hz-mid" />

        <button
          ref={briefRef}
          className="hz-brief glass"
          aria-label="Brief me"
          aria-haspopup="dialog"
          onClick={openBrief}
        >
          <ParticleOrb size={28} />
          <span>Brief me</span>
        </button>
      </div>

      <div className="hz-pull glass" ref={bubbleRef} aria-hidden>
        <Search size={20} />
      </div>
      {briefOpen && <MorningBrief onClose={() => setBriefOpen(false)} />}
    </>
  );
}

function count(n: number, one: string, many: string): string {
  if (n === 0) return `no ${many}`;
  return `${n} ${n === 1 ? one : many}`;
}

function workdayLine(now: Date): string {
  const h = now.getHours() + now.getMinutes() / 60;
  if (h < 9) return "Workday starts at 9:00";
  if (h > 18) return "Workday wrapped at 18:00";
  const m = Math.round((18 - h) * 60);
  return `${Math.floor(m / 60)}h ${m % 60}m left in the workday`;
}
