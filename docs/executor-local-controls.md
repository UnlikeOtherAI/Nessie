# Local executor controls

Nessie decides **who may use a paired executor**: people, agents, projects and
team access. The executor decides **what this computer makes available**.
Folder access and command rules are configured on the computer, separately for
each paired team. Nessie's hosted UI and API
cannot edit them. Remote desktop access to the computer is still local control.

## One console on macOS and Windows

Each Teams row opens the shared ChatGPT dialog. It owns local sign-in,
cancellation, disconnect and source-bound background permission, with explicit
host restriction acknowledgement before sign-in. The dialog follows all seven
Nessie locales. Background work remains off until enabled here and authorized
for each private automation on its existing Schedule detail in Nessie.

`executor_personal_chatgpt` carries only the selected executor ID and a strict
public operation. Native hosts resolve their known connection directory; the
CLI resolves its local pairing scope and verifies fresh owner authority before
activation. Neither WebView can supply a path, server URL, owner/team claim or
OAuth material. `executor_chatgpt_usage` opens only the fixed ChatGPT usage URL.
The foreground controller's actual child is retained through its exit after
the first public status frame; closing the dialog or an ACK timeout proves no
credential clearance. Windows service-owned connections refuse until their
separate authenticated custody adapter is available. Native controls alone do
not activate Windows or macOS without managed launch inventory and barriers.

Removing a team refuses while its ChatGPT sign-in or protected cleanup remains
active. Disconnect it through that same team's ChatGPT dialog first. The CLI
holds the shared personal-start fence through pairing sign-off and deletion and
rechecks pairing after a waiting sign-in acquires the fence, so removal cannot
strand a credential actor by deleting its machine authority mid-cleanup.

Both standalone apps package `executor/packages/executor-console`. Windows hosts it in
the tray's local Tauri webview; macOS hosts the identical document in WKWebView.
Only the bundled local page gets the native configuration bridge. The Mac
bridge checks its main-frame file URL, and the Windows capability has no
remote origins. Nessie Desktop's hosted-page bridge exposes no configure or
change-workspace commands.

The header holds **All team connections**, one switch for every team
connection on the computer, and — once a team is paired — **Folders and
commands for**, the team picker, above a compact tab bar (real ARIA tabs with
arrow-key movement). Folders and Commands show only after the picked team's
settings have loaded, so a field never shows one team's values while the
picker names another. **Teams** is an overview: each paired team with its
connection state, its server (and, on macOS, why it last failed) and
**Remove**. The switch starts or stops every connection this app controls at
once, without per-team dialogs; it is not stored, so paired connections start
again when the app opens, and turning it off says so. A connection another app
or CLI runs is left alone and named.

**Add team** opens a dialog that asks only for the Nessie server address and
requests an eight-digit code from the unauthenticated pairing start endpoint.

On Windows the same dialog also offers **Use my personal ChatGPT plan**, off by
default, in all seven locales. The ordinary connection keeps running under the
interactive owner and can use coding tools installed under that account. The
optional plan connection uses the standalone service's machine authority and
the actual owner's `Nessie` folder; Windows asks for access approval. Keep a
separate standard connection when those installed coding tools are needed.
Both connections remain independent; no machine key is borrowed or migrated.
The selected backend is retained only for a pending code and is used consistently
for renewal, status, restoration and cancellation. A service refusal never
creates an interactive pairing. Completion/cancellation restores the ordinary
default for the next Add team operation.

The reachable Windows path is tray **Add team**, select **Use my personal
ChatGPT plan**, claim its code in Nessie, then **Teams → ChatGPT → Sign in with
ChatGPT** for that new connection. The native controller opens with
`--service-executor <public UUID>`; it does not read a user machine-key store.
Enrollment verifies the signed elevated tray's active login session owner
independently, even when a different administrator approves UAC. The later
unelevated pairing request records its actual pipe SID as `paired-by-sid`.
Compatible signed installed custody remains a separate eligibility requirement;
this doorway neither restarts the installed service nor claims an older release
can protect personal credentials.

