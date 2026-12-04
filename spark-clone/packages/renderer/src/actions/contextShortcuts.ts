/**
 * Keys that live outside the action registry: handled by one surface (the
 * composer, calendar, Sprint board, card strip…) rather than dispatched
 * globally. Listed here only so the Keyboard shortcuts sheet can show them;
 * the handlers stay with their surfaces. Each entry is one row: a label and
 * one or more key combos (shown with "or" between them).
 *
 * When a surface gains a key, add its row to that surface's section here.
 * Global shortcuts belong in ACTIONS (registry.ts) instead, which the sheet,
 * Command Center and tooltips all read.
 */
export interface ContextShortcut {
  label: string;
  keys: string[][];
}

export const CONTEXT_SHORTCUTS: { section: string; rows: ContextShortcut[] }[] =
  [
    {
      section: "Lists & panels",
      rows: [
        { label: "Move between sidebar, list and email", keys: [["←"], ["→"]] },
        { label: "Walk the mail sidebar", keys: [["↑"], ["↓"]] },
        { label: "Step into the panel on the right", keys: [["↩"]] },
        { label: "Back out (email, search, group, view)", keys: [["Esc"]] },
        { label: "Walk messages in an open thread", keys: [["↑"], ["↓"]] },
        { label: "Select a range of emails", keys: [["⇧", "click"]] },
        { label: "Add or remove one email", keys: [["⌘", "click"]] },
        { label: "Clear the selection", keys: [["Esc"]] },
        {
          label: "Switch between Commands and Go to",
          keys: [
            ["⌘", "K"],
            ["⌘", "L"],
          ],
        },
      ],
    },
    {
      section: "Home",
      rows: [
        { label: "Walk priority emails", keys: [["↑"], ["↓"]] },
        { label: "Open the focused email", keys: [["↩"]] },
      ],
    },
    {
      section: "New senders",
      rows: [
        {
          label: "Step up into the cards (from the first email)",
          keys: [["↑"]],
        },
        {
          label: "Accept ⇄ Block, then next / previous card",
          keys: [["←"], ["→"]],
        },
        { label: "Accept or block the focused sender", keys: [["↩"]] },
        { label: "Back to the list", keys: [["↓"]] },
      ],
    },
    {
      section: "Search",
      rows: [
        { label: "Run the search", keys: [["↩"]] },
        { label: "Walk recent searches", keys: [["↑"], ["↓"]] },
        { label: "Jump into the results", keys: [["↓"]] },
        { label: "Clear and close", keys: [["Esc"]] },
      ],
    },
    {
      section: "Suggested times",
      rows: [
        { label: "Reply with that time", keys: [["click"], ["↩"]] },
        {
          label: "Pick several times",
          keys: [
            ["⇧", "click"],
            ["⇧", "↩"],
          ],
        },
        { label: "Reply with the picked times", keys: [["↩"]] },
      ],
    },
    {
      section: "Chat reading layout",
      rows: [
        {
          label: "Reply all / reply in the box at the bottom",
          keys: [["R"], ["⇧", "R"]],
        },
        { label: "Add someone in Cc", keys: [["⇧", "⌘", "C"]] },
        { label: "Scroll the conversation", keys: [["↑"], ["↓"], ["Space"]] },
        { label: "Assistant menu", keys: [["⌘", "."]] },
        { label: "Send", keys: [["⌘", "↩"]] },
        {
          label: "Insert link (selected text becomes the link)",
          keys: [["⇧", "⌘", "K"]],
        },
        {
          label: "Bold / Italic / Underline",
          keys: [
            ["⌘", "B"],
            ["⌘", "I"],
            ["⌘", "U"],
          ],
        },
        {
          label: "Bullet / numbered list",
          keys: [
            ["⇧", "⌘", "8"],
            ["⇧", "⌘", "7"],
          ],
        },
        {
          label: "Format menu: select text, then right-click",
          keys: [["right-click"]],
        },
      ],
    },
    {
      section: "Composer",
      rows: [
        { label: "Send", keys: [["⌘", "↩"]] },
        { label: "Close (asks before discarding)", keys: [["Esc"]] },
        { label: "Open in its own window", keys: [["⇧", "⌘", "O"]] },
        { label: "Insert link", keys: [["⇧", "⌘", "K"]] },
        {
          label: "Add times when everyone in To is free",
          keys: [["⇧", "⌘", "A"]],
        },
        {
          label: "Bold / Italic / Underline",
          keys: [
            ["⌘", "B"],
            ["⌘", "I"],
            ["⌘", "U"],
          ],
        },
        {
          label: "Bullet / numbered list",
          keys: [
            ["⇧", "⌘", "8"],
            ["⇧", "⌘", "7"],
          ],
        },
        {
          label: "Go to To / Cc / Bcc",
          keys: [
            ["⌘", "1"],
            ["⌘", "2"],
            ["⌘", "3"],
          ],
        },
        {
          label: "Go to Subject / Body / From",
          keys: [
            ["⌘", "4"],
            ["⌘", "5"],
            ["⌘", "6"],
          ],
        },
        { label: "Pick a suggested address", keys: [["↑"], ["↓"], ["↩"]] },
        {
          label: "On close: Delete / Keep editing / Save",
          keys: [["D"], ["K"], ["S"]],
        },
      ],
    },
    {
      section: "Calendar",
      rows: [
        { label: "Go to today", keys: [["T"]] },
        { label: "New event (opens Find a time)", keys: [["C"]] },
        { label: "New event on the focused day", keys: [["↩"]] },
        {
          label: "Month / Week / Day / Agenda",
          keys: [["M"], ["W"], ["D"], ["A"]],
        },
        { label: "Search events, past or future", keys: [["⌘", "F"]] },
        { label: "Previous / next day (pages weeks)", keys: [["←"], ["→"]] },
        { label: "Roll the week by days", keys: [["swipe"], ["⇧", "scroll"]] },
        { label: "Week up / down, or scroll hours", keys: [["↑"], ["↓"]] },
        {
          label: "Agenda: walk events and free slots, switch column",
          keys: [["↑"], ["↓"], ["←"], ["→"]],
        },
        { label: "Show / hide calendars", keys: [["P"]] },
        { label: "Edit the open event", keys: [["E"]] },
        { label: "Join the open event’s meeting", keys: [["⇧", "⌘", "J"]] },
        { label: "Book the next free slot (Agenda)", keys: [["F"]] },
        { label: "Open the event Account menu", keys: [["⌥", "↓"]] },
        { label: "Calendar sidebar", keys: [["⌘", "\\"]] },
        { label: "Side panel", keys: [["⌘", "/"]] },
        { label: "Fold the left pane (Agenda: today pane)", keys: [["/"]] },
        { label: "Close the panel, then back to mail", keys: [["Esc"]] },
      ],
    },
    {
      section: "Calendar search",
      rows: [
        { label: "Walk the results", keys: [["↑"], ["↓"]] },
        { label: "Jump to the event", keys: [["↩"]] },
        { label: "Close", keys: [["Esc"]] },
      ],
    },
    {
      section: "Sprint board",
      rows: [
        { label: "Move between cards", keys: [["←", "→", "↑", "↓"]] },
        { label: "Open the card", keys: [["↩"]] },
        { label: "Close the card, then leave the board", keys: [["Esc"]] },
      ],
    },
    {
      section: "Assistant menu (⌘.)",
      rows: [
        { label: "Move between actions", keys: [["↑", "↓"]] },
        { label: "Run the highlighted action", keys: [["↩"]] },
        { label: "Run an action by its number", keys: [["1"], ["2"], ["3"]] },
        { label: "Close", keys: [["Esc"]] },
      ],
    },
    {
      section: "Assistant (⌘J)",
      rows: [
        { label: "Walk the suggested actions", keys: [["↑"], ["↓"]] },
        { label: "Run the action, or ask", keys: [["↩"]] },
        { label: "Send in the chat", keys: [["↩"]] },
        { label: "New line", keys: [["⇧", "↩"]] },
        { label: "Close the actions, then the chat", keys: [["Esc"]] },
      ],
    },
    {
      section: "Settings",
      rows: [
        { label: "Walk the sections", keys: [["↑"], ["↓"]] },
        { label: "Step into a section", keys: [["→"], ["↩"]] },
        { label: "Move between settings", keys: [["↑"], ["↓"]] },
        { label: "Back to the sections", keys: [["←"]] },
        { label: "Close", keys: [["Esc"]] },
      ],
    },
  ];
