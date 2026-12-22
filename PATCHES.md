# MrSvin application patches

This source fork is based on Mr. Mak Workspace 0.6.6, commit
`f096373fd0a7d02ce97d18ec5ce68c6bfcb98b54`. The patches below are part of the
source and are included when the app is built. The repository contains no
previous owner's cards, chat history, account keys or saved settings.

## 1. Claude and Codex usage panel

The Usage button next to New chat opens plan-usage windows, reset times and
links to the provider's usage page. Both sources use local CLI records.

The Chats header shares the panel's usage data. Each enabled provider with
an active five-hour limit shows an icon, a ring and the percentage remaining.
Rings are blue at 80% or above, green from 20% through less than 80%, and red
below 20%. At 85% weekly usage or above, the header shows the weekly remainder
with the label **Неделя**. Tooltips show the reset time when available.
Test: `header-usage-ui.mjs`.

- Claude Code supplies rate limits to `claude-statusline.mjs`, configured in
  the settings file passed to chats at launch. `claude-usage.mjs` reads its
  locally saved summary. A status line configured by the user or project wins.
- `codex-usage.mjs` reads the newest limits recorded in local Codex session files,
  including conversations started outside the app. It does not read login keys.
- `usage.mjs`, `UsagePanel.tsx` and `/api/usage` provide the panel.

- Codex itself shows how much of a limit is left, so its meters give both
  figures, for example `70% used · 30% left`; Claude keeps the used figure.
- Codex thread IDs are UUIDv7, whose first 48 bits are the start time that names
  the rollout folder. The open Codex chats' IDs (`CodexUsage.threads`, set in
  `server.mjs`) add their folders, so a chat that continues a thread started
  more than a week ago reports the current limits.
- All Claude chats write one file, and an idle chat redraws its status line with
  the limits of its own last reply. `record` in `claude-statusline.mjs` keeps a
  saved window over an older one, over a lower percentage in the same window
  and, until it expires, over missing data. After an early reset by Anthropic or
  a change of account, the old figure can stay until its window ends.

Tests: `usage.test.mjs`, `claude-usage.test.mjs`, `codex-usage.test.mjs` and `ui.mjs`.
Usage becomes available only after the CLI has recorded it. A missing status
line or native session record is reported as unavailable. The same status line
also records each chat's context window for patch 10.

## 2. Limit-reset notifications

When a usage window that was at least 80% used reaches its recorded reset time,
the app announces it once. `UsageAlerts` checks locally recorded limits every
30 seconds and keeps announced resets in ignored runtime state.

`platform.mjs` provides the platform notification command. Windows uses the
fork's Chats identity, `com.mrsvin.workspace.windows.chats`, registered by the
native shortcut code. Service shutdown stops the watcher.

Test: `usage.test.mjs`. Tests do not send real desktop notifications.

## 3. Ctrl+click opens the alternate browser

Plain web-link clicks use the default browser. Ctrl+click uses Floorp when it is
installed, or the executable named by `MRMAK_ALT_BROWSER` in the local `.env`.
If that browser cannot start, the default browser is used.

The route covers terminal links, Markdown documents, report links and Usage
links. It accepts only HTTP/HTTPS URLs. Reports send a user-activated message
from their isolated content origin; they do not receive the service token.
On Windows, Explorer starts the browser outside the app's child-process job so
it survives app shutdown. Link-specific download handlers keep their behavior.

Implementation: `links.mjs`, `platform.mjs`, `report-chrome.mjs`, `client.ts`
and `TerminalPane.tsx`. Tests: `links.test.mjs` and `links-ui.mjs`.

## 4. Mr. Свин identity

Application UI labels, messages and the assistant display name use **Mr. Свин**.
The mobile UI and manifest keep that identity as well. Native source builds use
the product name **MrSvin Workspace**, executable `mrsvin-workspace.exe`,
identifier `com.mrsvin.workspace`, separate native settings and MrSvin shortcuts.

Internal source/protocol names such as `MakComposer`, `.mrmak`, `MRMAK_*`,
`mrmak:*` and asset filenames remain compatible. Upstream attribution and
licenses keep the original project's name. Do not rename native CLI integrations
or import someone else's settings to achieve the display identity.

