import { Check, Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import type { MobileAccount } from "../data/types";
import { Sheet } from "./ui";
import "./accountSheet.css";

/** A saved set of accounts, picked with one tap from the chips row. */
export type AccountGroup = { name: string; ids: string[] };

const GROUPS_KEY = "uniox.inbox.acctGroups";

export function loadGroups(): AccountGroup[] {
  try {
    const v = JSON.parse(
      localStorage.getItem(GROUPS_KEY) ?? "[]",
    ) as AccountGroup[];
    return Array.isArray(v)
      ? v.filter((g) => g && typeof g.name === "string" && Array.isArray(g.ids))
      : [];
  } catch {
    return [];
  }
}

function saveGroups(groups: AccountGroup[]) {
  try {
    localStorage.setItem(GROUPS_KEY, JSON.stringify(groups));
  } catch {
    /* private mode: groups just don't persist */
  }
}

/**
 * Design C "Quiet sheet with groups": the whole row is the switch, the account's
 * colour square is the tick, changes apply as you tap (no Done), double-tap a row
 * for only that account, and group chips pick several accounts at once.
 */
export function AccountSheet({
  accounts,
  on,
  all,
  newIn,
  onAll,
  onToggle,
  onOnly,
  onSet,
  onClose,
}: {
  accounts: MobileAccount[];
  on: (id: string) => boolean;
  all: boolean;
  newIn: (id: string) => number;
  onAll: () => void;
  onToggle: (id: string) => void;
  onOnly: (id: string) => void;
  /** Show exactly these accounts. */
  onSet: (ids: string[]) => void;
  onClose: () => void;
}) {
  const [groups, setGroups] = useState<AccountGroup[]>(loadGroups);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const lastTap = useRef<{ id: string; at: number } | null>(null);

  const known = (g: AccountGroup) =>
    g.ids.filter((id) => accounts.some((a) => a.id === id));
  const ticked = accounts.filter((a) => on(a.id)).map((a) => a.id);
  const same = (ids: string[]) =>
    ids.length === ticked.length && ids.every((id) => ticked.includes(id));
  const canSave = ticked.length > 1 && !all;

  const tap = (id: string, now: number) => {
    const prev = lastTap.current;
    if (prev && prev.id === id && now - prev.at < 320) {
      lastTap.current = null;
      onOnly(id);
      return;
    }
    lastTap.current = { id, at: now };
    onToggle(id);
  };

  const update = (next: AccountGroup[]) => {
    setGroups(next);
    saveGroups(next);
  };
  const save = () => {
    const n = name.trim();
    if (!n || !canSave) return;
    update([
      ...groups.filter((g) => g.name.toLowerCase() !== n.toLowerCase()),
      { name: n, ids: ticked },
    ]);
    setName("");
    setNaming(false);
  };

  return (
    <Sheet onClose={onClose}>
      <div className="as" role="group" aria-label="Accounts">
        <div className="as-chips">
          <button
            className={`as-chip ${all ? "on" : ""}`}
            aria-pressed={all}
            onClick={onAll}
          >
            All
          </button>
          {groups.map((g) => {
            const ids = known(g);
            if (!ids.length) return null;
            const active = !all && same(ids);
            return (
              <span key={g.name} className={`as-chip ${active ? "on" : ""}`}>
                <button aria-pressed={active} onClick={() => onSet(ids)}>
                  {g.name}
                </button>
                {active && (
                  <button
                    className="as-x"
                    aria-label={`Delete group ${g.name}`}
                    onClick={() => update(groups.filter((x) => x !== g))}
                  >
                    <X size={13} strokeWidth={2.6} />
                  </button>
                )}
              </span>
            );
          })}
          {!naming && accounts.length > 2 && (
            <button
              className="as-chip add"
              onClick={() => setNaming(true)}
              disabled={!canSave}
            >
              <Plus size={14} strokeWidth={2.4} /> Group
            </button>
          )}
        </div>
        {naming && (
          <form
            className="as-name"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={
                canSave
                  ? `Name these ${ticked.length} accounts`
                  : "Tick two or more accounts first"
              }
              aria-label="Group name"
              maxLength={24}
            />
            <button
              type="submit"
              className="ok"
              disabled={!name.trim() || !canSave}
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => (setNaming(false), setName(""))}
            >
              Cancel
            </button>
          </form>
        )}

        <div className="as-list">
          {accounts.map((a, i) => {
            const isOn = on(a.id);
            const n = newIn(a.id);
            return (
              <button
                key={a.id}
                className={`as-row ${isOn ? "" : "off"}`}
                style={{ ["--i" as string]: i, ["--c" as string]: a.color }}
                aria-pressed={isOn}
                onClick={(e) => tap(a.id, e.timeStamp)}
              >
                <span className="as-box">
                  <Check size={15} strokeWidth={3} />
                </span>
                <span className="tx">
                  <b>{a.displayName || a.email.split("@")[0]}</b>
                  <span>{a.email}</span>
                </span>
                {n > 0 && <em>{n} new</em>}
              </button>
            );
          })}
        </div>
        <p className="as-hint">
          Tap to show or hide. Double-tap for only that account.
        </p>
      </div>
    </Sheet>
  );
}
