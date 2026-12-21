# Voice Assistant ("Hey Uniox") — Design

**Date:** 2026-12-21
**Status:** Awaiting Ruben's approval
**Milestone branch:** `milestone/voice-assistant`

## Intent

Ruben wants to run his working day hands-free from the Mac: say "Hey Uniox",
hear where his projects stand (the Daily brief that the Claude routine writes
on each Notion project page), and send work off to Claude without opening
Notion. Today the "Assign to Claude" button only changes a Notion status, and
the task waits for the Claude task runner's 13:19 weekday run. Voice should
start that work at once, after a spoken "yes".

This builds on the orb assistant (`2026-08-19-orb-ai-assistant-design.md`),
which can chat with Claude but has no tools.

## Goals

1. **Wake word.** "Hey Uniox" works whenever Uniox is running, including when
   its window is hidden or another app is in front. A short chime and the orb
   lighting up show it is listening.
2. **Speak and be understood.** What Ruben says after the wake word goes to
   ElevenLabs speech-to-text. The transcript appears in the orb chat as he
   speaks. The turn ends when he stops talking.
3. **Spoken replies.** Claude's answer is spoken with an ElevenLabs voice and
   also shown as text in the chat.
4. **Interrupt by voice at any time.** While Uniox is speaking or Claude is
   still answering, Ruben can just start talking: speech stops within a
   moment, the unfinished answer is dropped, and Uniox listens to the new
   request. No wake word is needed to interrupt.
5. **Follow-up without the wake word.** After a reply, Uniox keeps listening
   for a few seconds (default 8 s) so Ruben can answer or follow up. Silence
   ends the conversation.