After an upstream update, review new visible strings. Keep native product,
shortcut and notification identities aligned. UI tests assert renamed labels.
The macOS launcher is `Start MrSvin.command` and the bundle is
`MrSvin Workspace.app`; `Setup.ps1 -Mode Update` and `scripts/update-helpers.ps1`
look only for the MrSvin executable, uninstall entry and install folder.

## 5. Russian coordinator and voice persona

The Talk coordinator and optional voice companion introduce themselves as
**Мистер Свин** and speak Russian by default. The voice language rule overrides
an older or custom delivery style. Fixed quick-command replies are Russian.
Interface controls, error messages, stored report defaults and chat titles keep
their existing language contract.

Implementation: `coordinator.mjs`, `voice-profile.mjs`, `quick-actions.mjs`.
Tests: `voice-language.test.mjs`, `quick-actions.test.mjs` and `voice-ui.mjs`.
Automated tests use stubs and do not connect to a live model or paid voice API.

## 6. Save all chats and restart

The Chats corner menu offers **Save all chats and restart**. The user confirms
the action; the dialog warns if a chat is still working. The service captures
native conversation IDs, saves screens and settings, then requests a graceful
quit and restart through an Explorer-launched helper. Open conversations resume
when the app returns. An interrupted agent reply does not continue by itself.

Implementation: `AppMenu.tsx`, `app-menu.css`, `sessions.save()`, the authenticated
`/api/restart` route and `restart.mjs`. Only the actual desktop entry point passes
the restart function; test services cannot restart an installed app. The voice
dock clears the mobile, pin, Workspace and menu buttons.

Tests: `restart.test.mjs` and `menu-ui.mjs`. Never call the restart helper with a
real app PID in a test. During an agent-assisted software update, tell the owner
when to close/restart and let them do it; finish an in-app answer before quit.

## 7. Delete History and optionally its local CLI copy

Each History row has a delete button and confirmation. It removes the app's
History entry and saved screen; an open chat is closed first. A separate checkbox,
off by default, can also delete the local Claude/Codex conversation and its prompt
history. OpenCode and Kimi dialogs explain that their own stores remain.

`native-delete.mjs` validates a UUID before creating any path. CLI deletion is
completed before removing the History row, so a failure keeps an entry to retry.
The Codex fallback deletes each confirmed rewind segment before its original
rollout. A competing original rollout leaves the transcript files in place.
Test services receive a stub; only the desktop entry point can delete native data.
The CLI-history rewrite can race with a concurrent append, so avoid deleting a
conversation while another process is writing the same history file. Local
deletion does not remove data already held by a provider.

Implementation: `HistoryDelete.tsx`, `history-delete.css`, `sessions.delete()`
and the authenticated delete route. Tests: `history-delete.test.mjs` and
`history-delete-ui.mjs`, entirely inside temporary homes with fake sessions.

## 8. Question and permission marks

A tab shows a yellow **?** while its agent needs an answer and **!** while it
needs permission. An open mark replaces the red unread dot. A Codex background
question keeps the working glow beneath the question mark.

- Claude's `PermissionRequest` hook reports a tool name and timestamp to the
  current chat's own temporary file. It makes no permission decision and retains
  no tool input. Existing user hooks remain configured. Confirming keys close a
  permission mark; navigating a question dialog does not prematurely close it.
- Codex question calls and matching outputs are read from native session events.
  Background questions remain until the next user message/turn.
- A Codex approval menu can also supply a transient public permission mark.
  It is scoped to the current process and native conversation, clears when the
  menu closes, and preserves native requests such as background questions.
- A final answer ending in a question mark is treated as a question by punctuation
  and cleared when the answer is seen. This is a heuristic.

Implementation: `requests.mjs`, `claude-request-hook.mjs`, `native-events.mjs`,
`sessions.mjs`, `SessionLogo.tsx`, `chatActivity.ts` and `session-request.css`.
Tests: `requests.test.mjs`, `requests-ui.mjs` and `activity.test.mjs`. The chat
selector, waiting sound and Windows taskbar use the same public request state.

## 9. Second Claude subscription profile

New chat offers **Claude 2** with a blue icon. It runs the same Claude Code CLI
with `CLAUDE_CONFIG_DIR=<workspace state>/claude-2` (normally `.mrmak/claude-2`)
and signs in to its own subscription on first use. The original Claude profile,
its command, credentials and configuration path stay unchanged; neither profile
is copied. Inherited Anthropic/Claude credential and provider overrides are
removed from the Claude 2 launch only.