The local headless `pnpm --filter @nessie/executor-tray test:personal-pairing`
journey serves this worktree's actual console on `127.0.0.1:5877`, checks `/health`
and its document, then verifies all seven locales at 390 and 1280 px with keyboard
selection, service refusal without fallback, restoration/cancellation and the
ordinary unchecked connection. Set `NESSIE_EXECUTOR_CONSOLE_TEST_PORT` for an
isolated free port; never take another worktree's port. Native IPC alone is the
fixture; rendered assets are the actual shared console. The journey saves its
screenshots under `.artifacts/executor-personal-pairing` and stays out of CI.

The code then appears in large black text with **Copy** and **Open Nessie**.
Select
the team in Nessie, paste the code into **Admin › Computers › Pair a
computer**, compare the computer fingerprint, then confirm the claimed
organisation, team and server with **Connect**. Expiry, single use and
confirmation bound to the displayed claim remain enforced by the runtime. An
expired code offers **Get new code** in place; Escape cancels the attempt; an
attempt left open when the app closed reopens its dialog. Each button says
what it is doing while its request runs, and the countdown is not announced.
Every dialog shows its own errors above its buttons.

**Remove** asks in a dialog that focuses **Cancel** first, then stops that
team's connection and runs `unpair`: the computer signs off with its key, so
Nessie shows it as Disconnected, and its local key, permissions and unapplied
drafts are deleted (see [pairing](executor-pairing.md#platform-operation)).
While it runs the dialog cannot be dismissed. If Nessie cannot be reached the
removal still completes and the window says Nessie will show the computer as
Offline instead.

**There is no Save button.** Every change saves as soon as it is made — typing
saves when it pauses or the field loses focus — one save at a time and without
locking the window. Applying a change reconnects that team, which ends any
sandboxed work it is running; the footer says "Saving and reconnecting …"
meanwhile and "Settings saved" after. Each save, or burst of saves, also ends
with a system notification (macOS Notification Center, a Windows toast); if
notifications are off, the footer says it instead. Each team has one
**draft**: the whole configuration the person has asked for, which every edit
changes (`team-drafts.js`). A save sends the draft as it then stands and
**Try again** sends it again, so no save or retry can carry stale values, lose
an earlier edit or undo a newer one; a late outcome for an older version is
ignored, and a removed team's draft and problems go with it. Fields show the
draft until it is saved. The footer lists every open problem, each with its
own **Try again**, so none hides another. After a failure the team's settings
and connection are always read again — even if the person has edited since —
so the footer says whether the draft was not saved (the previous settings
still apply), could not be confirmed (including a folder the runtime stored
under its resolved path), or was saved while a team that had been connected is
not now (Try again then starts only that team, and the note stays until an
answer requested after it shows the team connected, or the person turns
connections off). Only an edit that changes something counts as newer. A command list left empty in **Only
listed commands** puts the draft back to the rules in force, so a half-typed
list is never sent. The on/off switch waits
behind saves in progress; on macOS the latest on/off request wins over a
start still under way. Windows shows the
runtime's own refusal for connections the app runs; the Windows service keeps
its rule of never relaying a child's output. **Only listed
commands** waits, with a note, until the list has its first command, since an
empty list would refuse everything. The last folder cannot be removed; the
page says to remove the team instead. Closing the window hides it on both
platforms, so a save in progress finishes.

**Open Nessie** opens the Nessie desktop app when it is installed and the team
uses the hosted Nessie (the app only shows that service); otherwise it opens
the computers page in the browser. macOS finds the app by bundle identifier;
Windows by the `nessie://` handler the app registers.

**Settings → Open Nessie Computer when I log in** controls macOS's login item
or Windows's per-user Run registration.
It starts the app and its paired connections; quitting stops app-owned daemons.

**Settings → Restart a connection if it stops**, below it, is on unless turned
off. When a daemon the app started exits without the person stopping it —
killed, crashed, or stopped by something else — the app starts it again after
5 seconds, doubling to 5 minutes between attempts and starting over at 5
seconds once a connection has stayed up that long (`RestartBackoff` on macOS,
`restart_waits` in the Windows tray; the Windows service uses the same waits).
A connection the person stopped, or turned off with **All team connections**,
stays stopped. A failed automatic start is retried the same way. The setting is
per person and app-wide: `UserDefaults` on macOS, `HKCU\Software\UnlikeOtherAI\Nessie Executor\RestartStoppedConnections`
on Windows. Connections the Windows service runs are always restarted by the
service. The CLI's per-team switch is `nessie-executor autorestart` (below).

New Windows tray pairings run as the signed-in person and share the CLI's
`~/.local/state/nessie-executor/<executor-id>` directories. This lets installed
coding tools use that person's login. The tray still controls existing
service-account connections over the authenticated pipe; it never copies their
keys or changes their owner. Service connections remain independent of login.
A connection running in another CLI/app must be stopped there before this app
can reconfigure it.

On Windows the on/off switch also starts and stops the service's connections,
over the pipe, and leaves one running in another app or CLI alone. **Remove**
of a service connection is done by the service, which runs `unpair` as its own
account and records the requesting Windows account in `service.log`; a removal
that fails leaves the connection stopped. Toasts appear under "Nessie
Executor": the tray registers that name for the person's account
(`HKCU\Software\Classes\AppUserModelId\com.unlikeotherai.nessie.executor.tray`)
because the MSI adds no Start-menu shortcut. Nessie Desktop is found through
its `nessie://` handler, per-user first and then machine-wide, and only a
quoted, absolute `nessie-desktop.exe` counts; if it is found but cannot start,
the browser opens instead and the tray logs why. Both Windows supervisors share runtime-integrity and daemon
lease verification in `executor/windows-common`.

## Sync entry point

The Windows tray menu and the macOS status menu carry a Sync line under
**Tools it can run…**. It shows the live status of the team that most needs
the person — "Sync: 3 conflicts", "Sync: allow it in Nessie", "Sync: up to
date", "Sync: off" — and opens the console on that team's **Sync** tab. With
no status read yet it reads **Sync…** and still opens the tab. Both apps
derive the line from the same fields with the same rule as the tab's status
line: never "up to date" while anything is pending, waiting or in conflict,
and open conflicts named by count. Windows reads them from each owned team's
`sync status --json` every 30 seconds and when the pointer reaches the icon
(`sync_status.rs`); macOS reads `describe --json`'s `folderSync`, which it
already runs every 5 seconds (`FolderSyncLine.swift`). Sync that needs the
person — a conflict, held deletions, a missing folder or full disk, an Allow
in Nessie — also turns the icon amber and adds the line to its tooltip.

Every menu line opens the console with the existing `tray://section/<name>`
event. Its payload may name a team, `{ "executorId": "…" }` (a Tauri event
payload on Windows, a `CustomEvent` detail on macOS, normalised by
`native.js`); the console selects that team before showing the tab and
ignores a team it does not list. The tray's `ConsoleSection`/`ConsoleTarget`
(`menu.rs`) and the menu bar's `ConsoleTarget` (`ConsoleSection.swift`)
are the only senders.

## Folder and command rules

Folders grant the executor's file tools named roots. Draft-file and guest
workspace checks continue to enforce those roots. The last file-tool folder
cannot be removed; turn the connection off or remove the team to stop all its
work.

A pairing that names no folder — every app pairing, and `login` without
`--workspace` — gets two: `nessie`, a `Nessie` folder in the home directory
(created if missing), and `shared`, the platform's shared folder
(`/Users/Shared`, `%PUBLIC%`, or the XDG public-share folder on Linux, skipped
when that account has none). `executor/src/default-workspace-folders.ts` owns
the choice. A guest VM session mounts one folder, so sandboxed `command.run`
and `coding.launch` need the list narrowed to one.

New pairings store `commandPolicy: { mode: "all", allowlist: [], denylist: [] }`
in their owner-only local state. A pairing from before local rules resolves to
the same allow-all default unless its old descriptor allowlist names programs,
which it keeps until changed locally: an empty list was never a restriction
anyone chose. **Only allowlisted commands** restricts launch requests;
denials win in either mode. Each rule is a bare executable with optional
argument prefixes and an optional trailing `*`, for example `git *` and
`git push *`. Existing structural restrictions on shell launchers and program
paths remain. These are launch rules, not a restriction on subprocesses a
permitted program may spawn.

The daemon checks the local rules before accepting `command.run`, and the
command-session manager checks them before creating a guest. The same rules
decide which programs an interactive terminal may start (below). The new rules
are never included in the signed server descriptor. The descriptor still
reports available operations and named roots. Untouched old descriptors may
retain their legacy allowlist field; the next local edit moves those rules to
local state without widening them. Each save restarts an app-owned connection to
apply the rules. A CLI operator restarts the daemon after changing them.
Allow-all is the default command policy; availability of sandboxed
`command.run` still requires a configured guest runtime.

## Interactive terminals

Nothing is configured for them. An agent the team has given local-apps access
can start any program the team's command rules permit in an interactive
terminal on this computer — a shell, Codex, Gemini, Claude or any other
installed CLI — in any folder, the home folder by default, then read its screen
and status and type into it. The same **Commands** rules decide what may start:
allow-all starts any program, an allowlist starts only the programs it names,
by bare name found on PATH, and the denylist always wins. Windows uses ConPTY;
macOS and Linux need tmux on PATH. The console states the distinction below:
a terminal program runs with the OS account's access, its folder is not a
sandbox, and the rules do not police what that program runs from there.
Nessie's Sessions surface exposes live terminal views under its existing
access checks. The full contract is
[terminal sessions](executor-protocol/terminal-sessions.md#what-a-terminal-may-start).

## Document folder sync on this computer

The console's **Sync** tab, for the team picked in the header, keeps a copy of
that team's documents in a folder on this computer: **Sync documents**, the
folder with **Choose folder…** (suggested `~/Documents/Nessie`), **Pause**,
**Open folder**, **Deleted files…** (30 days, each with **Restore**), the
honest status line, **Files to check** (Use my version, Use Nessie's version,
Keep both, Show in folder) and held deletions. It is offered only on a
computer that is the owner's alone; the owner then allows it on the
computer's Sync tab in Nessie, which **Open Nessie** opens (the request also
shows on the computer's Overview and under Documents), and nothing is copied
before that. Conflicts and held deletions can be decided here or in Nessie;
either way the daemon carries the choice out. Every change autosaves
through `sync --input-stdin`, so no path travels on a command line, and the
switch is not a permission: it never restarts the connection or changes the
signed descriptor. The sync folder is never a file-tool folder, and it may not
overlap one. Windows uses `executor_sync_*` Tauri commands and macOS the same
names in `ExecutorConsoleBridge.swift`; both run the CLI's `sync` command.
`executor/tray-windows/test/renderer-harness.mjs --sync-only` checks the tab.
The CLI is in [executor packages](running-the-apps/executor-cli.md#folder-sync)
and the rules in [the folder sync standard](standards/folder-sync.md).

## CLI

```sh
nessie-executor login --api nessie [--workspace /path/to/work]
nessie-executor teams
nessie-executor unpair --executor <executor-id>
nessie-executor daemon --executor <executor-id>
nessie-executor permissions --executor <executor-id>
nessie-executor permissions --executor <executor-id> --allow-all --deny "git push *"
nessie-executor permissions --executor <executor-id> --allow "git *,pnpm *"
nessie-executor autorestart <executor-id> off
```

`login` uses the interactive code flow on every platform. After confirmation,
interactive CLI login enables a per-team launchd agent on macOS or a systemd
user service on Linux. `enable`, `disable` and `status` manage those services.
`autorestart <executor-id> [on|off]` says or changes whether that team's
service starts its daemon again after it stops unasked; it is on by default,
kept in the pairing's `service-restart.json`, and applied at once — launchd's
`KeepAlive` (re-registering an enabled agent, which restarts its daemon once)
or a systemd drop-in with `Restart=no`. `status` shows it. On Windows the app
runs CLI teams, so the CLI refuses and names the app's setting.
`unpair` turns the team's service off, signs off with Nessie and deletes the
connection's local state; the apps call `unpair --json --state-dir <dir>`,
which answers `{"status":"removed","signedOff":true|false}` and refuses while
that connection's daemon runs.
Installation and startup: [executor packages](running-the-apps/executor-cli.md). `teams --json` provides the
credential-free list of CLI pairings, with names read from the server and IDs
still available offline. `--state-root` selects an alternate CLI-format root;
`--state-dir` addresses a specific app-owned connection for local configuration.
The existing `configure --configuration-input-stdin` handles folders, operations,
command rules and coding-agent settings without placing their contents in argv.

## Verification

`executor/tray-windows/test/renderer-harness.mjs` loads the shared assets in
headless Playwright with each native transport stubbed. It checks the compact
tab bar, pairing in a dialog with no folder choice, leading-zero codes, Copy,
confirmation, Escape cancelling an attempt, errors inside dialogs, two teams,
that no Save button exists, autosave of commands, folders, existing sessions
and login settings with their notifications, a refused save putting its switch
back with Try again, Only listed commands waiting for its first command, the
last folder's disabled Remove,
independent permissions per team, the global switch and Remove, and captures
both platforms' screens. Its Sync suite also sends the Sync line's event on
both hosts — while the team list is still loading, with an unlisted team and
with none — and checks the named team's tab opens. The existing admin `test:e2e:executor-pairing`
checks the popup on desktop and mobile widths. Runtime tests cover local deny
precedence, the allow-all default for unset legacy policies, default folders
per platform, refusal before guest launch, and exclusion of new rules from
pairing network payloads; `executor-manage` covers the signed sign-off.

## Existing coding sessions

Personal ChatGPT control reuses the selected computer/team's public connect intent
and the `personal-chatgpt --operation-stdin --state-dir <paired state>` CLI on that
computer. Linux start is foreground; use a second terminal for status or disconnect.
The start operation requires explicit acknowledgement that terminal, coding and
custom stdio MCP tools will be blocked until all personal credentials and protected
outcomes are cleared. OAuth URLs and tokens remain inside the credential actor.
The protocol and supported-context limits are in
[personal inference authentication](executor-protocol/personal-inference-auth.md).

The default-on **Existing coding sessions** switch in the shared console's
Commands page applies to the selected local connection. The same setting is
available in every CLI with `permissions --executor <id> --existing-sessions
on|off`, and is included in `permissions` and `describe` output. Existing
executor authorization is enough; there are no extra grants. Disabling stops
new discovery and dispatch and keeps the original coding processes running.
Provider behavior and Claude's experimental channel startup requirement are
in [existing coding sessions](plans/2026-09-26-existing-coding-sessions/overview.md).

The same Commands page has **Connect a Claude channel**, with the installed
executor's exact MCP JSON and Claude startup command. `describe --json` emits
this as `existingClaudeChannelConfiguration`. This connects Claude's native
experimental channel; it adds no Nessie authentication or approval. Sessions
already running without that channel stay inspectable until Claude connects it.

Background discovery reuses a 60-second cache. The existing daemon heartbeat
reports whether the connection has private-owner session access; shared
connections do not collect existing conversation metadata. Explicit owner
queries refresh the provider inventory. A missing or expired heartbeat receipt
stops channel delivery. Disabling the local switch takes effect immediately.

### Owner confirmation

A paired computer holds its own UOA grant, issued from the owner's sign-in when
it was paired and renewed while the computer's own heartbeat is recent, so the
owner is never signed out of it by that sign-in's deadline. Any live sign-in of
the owner controls it. The Computers detail exposes Confirm owner when the
computer's owner proof is missing, expired or revoked, or when the admitted
viewer is the same subject, organisation and team with a newer token version
(after a sign-out everywhere, password reset or 2FA change). The owner confirms
from any live sign-in of their own; no new pairing is needed, even when the
original sign-in's proof has been erased. Only that explicit confirmation
captures a new proof; reading computer details never refreshes it. The tray's
team-name refusal points to this recovery and retries the authoritative name
lookup afterward. See
[UOA session assurance](standards/uoa-session-assurance.md#computers-hold-their-own-grant).

The shared console’s AI tab and multiple local ChatGPT/model-server connections
are described in `executor/docs/local-ai-connections.md`.