6. **Tools.** The assistant can:
   - read the Daily brief and Claude status of one project or all active
     projects;
   - list tasks (Ruben's, Claude's, waiting for Ruben, by project);
   - assign a task to Claude **and start the task runner now**;
   - start another named Claude scheduled task (for example "refresh the daily
     brief", "process meeting notes");
   - search local mail and look up the local calendar for quick answers.
7. **Confirmation before work starts.** Any tool that changes something or
   starts cloud work first says back what it will do and waits for "yes"
   (spoken, or a click on the Confirm button in the chat). "No", silence or
   anything else cancels. Reading tools never ask.
8. **The Assign to Claude button** in the morning brief and on the board also
   starts the task runner straight away (no confirmation: the click is the
   confirmation).

## Non-goals (this milestone)

- The phone app (a later milestone).
- Controlling other Mac apps (clicking, typing): Uniox only acts through its
  own data, Notion and Claude scheduled tasks.
- Listening when Uniox is not running.
- Sending email, merging PRs or any action the scheduled tasks themselves
  don't already do. Email answers stay read-only.
- Editing scheduled tasks (their prompts or schedules) from Uniox.

## Anti-goals (a failure even if it "works")

- Microphone audio leaving the Mac before the wake word is heard.
- Any work started without an explicit "yes" (or click).
- API keys or routine tokens reaching the renderer, logs, files on disk in
  plain text, or the repo.
- Uniox talking over Ruben: if he speaks, it must stop.
- Hearing itself: its own voice must not trigger a false interruption or be
  transcribed as Ruben's request.

## Approaches considered

| | How | Trade-off |
|---|---|---|
| **A. Uniox runs the conversation (chosen)** | On-device wake word → ElevenLabs speech-to-text → Claude with tools in Uniox's main process → ElevenLabs text-to-speech | Data path stays as today (Notion, mail and calendar content only go to Anthropic; ElevenLabs only gets audio and the text to speak). Confirmation enforced in code. Pay ElevenLabs only for audio. More code for turn-taking and interruption. |
| B. ElevenLabs Agents platform | ElevenLabs hosts the conversation, Claude as its LLM, Uniox runs tools when asked | Least code, natural turn-taking built in, but debriefs and mail answers pass through ElevenLabs' servers, per-minute billing, and tool rules split between their dashboard and Uniox. |
| C. Local-only speech | whisper.cpp + macOS voices | Private and free, but Ruben chose cloud speech for quality. |

Ruben picked **A**, with voice interruption at any time.

## Decided by Ruben

- Mac desktop app first; phone later.
- Wake word activation.
- Cloud speech: **ElevenLabs** for both speech-to-text and voice (he has an
  account).
- Route A.
- Interrupt by voice at any time.
- Confirm before starting work.
- **English and Spanish:** Uniox understands both, replies in the language
  Ruben spoke in that turn, and accepts yes/no in either language. The
  ElevenLabs voice and model must be multilingual.
- **Wake word stays on Picovoice Porcupine**, on a paid plan if the free
  personal terms don't fit. No switch to another engine.

## Design

### Parts and where they live

```
renderer (sandboxed React)                      main process (privileged)
───────────────────────────                     ─────────────────────────
VoiceController (state machine)                 VoiceService
  mic (getUserMedia, echo cancellation)           ElevenLabs STT stream (key from CredentialStore)
  wake word (Porcupine Web, on-device)            ElevenLabs TTS stream
  voice activity detector (on-device)             AiService + tool loop
  audio playback (Web Audio)                      Tools → Notion, sync DB, RoutineClient
  orb + chat UI                                   RoutineClient (fires Claude routines)
        │  ▲                                      CredentialStore (safeStorage)
        └──┴── typed IPC: audio frames up, transcript/text/audio chunks down
```

- Mic capture, wake word, voice activity detection and playback run in the
  renderer, where Web Audio and getUserMedia are.
- Everything that holds a key or calls a cloud service runs in main:
  ElevenLabs, Anthropic, Notion and the routine tokens never reach the
  renderer. The renderer sends raw audio frames (after the wake word only) to
  main over IPC; main streams them to ElevenLabs and pushes transcript, reply
  text and reply audio back, mirroring the existing `ai:chunk` push channel.

### Conversation states

```
idle ──"Hey Uniox"──▶ listening ──end of speech──▶ thinking ──first audio──▶ speaking
  ▲                       ▲  │                        │                       │
  │                       │  └─silence, no words──▶ idle                       │
  │                       └──── Ruben speaks (interrupt) ◀────────────────────┘
  └──── follow-up window (8 s) ends with silence ◀── reply finished
```

- **idle:** only the on-device wake word engine hears the mic. Nothing is
  sent anywhere. A menu-bar indicator shows the wake word is armed (and can
  turn it off).
- **listening:** audio frames go to ElevenLabs streaming speech-to-text; the
  partial transcript shows in the chat. The end of the turn is detected by the
  voice activity detector (silence ~700 ms, tunable) or by ElevenLabs'
  end-of-utterance signal, whichever comes first.
- **thinking:** the final transcript becomes a user message in the existing
  orb conversation. Claude runs with tools (see below). Text streams into the
  chat; sentences are sent to ElevenLabs text-to-speech as they complete, so
  speech starts before the whole answer is written.
- **speaking:** audio plays. The voice activity detector keeps running on the
  mic.
- **Interrupt:** if Ruben starts speaking in thinking or speaking (voice
  detected for ~250 ms, to ignore coughs and clicks): stop playback at once,
  abort the Claude turn (`ai:stop`) and the text-to-speech stream, keep what
  was already shown in the chat marked as interrupted, and go to listening
  with the audio that triggered the interrupt included. A confirmed action
  that already started is **not** undone by an interruption.
- **Follow-up window:** after a reply ends, listen without the wake word for
  8 s. Speech continues the same conversation; silence returns to idle.
- Clicking the orb or the push-to-talk hotkey (⌘⇧Space, configurable) also
  starts listening, so voice works when the wake word is off or misses.

### Not hearing itself

Interruption only works if Uniox's own voice is removed from the mic. Use
the browser's echo cancellation (`getUserMedia` with `echoCancellation: true`)
and play replies through Web Audio in the same renderer so Chromium's echo
canceller has the reference signal. As a second guard, while speaking, the
interrupt threshold is raised and a candidate interrupt is ignored if its
transcript matches the text currently being spoken. With headphones this is
moot. The plan must include a spike to check this on a real Mac with laptop
speakers before building the rest (see Risks).

### Tools (main process)

Tools are Anthropic tool definitions run in a tool loop inside `AiService`
(the orb's first version explicitly had none). Each tool is marked **read**
or **act**.

| Tool | Kind | What it does | Built on |
|---|---|---|---|
| `get_debriefs(project?)` | read | Daily brief, "Claude status" (incl. Waiting for you) and Updated time for one project (fuzzy name match) or all active projects | `fetchProjectDebriefs` (`packages/main/src/notion.ts`) |
| `list_tasks(filter)` | read | Tasks by owner, status (incl. Assign to Claude, Claude needs you, Review requested) and project | the board data behind `notion:board` |
| `assign_to_claude(task_id)` | act | Sets Status to "Assign to Claude", then fires the task runner with the task's name and URL in the fire text | `notion:set-status` logic + RoutineClient |
| `start_routine(name)` | act | Fires a configured routine by its friendly name | RoutineClient |
| `search_mail(query, limit)` | read | Local full-text search over synced mail; returns sender, subject, date, snippet | `search:threads` (FTS5) |
| `get_calendar(start, end)` | read | Local calendar events in a range ("what's next", "am I free at 3") | `calendar:events` |

**Confirmation gate (enforced in code, not in the prompt).** When Claude calls
an act tool, `AiService` does not run it. It returns a pending action to the
renderer with a one-line summary written by Uniox from the tool arguments (for
example "Assign *Fix FABLE footer* to Claude and start the task runner", or
the Spanish equivalent when Ruben spoke Spanish). Uniox speaks "…, OK?" /
"…, ¿vale?" and shows Confirm / Cancel in the chat. A "yes"-type reply in
English or Spanish (yes, yeah, OK, do it, go ahead, confirm; sí, vale, dale,
venga, hazlo, adelante) or a click runs it; anything else, or 10 s of
silence, cancels. The tool result sent back to Claude says what
happened. Only one action is pending at a time.

**Context sent with each turn** stays as the orb does today (view, open
thread, etc.), plus a short system prompt for voice: answer in one to three
spoken sentences, no markdown, offer detail on request, name projects and
tasks the way Notion does, and reply in the language of Ruben's last spoken
turn (English or Spanish; Notion names stay as written).

### Starting Claude scheduled tasks (RoutineClient)

- Fires a routine with
  `POST https://api.anthropic.com/v1/claude_code/routines/{routine_id}/fire`,
  `Authorization: Bearer <routine token>`, body `{ "text": "<what to do>" }`,
  and the beta header the docs require (search results show
  `anthropic-beta: experimental-cc-routine-2026-04-01`; **the builder must
  confirm the current endpoint, header and response shape in the Claude docs**,
  because this could not be read directly while designing).
- The response's session URL is shown in the chat as a link ("Started. Open
  the session").
- Each call starts a new cloud session (no idempotency key), so Uniox
  batches fires: assigns are collected for 20 s after the last one, then the
  task runner is fired **once**, with every task assigned in that window
  named in the fire text. Other routines: at most one fire per routine per
  60 s. Overlapping runs are already safe because the task runner claims each
  task (sets "In progress", reads it again and skips it if anything changed)
  before working on it, and takes at most 3 tasks per run. *(Builder-check
  answer, Claude's call.)*
- Errors are spoken plainly: no token configured, token rejected (401/403),
  rate-limited, network down.
- **Settings → Voice → Claude scheduled tasks:** a small list Ruben fills in:
  friendly name ("task runner"), routine id (`trig_…`), token, and optional
  spoken aliases. Tokens are stored in `CredentialStore` (safeStorage, like
  the Notion token) and never shown again after saving. The task runner entry
  is required for assign-and-start; others are optional.
- The task runner's own prompt already accepts "a line naming a task" in the
  fire text and still processes every qualifying task.

### The Assign to Claude button

All three places that set "Assign to Claude" (the button in `BriefTasks.tsx`,
the one in `BriefProjects.tsx`, and moving a card on the board in
`KanbanView.tsx`) call the same main-process `assign_to_claude` path (status +
fire), without the voice confirmation. Where the status change shows an Undo
toast (the board), the fire waits until the Undo window has passed, so an
undone misdrop never starts a cloud session; the 20 s batching above runs
after that. If no task-runner token is configured, behaviour is as today
(status only) and the toast says "Claude will pick it up at 13:19".
*(Builder-check answer, Claude's call.)*

### Which conversations get tools

Tools and the confirmation gate apply to the **orb conversation**, whether a
turn was spoken or typed: voice turns are messages in the same orb chat. The
gate itself is not voice-specific: typed turns confirm with the Confirm /
Cancel buttons only; voice turns also accept a spoken yes/no and time out
after 10 s. Other users of `ai:chat` (composer assistant chip, quick reply,
brief and card generators) stay tool-free. *(Builder-check answer, Claude's
call.)*

### ElevenLabs

- **Speech-to-text:** ElevenLabs Scribe, realtime streaming over WebSocket from
  main, so the transcript appears as Ruben speaks. Language auto-detect
  (English and Spanish expected).
- **Text-to-speech:** ElevenLabs streaming text-to-speech with a low-latency
  **multilingual** model and a voice that speaks both English and Spanish; sentence-by-sentence input; PCM or MP3 chunks pushed to the renderer.
- **Settings → Voice:** API key (stored in `CredentialStore`), voice (picked
  from the account's voices list, with a "Test voice" button), wake word on/off,
  follow-up window length, push-to-talk hotkey.
- The builder picks the exact model ids and endpoints from ElevenLabs' current
  docs.

### Wake word

- Picovoice **Porcupine** Web SDK in the renderer, with a custom "Hey Uniox"
  keyword trained in Picovoice Console (free for personal use). The `.ppn`
  model file ships with the app; the Picovoice AccessKey is entered in
  Settings → Voice and stored in `CredentialStore`, then passed to the
  renderer only for initialising Porcupine. (Porcupine needs its AccessKey in
  the process that runs it; this is the one key the renderer holds, and it
  grants nothing beyond running the wake word.)
- Ruben trains the keyword in his Picovoice account; the builder documents the
  steps in the README. If the free personal terms don't fit (limits, expiry,
  online key checks), Ruben will pay for a Picovoice plan; the builder flags
  this to him rather than switching engines.
- "Hey Uniox" is trained as an English keyword; it works whichever language
  Ruben then speaks.

### macOS specifics

- Microphone permission: add `NSMicrophoneUsageDescription` through
  `mac.extendInfo` in `electron-builder.yml`; ask with
  `systemPreferences.askForMediaAccess('microphone')` when voice is first turned
  on, and show a clear message with a link to System Settings if denied.
- Ad-hoc signing (current setup) is fine for the mic permission; macOS asks
  once per build signature, which may mean re-asking after updates. Note this
  in the README.
- The window that runs the voice pipeline must keep running when hidden:
  `backgroundThrottling: false` for it (or a dedicated hidden window for
  voice, builder's call).
- Global push-to-talk hotkey via `globalShortcut`.

## Cost and privacy (for the README)

- Nothing leaves the Mac until the wake word or push-to-talk.
- ElevenLabs receives Ruben's speech audio and the reply text to speak.
- Anthropic receives the conversation and tool results (debriefs, task lists,
  mail snippets, calendar items), as the orb already does.
- Billing: ElevenLabs credits for seconds of speech in and out; Anthropic API
  tokens per turn (billed to the API key, not the Claude subscription); each
  fired routine is a Claude Code cloud session on Ruben's plan.

## Testing

- Unit: tool definitions and handlers (debrief formatting, task filtering,
  fuzzy project and task matching), confirmation gate (act tools never run
  without confirm; cancel on no or timeout; one pending action), yes/no
  classifier in English and Spanish, RoutineClient (mocked fetch: success, 401, 429, double-fire
  guard), voice state machine (wake → listen → think → speak, interrupt from
  thinking and speaking, follow-up window, silence).
- Integration: ElevenLabs and routine clients against recorded fixtures; no
  live keys in CI.
- E2E (existing `pnpm e2e` harness): push-to-talk with a canned audio file and
  stubbed services, transcript appears, reply shown, Confirm flow for
  assign-to-Claude.
- Manual on a real Mac: wake word from across the room, interrupting over
  laptop speakers, permission prompts, hidden window.
- Repo checks before ready for review: `pnpm typecheck && pnpm lint`,
  `pnpm test:electron`, `pnpm build && pnpm e2e`.

## Risks

1. **Echo during interruption** (highest). If Chromium's echo cancellation
   doesn't remove Uniox's own voice well enough on laptop speakers, it will
   interrupt itself. Mitigation: spike first; fallbacks are the raised
   threshold and transcript match above, and a setting "interrupt only with
   'Hey Uniox'" if needed.
2. **Routine fire API is a research preview.** It may change; RoutineClient is
   isolated so it can be updated in one place.
3. **Latency.** Wake → first spoken word should be under ~2 s for short
   answers. Use streaming everywhere and a fast Claude model for voice turns
   (setting, default to the orb's model).
4. **New dependencies:** `@picovoice/porcupine-web` (+ its web voice processor)
   for the wake word, an on-device voice activity detector
   (`@ricky0123/vad-web` or equivalent), and the ElevenLabs SDK or plain
   WebSocket/fetch. Each to be justified in the PR description.

## Left to the builder

- Exact ElevenLabs and Picovoice endpoints, models and package versions.
- Whether voice runs in the main window or a dedicated hidden window.
- File and module names, following the repo's existing patterns.
- Fuzzy matching approach for project and task names.
- The exact interrupt thresholds, tuned during the spike.