The profile is stored as the chat's agent and used for launch, resume, native
IDs, effort, activity, transcripts, mobile messages, the Conversation view,
handoffs, message editing, command completion and explicit CLI-history
deletion. Identical native IDs in different profiles never read or delete the
other profile's transcript. Each profile has its own usage files and reset
notices.

Implementation: `claude-profiles.mjs` and profile-aware code in `agents.mjs`,
`sessions.mjs`, `claude-usage.mjs`, `native-events.mjs`, `native-delete.mjs`,
`mobile-transcript.mjs`, `chat-commands.mjs`, `handoff.mjs`, `message-edit.mjs`,
the UI types and pickers. Tests: `claude-profiles.test.mjs` and
`claude-profiles-ui.mjs`. No real login or paid model turn is used.

## 10. Context meter

Each chat pane shows one context indicator to the left of the Conversation and
Terminal controls. It uses native reports for Codex,
Claude, Claude 2, OpenCode and Antigravity and shows the known token count when
a limit is unavailable. The Claude and Claude 2 indicators open details showing
usage by category from Claude Code's `/context` (deferred tools last) and expandable MCP tool, memory
file, skill and agent lists. **Обновить** sends `/context`, a local Claude Code
command that spends no tokens, and waits for its report.

- Claude totals come from `context_window` in the status line data, recorded per
  chat in `<state>/claude-context/<session id>.json` (`claude2-context` for
  Claude 2) only when a value changes. With a user's own status line, the total
  is estimated from the newest reply's token usage and the last report's window.
  `/compact` clears the value until the next reply. A status-line record
  without usage counts as compacted only after a transcript `compact_boundary`;
  a conversation without a reply yet (a new chat, or one just cleared with
  `/clear`, see patch 11) shows no data instead.
- The `/context` report is read from the transcript record Claude Code writes
  for it; the Conversation view already hides such meta records.
- Codex reports only its total, from the newest `token_count` session event.
- Refresh is refused unless the chat runs, the agent is idle, no CLI menu is
  open and the input box holds only the empty prompt, so a draft is never sent.

Implementation: `context-usage.mjs`, `claude-statusline.mjs`, the
`/api/sessions/<id>/context` routes, `ContextMeter.tsx` and `context-meter.css`.
Tests: `context-usage.test.mjs`, `context-ui.mjs`, `context-usage-ui.mjs`
and `split-ui.mjs`.

## 11. Chats follow /clear and never stay busy after local commands

Claude Code starts a new session ID and transcript on `/clear`. The settings
file passed at launch also carries a `SessionStart` hook with the patch 8
command. `claude-request-hook.mjs` appends the session ID to the chat's own
request file and prints nothing, because `SessionStart` output would enter the
model's context. `Sessions.followClaude` ignores the chat's own ID (startup)
and an ID another chat of the same profile shows, then switches the chat's
native ID and tails the new transcript. The context meter, activity, the
Conversation view and a restart resume follow the cleared conversation.

`nativeActivity` no longer starts a turn for user records that are local
commands (`/clear`, `/effort`, `/model` …), their output, `!` shell commands or
a compaction summary, which Claude Code also writes when it compacts an idle
chat by itself. Those records get no reply and left the chat looking busy.

Implementation: `claude-request-hook.mjs`, `requests.mjs`, `sessions.mjs` and
`native-events.mjs`. Tests: `requests.test.mjs`, `activity.test.mjs` and
`claude-usage.test.mjs`. `node desktop/service/test-clear.mjs --use-cli`
starts the signed-in Claude Code, runs `/clear` without a model turn, checks
that the chat follows the new ID and deletes both conversations.

## 12. Folder buttons at file paths

Files and folders an agent mentions can be shown in Explorer, with the file
selected; a folder opens. Only paths that exist get a button, absolute ones and
ones relative to the chat folder.

- Conversation: answers get a small folder button after links to local files,
  paths in `code` and paths in the text (`pathMentions.ts`, `PathReveal.tsx`).
  The user's own messages and code blocks get none. A backslash before
  punctuation inside a Windows path is kept, which Markdown would otherwise drop.
- Terminal of an agent chat: existing paths are links, and a folder icon sits on
  the first blank cell after each one, past closing punctuation, so it never
  covers text (`terminalPaths.ts`, xterm decorations). OSC 8 `file://` links
  also reveal their file.
