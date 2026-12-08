import { useState } from "react";
import type { EventPatch } from "../data/api";
import type { Address, MobileEvent } from "../data/types";
import { CloseButton, Sheet } from "../components/ui";
import {
  GuestLanes,
  GuestPicker,
  guestNames,
  useGuestBusy,
} from "../components/InvitePeople";
import { addDays, clock12, startOfDay } from "../lib/format";
import { useStore } from "../lib/store";
import "./inbox.css";
import "./calendar.css";

const MIN = 60_000;
const pad = (n: number) => String(n).padStart(2, "0");
const span = (m: number) =>
  m < 60
    ? `${m} min`
    : m % 60
      ? `${Math.floor(m / 60)} h ${m % 60}`
      : `${m / 60} h`;
const dayWord = (ms: number) =>
  new Date(ms).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
const same = (a: Address[], b: Address[]) =>
  a.length === b.length &&
  a.every((x) =>
    b.some((y) => y.email.toLowerCase() === x.email.toLowerCase()),
  );

/** Edit an event you organize, written as the same sentence as "Plan something":
 *  each underlined word unfolds its choices. Guests get Google's update on save. */
export function EditEventSheet({
  ev,
  onClose,
  onSaved,
}: {
  ev: MobileEvent;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { api, accounts, showToast } = useStore();
  const mine = (e: string) =>
    accounts.some((a) => a.email.toLowerCase() === e.toLowerCase());
  const guests0 = ev.attendees.filter((a) => !mine(a.email));
  const len0 = Math.round((ev.endMs - ev.startMs) / MIN);
  const [title, setTitle] = useState(ev.title);
  const [start, setStart] = useState(ev.startMs);
  const [mins, setMins] = useState(len0);
  const [guests, setGuests] = useState<Address[]>(guests0);
  const [meet, setMeet] = useState(!!ev.meetingUrl);
  const [picking, setPicking] = useState<
    "day" | "start" | "len" | "who" | null
  >(null);
  const [busy, setBusy] = useState(false);
  const toggle = (k: "day" | "start" | "len" | "who") =>
    setPicking(picking === k ? null : k);

  const day0 = startOfDay(start);
  const end = start + mins * MIN;
  const starts: number[] = [];
  for (let h = 7; h <= 20; h++)
    for (const m of [0, 30]) starts.push(day0 + (h * 60 + m) * MIN);
  const lengths = [...new Set([15, 30, 45, 60, 90, 120, len0])].sort(
    (a, b) => a - b,
  );
  const lo = Math.min(start, day0 + 8 * 60 * MIN);
  const hi = Math.max(end, day0 + 19 * 60 * MIN);
  const guestBusy = useGuestBusy(ev.accountId, guests, day0, addDays(day0, 1));
  const d = new Date(start);
  const moveTo = (dateStr: string, timeStr: string) => {
    const t = new Date(`${dateStr}T${timeStr}`).getTime();
    if (!Number.isNaN(t)) setStart(t);
  };
  const dateStr = d.toLocaleDateString("en-CA");
  const timeStr = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const shown = guests.length;

  const save = async () => {
    const patch: EventPatch = {};
    const t = title.trim() || ev.title;
    if (t !== ev.title) patch.title = t;
    if (start !== ev.startMs || end !== ev.endMs)
      Object.assign(patch, { startMs: start, endMs: end });
    if (!same(guests, guests0))
      patch.attendees = guests.map((g) => ({
        email: g.email,
        ...(g.name ? { name: g.name } : {}),
      }));
    if (meet !== !!ev.meetingUrl) patch.addMeet = meet;
    if (!Object.keys(patch).length) return onClose();
    setBusy(true);
    try {
      await api.updateEvent(ev.id, patch);
      showToast({
        text:
          shown || guests0.length
            ? "Saved. Guests get an update from Google."
            : "Saved",
      });
      onSaved();
    } catch (e) {
      showToast({ text: (e as Error).message });
      setBusy(false);
    }
  };

  return (
    <Sheet onClose={onClose}>
      <div className="sheet-body ev-edit" style={{ padding: "8px 22px 22px" }}>
        <div className="row-flex" style={{ justifyContent: "space-between" }}>
          <div className="row-flex muted" style={{ fontSize: 13 }}>
            <span
              style={{
                width: 12,
                height: 12,
                borderRadius: 4,
                background: ev.color,
              }}
            />
            {ev.calendarName}
          </div>
          <CloseButton onClick={onClose} />
        </div>
        <div className="cap">Edit event</div>
        <input
          className="title"
          aria-label="Title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <p className="cal-when">
          On{" "}
          <button
            className="ib-w"
            aria-pressed={picking === "day"}
            onClick={() => toggle("day")}
          >
            {dayWord(start)}
          </button>{" "}
          from{" "}
          <button
            className="ib-w"
            aria-pressed={picking === "start"}
            onClick={() => toggle("start")}
          >
            {clock12(start)}
          </button>{" "}
          for{" "}
          <button
            className="ib-w"
            aria-pressed={picking === "len"}
            onClick={() => toggle("len")}
          >
            {span(mins)}
          </button>
          , with{" "}
          <button
            className="ib-w"
            aria-pressed={picking === "who"}
            onClick={() => toggle("who")}
          >
            {shown ? guestNames(guests) : "no one"}
          </button>
          ,{" "}
          <button
            className="ib-w"
            aria-pressed={meet}
            onClick={() => setMeet(!meet)}
          >
            {meet ? "with a Meet link" : "no Meet link"}
          </button>
          .
        </p>
        <div
          className={`cal-fold${picking === "day" ? " open" : ""}`}
          inert={picking !== "day"}
        >
          <div>
            <label className="cal-other">
              Day
              <input
                type="date"
                aria-label="Day"
                value={dateStr}
                onChange={(e) => moveTo(e.target.value, timeStr)}
              />
            </label>
          </div>
        </div>
        <div
          className={`cal-fold${picking === "start" ? " open" : ""}`}
          inert={picking !== "start"}
        >
          <div>
            <div className="cal-slots" role="group" aria-label="Start time">
              {starts.map((t) => (
                <button
                  key={t}
                  className={t === start ? "on" : ""}
                  aria-pressed={t === start}
                  onClick={() => (setStart(t), setPicking(null))}
                >
                  {clock12(t)}
                </button>
              ))}
            </div>
            <label className="cal-other">
              Other time
              <input
                type="time"
                aria-label="Other start time"
                value={timeStr}
                onChange={(e) => moveTo(dateStr, e.target.value)}
              />
            </label>
          </div>
        </div>
        <div
          className={`cal-fold${picking === "len" ? " open" : ""}`}
          inert={picking !== "len"}
        >
          <div>
            <div className="cal-slots" role="group" aria-label="Length">
              {lengths.map((m) => (
                <button
                  key={m}
                  className={mins === m ? "on" : ""}
                  aria-pressed={mins === m}
                  onClick={() => (setMins(m), setPicking(null))}
                >
                  {span(m)}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div
          className={`cal-fold${picking === "who" ? " open" : ""}`}
          inert={picking !== "who"}
        >
          <div>
            <GuestPicker guests={guests} onChange={setGuests} />
          </div>
        </div>
        {shown > 0 && picking === "who" && (
          <GuestLanes
            guests={guests}
            busy={guestBusy}
            lo={lo}
            hi={hi}
            start={start}
            end={end}
          />
        )}
        {(shown > 0 || guests0.length > 0) && (
          <p className="muted" style={{ fontSize: 13, margin: "12px 0 0" }}>
            Guests get an update from Google when you save.
          </p>
        )}
        <div className="row-flex" style={{ gap: 10, marginTop: 18 }}>
          <button className="btn soft" style={{ flex: 1 }} onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn primary"
            style={{ flex: 1 }}
            disabled={busy}
            onClick={() => void save()}
          >
            {busy ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
