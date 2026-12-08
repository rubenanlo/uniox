import {
  AlarmClock,
  Archive,
  FileText,
  type LucideIcon,
  Pin,
  Send,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Folder } from "../data/api";
import type { GmailDraft, MobileThread } from "../data/types";
import { ThreadRow } from "../components/ThreadRow";
import { Empty, Spinner, TabBar } from "../components/ui";
import { displayName, listTime } from "../lib/format";
import { go } from "../lib/router";
import { useStore } from "../lib/store";

export type FolderKey = Folder | "drafts";

export const FOLDERS: {
  key: FolderKey;
  label: string;
  empty: string;
  icon: LucideIcon;
}[] = [
  { key: "pinned", label: "Pinned", empty: "Nothing pinned", icon: Pin },
  {
    key: "snoozed",
    label: "Snoozed",
    empty: "Nothing snoozed",
    icon: AlarmClock,
  },
  { key: "done", label: "Done", empty: "Nothing archived yet", icon: Archive },
  { key: "sent", label: "Sent", empty: "Nothing sent yet", icon: Send },
  { key: "drafts", label: "Drafts", empty: "No drafts", icon: FileText },
  { key: "trash", label: "Trash", empty: "Trash is empty", icon: Trash2 },
  { key: "spam", label: "Spam", empty: "No spam", icon: ShieldAlert },
];

/** Folders as a tab row across the top (Inbox 12 · Pinned · Snoozed · Done …),
 *  like the Mac's notification tabs. The active tab gets the gradient underline. */
export function FolderTabs({
  on,
  count,
}: {
  on: FolderKey | "inbox";
  count?: number;
}) {
  const inbox = useStore((s) => s.threads.length);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>(".on");
    el?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [on]);
  const tabs: { key: FolderKey | "inbox"; label: string }[] = [
    { key: "inbox", label: "Inbox" },
    ...FOLDERS.map(({ key, label }) => ({ key, label })),
  ];
  return (
    <nav className="ftabs" ref={ref} aria-label="Folders">
      {tabs.map(({ key, label }) => {
        const n = key === "inbox" ? inbox : key === on ? count : undefined;
        return (
          <button
            key={key}
            className={key === on ? "on" : ""}
            aria-current={key === on ? "page" : undefined}
            onClick={() =>
              key !== on &&
              go(key === "inbox" ? "inbox" : `inbox?folder=${key}`, true)
            }
          >
            {label}
            {!!n && <span className="n">{n}</span>}
          </button>
        );
      })}
    </nav>
  );
}

/** One folder besides the Inbox: its threads (or Gmail drafts), newest first. */
export function FolderList({ folder }: { folder: FolderKey }) {
  const { api, accounts, threads: inbox } = useStore();
  const [list, setList] = useState<MobileThread[] | null>(null);
  const [drafts, setDrafts] = useState<GmailDraft[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const meta = FOLDERS.find((f) => f.key === folder);
  const color = (id: string) =>
    accounts.length > 1 ? accounts.find((a) => a.id === id)?.color : undefined;

  useEffect(() => {
    let live = true;
    const load =
      folder === "drafts"
        ? api.drafts().then((d) => live && setDrafts(d))
        : api.folder(folder).then((t) => live && setList(t));
    load.catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
    // Reload when the inbox changes too (an archive or snooze moves a thread here).
  }, [api, folder, inbox]);

  const loading = folder === "drafts" ? !drafts : !list;
  const count = folder === "drafts" ? drafts?.length : list?.length;
  return (
    <>
      <div className="screen">
        <FolderTabs on={folder} count={count} />
        <div className="pad">
          <div className="bigtitle">{meta?.label ?? folder}</div>
          {!loading && !!count && (
            <div className="muted" style={{ fontSize: 15, marginTop: 2 }}>
              {count} {count === 1 ? "email" : "emails"}
              {folder === "snoozed"
                ? " · soonest back first"
                : " · newest first"}
            </div>
          )}
        </div>
        <div style={{ marginTop: 10 }}>
          {error ? (
            <Empty title="Could not load this folder" sub={error} />
          ) : loading ? (
            <div style={{ display: "grid", placeItems: "center", padding: 40 }}>
              <Spinner />
            </div>
          ) : folder === "drafts" ? (
            drafts!.length ? (
              drafts!.map((d) => <DraftRow key={d.id} d={d} />)
            ) : (
              <Empty title={meta?.empty ?? "Nothing here"} />
            )
          ) : list!.length ? (
            list!.map((t) => (
              <ThreadRow
                key={t.id}
                thread={t}
                accountColor={color(t.accountId)}
              />
            ))
          ) : (
            <Empty title={meta?.empty ?? "Nothing here"} />
          )}
        </div>
      </div>
      <TabBar on="inbox" />
    </>
  );
}

function DraftRow({ d }: { d: GmailDraft }) {
  const open = () =>
    go(
      `compose?draft=${encodeURIComponent(`${d.accountId}:${d.id}`)}${d.threadId ? `&reply=${encodeURIComponent(d.threadId)}` : ""}`,
    );
  return (
    <button
      className="row"
      style={{ width: "100%", textAlign: "left" }}
      onClick={open}
    >
      <div className="meta">
        <div className="top">
          <span className="from">
            <span style={{ color: "var(--danger)", fontWeight: 600 }}>
              Draft
            </span>
            {d.to.length
              ? ` · To ${d.to.map((a) => displayName(a)).join(", ")}`
              : ""}
          </span>
          <span className="time">{listTime(d.updatedAt)}</span>
        </div>
        <div className="subj">{d.subject || "(No subject)"}</div>
        <div className="snip">{d.snippet}</div>
      </div>
    </button>
  );
}