- `POST /api/paths/check` reports which of at most 300 paths exist;
  `POST /api/reveal` accepts the chat to resolve a relative path and opens the
  nearest existing folder for a path that is gone.

Tests: `path-reveal.test.mjs` and `reveal-sound-ui.mjs`.

## 13. Quiet tones when a chat finishes or waits

The Chats window plays a soft falling pair of tones when a chat finishes its
turn and a rising pair, twice, when it starts waiting for an answer or a
permission. Several chats at once ring once; chats seen for the first time stay
silent. Settings → Chats turns it off and sets the volume (30% by default), with
previews. The tones are synthesized with Web Audio (`chatSound.ts`); no audio
file is shipped. Test: `reveal-sound-ui.mjs` with a recording Web Audio stub.

## 14. Buttons for the keys of a Codex side thread

A Codex side thread (`/btw`) names its keys in the bottom row: Ctrl+/ to switch,
Ctrl+C to close and F2 to view warnings. Agent chats use Ctrl+C for copy, and
xterm.js sends Ctrl+/ as 0x1F, which ConPTY delivers as Ctrl+Shift+-; a raw 0x03
becomes a console signal. ConPTY requests win32-input-mode, so the buttons under
the terminal send `CSI Vk;Sc;Uc;Kd;Cs;Rc _` key records, as Windows Terminal
does, and a typed Ctrl+/ in a Codex chat is sent the same way. A typed Ctrl+C
still copies. Implementation: `terminalKeys.ts` and `TerminalPane.tsx`.
Test: `reveal-sound-ui.mjs`. A live side thread needs a model turn and was not
part of the automated checks.

## 15. Reasoning effort in New chat

New chat shows Medium, High, XHigh and Max for Codex, Claude, Claude 2 and
Antigravity. The chat starts with that effort, and the last choice is the next
default (XHigh at first). The settings route validates `defaultEffort`.
Test: `effort-ui.mjs`.

## 16. Launch model selection

New chat remembers the launch model independently for Codex, Claude and Claude 2.
Clicking outside the dialog keeps it open and preserves its draft.

## 17. Split right in desktop Chats

Choose Split right on a chat to place it on the right of another open chat.
Both panes have independent terminals, conversation views and drafts.
Drag the divider or use its arrow keys to resize the panes.

## 18. Antigravity quota and provider visibility

Usage reads the official Antigravity CLI quota command on agy 1.1.11 or later.
Each model group shows its available windows, used and remaining percentages
and reset times. Show providers saves each checkbox in workspace settings.
Claude 2 starts hidden. Disabling Antigravity skips its quota requests. For
each active window in the header, the Antigravity badge uses the group with
the least remaining quota and identifies it in the tooltip.

## 19. Windows taskbar status

The Chats and Workspace taskbar buttons show a blue dot while an agent works
and a green check when a chat has an unread answer. Both marks appear together
if another answer is ready while work continues. Viewing a chat clears its
unread mark. The check disappears once all answers have been read. Closed chats
keep their mark in History but do not count towards the badge.

An orange exclamation mark takes priority when an agent asks a question or
requests permission. This includes Codex approval menus. After the request
clears, the badge shows the remaining activity. The service updates the badge
while the windows are minimized.

The taskbar tests in `desktop/service/test/activity.test.mjs` cover concurrent
chats, read acknowledgements and opening and dismissing a Codex approval menu.

The Codex icon uses the monochrome mark from the last page of OpenAI's
[Codex-maxxing white paper](https://cdn.openai.com/pdf/8a9f00cf-d379-4e20-b06f-dd7ba5196a11/OAI_WhitePaper_Codex-maxxing26.pdf#page=27).

## 20. Markdown pages and file previews

Workspace cards can use Markdown files directly. The shared reader supports
highlighted code with a copy button, checklists, tables, callouts, links to
headings and relative images. In desktop chats, click a Markdown file path to
preview it in Workspace. The folder button still reveals it in the file manager.

See [Markdown as a page](processes/workspace-authoring.md#markdown-as-a-page)
for the registration commands. The browser checks in `markdown-ui.mjs` and
`reveal-sound-ui.mjs` cover registration, navigation, previews and chat links.

## 21. New conversation in a disconnected tab

Choose **Reconnect** to retry the original session or **New conversation** to
start fresh in the same tab. The latter keeps the agent, working directory,
model, reasoning effort, permissions, tab position, group, color, pin, view and
split pane. The original entry and saved screen stay in History. A missing
provider transcript cannot be recovered by starting a new conversation.

Only stopped or exited agent chats offer this action. Shell terminals keep
Reconnect. A failed launch leaves the original tab open. The service tests in
`new-conversation.test.mjs` cover fresh IDs, duplicate requests and saved state.
The `new-conversation-ui.mjs` browser test covers both views and split panes.

## 22. Clean Claude Code screen after a tab switch

Returning to a chat tab rebuilds its terminal from the service's snapshot and
then appends only newer numbered output. Claude Code's fullscreen renderer
redraws only changed cells, so any mismatch stayed on screen as doubled lines
or leftovers of old text.

- `desktop/service/sessions.mjs`: `proc.onData` calls `receiveOutput(session,
  data)`, which also counts `session.received`. `parsed(session)` drains
  xterm's write queue until nothing arrived during the wait (at most 50
  passes). `snapshot()` and the screen loop in `persist()` use it. Before, a
  drain callback could fire while later output was still unparsed;
  `flushOutput` had already numbered it, so the tab skipped it.
- `src/desktop/TerminalPane.tsx`: after a snapshot on the alternate screen at
  an unchanged size, `repaint()` sends a height one row smaller and, 120 ms
  later, the real size. Each resize makes Claude Code clear the screen and
  repaint fully. The pause matters on Unix, where two quick SIGWINCH signals
  merge into one that reports the unchanged size. A real resize cancels the
  pending step; closing the tab sends the real size at once. Codex runs inline
  and is not affected.

Test: the last test in `terminal-snapshot.test.mjs` fails without the
`sessions.mjs` part. In the app, switch between Claude tabs a few times, also
while Claude writes; text must not double.

## 23. New chat no longer changes the bypass default

The New chat dialog used to send its bypass box to `/settings` as
`defaultBypass`. One chat opened with bypass turned bypass on for every later
chat, for chats a paired phone opens (`mobile.mjs` uses the default) and
disabled Mr. Свин's own refusal to drive bypass chats (`server.mjs`,
`execute`). The box now applies to that chat only; the default changes only in
Settings → Bypass CLI permissions. Agent, effort and model are still
remembered.

- `src/desktop/Chats.tsx`: `launch()` no longer sends `defaultBypass`.

Test: `new-chat-ui.mjs` (after `npm run build`) opens a chat with the box
ticked; the launch has bypass, the saved default stays false.

## 24. Deleting a CLI copy keeps other chats' history

`dropHistory` in `desktop/service/native-delete.mjs` rewrote the shared
`history.jsonl` of Claude Code or Codex in place. A prompt another open chat
appended meanwhile was lost, and an interrupted write truncated the file. It
now writes the filtered copy to a temporary file, re-reads the original just
before replacing it, filters again if it changed (up to 8 rounds) and replaces
it in one rename, retrying Windows sharing errors.

Test: "a prompt another chat appends while the history is filtered is kept" in
`history-delete.test.mjs`.

## 25. A preview outside the repository opens only that file

`Files.url()` in `desktop/service/files.mjs` gave a file outside the repository
(or under a hidden folder such as `.claude`) an unauthenticated content grant
for its whole parent folder until the app quit. Previewing a picture in
`~/.ssh` exposed `id_rsa` to anyone holding that URL. Grants are now
`{ root, only }`: pictures, video, audio, PDF and SVG get a single-file grant,
and `content()` refuses any other path with it; the SVG redirect keeps the
single file (`scopedGrant(..., exact)`). HTML and Markdown keep their folder for
relative pictures and pages. `secretPart` also hides `id_rsa`/`id_ed25519`
style keys, `credentials(.json)` and `*.pem`, `*.key`, `*.pfx`, `*.p12`,
`*.ppk`, `*.kdbx` everywhere.

Test: "a picture previewed outside the repository opens alone, never its
folder" in `report-isolation.test.mjs`; `files-ui.mjs`.

## 26. Wrong codes cannot cancel a phone pairing

`MobileGateway.claim()` in `desktop/service/mobile.mjs` dropped the pairing
after 10 wrong attempts from any source, so another device on the tailnet could
keep the owner from pairing. Now only the typed 8-digit code locks after 10
misses; the QR link's 32-byte token, which cannot be guessed, still connects
until the pairing expires. The per-source rate limit is unchanged.

Test: "pairing throttles each source independently and locks the code, not the
QR link, after repeated guesses" in `mobile.test.mjs`; `mobile-ui.mjs`.

## 27. Dependency security updates in the service

`npm update ws cross-spawn` in `desktop/service`, lockfile only: `ws` 8.21.3 →
8.23.4 (GHSA-37g9-w4hg-h9qr, memory exhaustion through pongs) and
`cross-spawn` 7.0.6 → 7.1.2 under `@modelcontextprotocol/sdk`
(GHSA-ghv9-86vm-4v8m and related Windows command-injection advisories).
`npm audit --omit=dev` in `desktop/service` reports 0 vulnerabilities. After
an upstream update, check it again and repeat the update if upstream still pins
older versions.

## 28. Usage rings in the tray, version in the titles (0.6.6.1)

With usage in the Windows tray, each agent selected in **Usage → Show
providers** has its own icon: its mark inside a ring that shows what is left.

- The ring and its tooltip show the 5-hour limit only. The weekly limit was
  removed from the tray at the owner's request (2026-12-22); it stays in the
  Usage panel and the Chats header. A plan without a 5-hour limit has no icon.
- Green from 50% left, yellow from 20%, red below.
- The tooltip includes the reset time. A left click opens Chats, a right click
  opens the usual menu.
- An agent with more than 90% left has no icon. The nose returns when no agent
  has one, also without usage data, so the app never disappears from the tray.

`desktop/service/tray-usage.mjs` decides what to show and sends `tray-usage`
every 30 seconds and after a change in Show providers. While Antigravity is
selected, this runs `agy -p /usage` every five minutes, also with the windows
hidden. `src-tauri/src/tray_usage.rs` draws the icons at the tray's own size,
for a dark or light taskbar, from the `src-tauri/icons/tray-*.png` masks.

Windows remembers "always show this icon" by the order in which an app creates
its icons. All four are therefore created on every start and only hidden; keep
the order of `AGENTS` in `tray_usage.rs` and add new agents at the end.
macOS and Linux keep the nose.

**Version.** Window titles end with `displayVersion` from `package.json`
(0.6.6.1). Raise it with each local release. `version` stays 0.6.6, because npm,
Cargo and Tauri accept three numbers only, so the exe's file properties and
Windows' installed-apps list also say 0.6.6.

## 29. Codex 0.177 and later

Taken from upstream pull request
[#107](https://github.com/witnesstodark/mr-mak-workspace/pull/107), which is
not in an upstream release yet.

- **Restart after an update.** Codex exits after updating itself with "Update
  ran successfully! Please restart Codex." The tab starts it again and keeps
  its conversation, at most once in two minutes and never in a closed tab.
  Here only the end of the screen counts; upstream searches its last 70 lines,
  so a chat quoting the sentence would start again after quitting.
- **First Enter.** It can be login, trust or the update, so a Codex chat counts
  as having a conversation only once Codex has recorded one.
- **Conversation view.** The shorter `# AGENTS.md instructions` heading of
  Codex 0.177 is hidden like the older one.
- **Terminal replies.** Mode reports such as `[?2004;1$y` no longer land in
  Codex's message box (`src/desktop/TerminalPane.tsx`).
- **Not taken:** "Start over" and `lostConversation`. New conversation already
  does this and keeps the old chat in History; the error names it.
- Two test fixes: the uncertain-delivery test no longer depends on a timer, and
  the 3D viewer check waits up to 60 seconds on a slow CI runner.

Tests: `codex-update-relaunch.test.mjs`, `system-events.test.mjs`,
`mobile.test.mjs`. If upstream merges #107, drop this patch but keep the
end-of-screen check and New conversation.

## Checks and source-only build limits

Run the checks listed in the README. `desktop:test:patches:ui` includes the
local UI suites that the upstream aggregate script does not cover. UI checks
use isolated state, fake agents and temporary browser profiles. The theme UI
suite can time out at the system-theme emulation step; rerun that suite and run
the later voice/mobile/Workspace suites independently if the aggregate stops.

The fork retains only the four public upstream cards and the original twenty
shared skills. `test:template` checks media closure and skill parity;
`test:public` checks source-distribution invariants and empty connection/key
examples. Review staged files before any public commit or release.

The Windows x64 release executable for patch 19 was built from the public
source with `npm run desktop:build -- --no-bundle`. The desktop service suite,
the unread-chat UI test and the public-source check passed.
