# Live terminal sessions

The home is **Admin › Computers › Sessions**. It lists the latest 200 sessions the
person owns or has been explicitly invited to view, across their organisation.
A computer's **Sessions** tab reads that list, filtered to that machine, and
joins it to the machine's own report. **Watch** beside a session, and the
`viewPath` returned by an agent's session tools, open the same detail page, whose Back returns to wherever it was opened from (the sessions list for
a pasted link). Opening a page never
starts a process.

The viewer is read-only. It renders xterm at the session's fixed 120×36 size,
with up to 500 scrollback lines, and refreshes approximately once a second.
Different viewers never resize or type into the process. A structured
Claude/Codex session shows its projected activity; a `terminal` session shows
the interactive program's actual terminal screen, including input echo and
full-screen terminal interfaces. This is a current screen with bounded
scrollback, not a recording of every intermediate animation or keystroke.

## Machine-side sessions

The existing detached coding-session host owns one session ID, owner key,
reviewed configuration, inbox, quota and process tree. It outlives the MCP
bridge, executor reconnect and viewer. Its program exiting, closing the
session, losing authority or the existing prolonged-disconnection teardown
ends it. A terminal has no turns, so the coding agents' `maxTurnMinutes` and
idle limits never apply, and an interrupt only presses Ctrl-C: a shell that
handles it stays open. A killed terminal process is never silently restarted
or replayed; start a new session. A reboot does not preserve a live PTY.

An agent start opens a **native terminal window on the executor computer by
default**. Set `visible: false` to start hidden; `terminal_session_visibility`
shows or hides the same running session later. This is independent of the
read-only web viewer. The local window forwards keyboard input to the same
PTY; Ctrl+] detaches the window without ending the program. Closing or hiding
the window does not kill its session. Explicit session close ends the process.
Read `visible` and `windowError` after a visibility request: a headless desktop
or an unavailable terminal application does not masquerade as a visible window.
Windows uses a new user-session native console, macOS Terminal.app, and Linux
`x-terminal-emulator` with a graphical desktop. The signed descriptor's
`terminalControls: 1` advertises window controls and paged reads; workers do
not offer these arguments to older executors.

`terminal_session_read` accepts `scrollOffset`: zero reads the live screen,
36 reads the previous page, and `maxScrollOffset` identifies the oldest
retained page (at most 500 lines behind). Reading history never scrolls or
types into the application. Named PageUp/PageDown keys instead reach the CLI
and have whatever meaning that program assigns them. Arrow keys, Home, End,
Delete, ShiftTab, Escape, CtrlC and CtrlD are also available; arbitrary raw
control sequences can be sent through `data`.

## Stop callbacks

A successful generic terminal start registers an `ExecutorTerminalWatch`
in the same transaction as its executor command receipt. The machine's signed
session inventory triggers one `terminal.session_stopped` job when that exact
session and owner explicitly report closed, failed or interrupted. A fast
exit reported before the start receipt is also delivered. Missing reports,
network silence and a CLI waiting for input are not process exits.

The worker wakes the launching agent in its original conversation once,
or durably queues the callback behind that agent's active turn. The callback
contains session identity, status, categorical reason and exit code, never
CLI output or inferred meaning. The agent decides what the result means.
Replayed reports and worker retries cannot produce a second callback.
Current conversation membership and the executor's owner are rechecked.
A private-chat callback may rebind only its originating machine, with current
assignment and command fences checked again. It acts as the agent, not as a
new message from the person. Ticket-work sessions retain their existing
ticket-work wake mechanism.

On macOS and Linux each terminal host owns a separate foreground **tmux**
server, socket and session named `nessie`. It never changes the user's own
tmux configuration or server. The private
`coding-sessions/sessions/<id>/terminal-connection.json` holds its socket path.
The machine owner can attach locally with
`tmux -S <socketPath> attach -t nessie`; this local OS access is independent of
Nessie's view-only web sharing. tmux must be installed and on the reviewed
program environment's PATH.

On Windows the installed native helper's `terminal-run` command provides
**ConPTY**, inside the host's existing Windows Job containment. It ships in
the same signed helper and hash manifest; no extra native Node module is
loaded. A development checkout first builds `executor/native` with
`cargo build --release --manifest-path executor/native/Cargo.toml`.

## What a terminal may start

Terminal sessions are built into every paired executor. There is nothing to
configure: when its daemon starts, every pairing's reviewed descriptor offers
the `coding-sessions` bridge with a `terminal` agent, `permissionMode.terminal:
hostUser` and `terminalCommands: commandRules`
(`executor/src/local-session-bridge.ts`). A descriptor revision the executor
reports takes effect at once, like the existing-session upgrade beside it.
Nessie still decides who may use it: a private executor, its pairing owner, and
an agent given local-apps access.

The agent names the program and its arguments when it starts a session, and
this computer's command rules for the team decide whether it may start
(`localTerminalCommandRefusal` in `executor/src/command-policy.ts`, the rules
set under **Commands** in the executor console):

* **Allow all commands** (the default) starts any program: a shell, Claude,
  Codex, Gemini or any other installed CLI, by name or by absolute path.
* **Only allowlisted commands** starts a program an allowlist rule names, by
  bare name only. The session resolves it through the absolute entries of the
  person's PATH; an absolute path is refused, because a permitted tool could
  leave an executable of that name anywhere. Rules cannot name shells.
* A denylist rule always wins, matched on the program's name however it is
  spelled — `/usr/bin/git push` matches `git push *`, and on macOS and Windows
  so do `Git` and `git.exe`.

These are launch rules. A started program runs with the OS account's full
authority, and the rules do not reach what it runs from there, exactly as when
the person starts it in a terminal of their own. The rules never leave the
machine: the daemon hands them to the bridge in reserved `_meta`
(`nessie/command-rules`) that the model cannot write, and a start without them
is refused. Changing them restarts an app-owned connection; a CLI operator
restarts the daemon.

The session starts in the absolute folder the agent names, or the person's
home folder, as a new terminal window does. Neither is a sandbox, and no
reviewed root need contain it. Arguments are passed as argv, never
shell-joined: a pipe, a redirect or several commands need a shell started as
the program. tmux launches through `/usr/bin/env --`, so a lone executable,
including a path containing spaces, stays in direct-argv mode. On Windows name
an executable, not a `.cmd`, `.bat` or `.ps1` script, which the bridge refuses;
start its interpreter instead (`cmd.exe /c`, `powershell -File`). A script
needs `cmd.exe` to run, and `cmd.exe` re-parses its arguments, so the refusal
stands in every mode. With only allowlisted commands, an npm-installed CLI
such as `codex.cmd` therefore starts only once the owner allows its real
program — `node *` with the CLI's script path, or the CLI's own `.exe` where
it ships one (Claude Code's native installer does).

A Windows **service** connection runs no terminal: its account is a service
account with no person's logins, and it may be a system account. The host
refuses the start with `unsupported_supervisor` before it resolves anything —
the same refusal Claude Code and Codex meet in their self-check — whether the
supervisor marker or the process token says so. Use a user-session connection.

A pairing made before terminal sessions took their command from the agent may
hold `codingSessions.agents.terminal` with one configured program. That file
keeps loading with its reviewed digest, the program is never run, and the
daemon removes the entry at its next start, keeping every other reviewed
setting. `configure` refuses a new `agents.terminal`. The worker offers the
terminal tools only to a descriptor stating `terminalCommands`, so an executor
not yet updated offers none until it is.

For the development LAN, SSH is available at `dictator@dictator.local`,
`ondre@Minis.local` and `umac@umac.local`. Use isolated worktrees and external
state directories as described in AGENTS.md. macOS noninteractive shells may
need `/Users/dictator/.homebrew/bin` and `/Users/dictator/.local/bin` on PATH.

* macOS: install tmux with `brew install tmux`.
* Linux: install tmux with `sudo apt-get install tmux`. A user-local tmux
  installation also works when its library path and PATH are present in the
  reviewed `agentEnv.set`. `kimix` (the Kimi K3 CLI wrapper) is at
  `/home/umac/.local/bin/kimix` on umac.
* Windows: ConPTY is supplied by Windows; tmux is not required. Claude's
  executable is, for example,
  `C:/Users/ondre/AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe`.

## Agent tools

`terminal_session_start({command, cwd?, title?, visible?})` starts `command` — the
program, then each argument — in `cwd`. The title defaults to the program's
name, never a path or an argument. `terminal_session_read({sessionId})` reads a
bounded plain-text screen and the status through the normal owner and
disclosure gates: `working` while the program runs, then `closed` (exit 0) or
`failed` with reason `terminal_process_ended` and its `exitCode` — 1 for a
program a signal ended, which has none. On macOS and Linux the session ends
only once tmux has reaped the program: tmux marks a pane dead the moment its
terminal closes, before it knows the exit status, and a loaded machine read
that moment as exit 0. tmux before 3.6 (Ubuntu 24.04 ships 3.4) can also lose
the program's SIGCHLD to libutempter, which resets it while its utmp helper
runs, and then never reaps it; the terminal helper sends its own tmux server
another SIGCHLD until it has, as tmux 3.6 does itself (`deadPaneExitCode` and
its loop in `executor/src/coding-session/terminal-process.ts`).
`terminal_session_write({sessionId, data})` sends exact text without adding a
newline; `{sessionId, key}` presses one named key. Supply exactly one of `data`
or `key`. Send text and the key in separate calls so interactive applications
do not treat the pair as paste. Use `Enter` for a shell and `Submit` for Claude
on Windows (CSI-u Enter). `CtrlC`, `Escape`, `Tab`, `Backspace`, `Up` and
`Down` are also supported. CtrlC follows the CLI's own semantics: Codex may
exit its terminal client, while a shell may interrupt a command and remain open.
The worker encodes keys into control bytes; it never
unescapes command text. `coding_session_list`, `coding_session_interrupt` and
`coding_session_close` also cover these sessions. Results include a viewer
link the agent can give the person on request. A link does not grant access.
Sessions report the root `terminal`, which names no reviewed folder.

The model reads the application screen to decide how to proceed. Nessie does
not classify prompts, infer completion or answer approvals with keyword rules.

## Sharing and relay boundary

The pairing owner with current access can add an active user in the same
organisation in **Share session**, or remove a viewer. The grant covers only
that session's screen and metadata, including available scrollback. It grants
no executor membership, input, close or reshare authority. Another machine
administrator receives no output access just by managing the machine.
Every list/read checks active membership and the explicit grant; revoked or
removed executors cannot be viewed. Poll failures hide the previous screen.

The daemon signs and epoch-fences outbound `/api/executor-daemon/session-views`
exchanges. Its private inventory populates `ExecutorHostSession` metadata;
the existing heartbeat still reports open sessions for teardown. Viewer demand
and encrypted snapshots live in Postgres so API instances need no shared
in-memory terminal connections. At most eight requested screens are returned
per exchange, prioritising recent viewer demand. Each snapshot is bounded to
256,000 characters. Content expires for readers after 30 seconds and is cleared
on a subsequent daemon exchange after demand expires. Session identity and
explicit grants persist. No organisation-wide event broadcasts carry bytes.
Sharing changes are audited without screen contents.
The sharing dialog displays the API's actionable error when a grant or removal
fails. Session lists and sharing grants use the executor facade's central cache
keys, so mutations invalidate the same identity that the viewer reads.

## Verification

`DATABASE_URL=... pnpm exec turbo run test:terminal --filter=@nessie/executor
--filter=@nessie/executor-manage --filter=@nessie/worker` covers real concurrent PTYs, bridge
reconnection, independent teardown, a program that fills a whole line (tmux
holds its cursor one past the last column, which the helper draws in the last
one), owner isolation, encrypted relay, epochs,
sharing and revocation. Set DATABASE_URL even on hosts selecting only the
executor tests. Windows requires the native helper build above.

The explicit operator-run `executor/scripts/terminal-host-smoke.ts` starts
two real CLIs through the executor's MCP transport, naming the command as an
agent does. Set `NESSIE_TERMINAL_SMOKE_COMMAND` to a JSON argv array and run it with
`node --import tsx executor/scripts/terminal-host-smoke.ts`. Its stdin accepts
JSON lines: `{"index":0,"data":"text"}`, `{"action":"reconnect"}`,
`{"index":0,"action":"visibility","visible":false}`,
`{"index":0,"action":"read","scrollOffset":36}`,
`{"index":0,"action":"close"}`, and `{"action":"finish"}`.
Set `NESSIE_TERMINAL_SMOKE_VISIBLE=0` to start its sessions hidden.
It uses temporary work/state and cleans up only its own processes.
It is intentionally excluded from automatic CI because it uses real logins.

Headless browser coverage lives in `admin/e2e/executor-coding-sessions`,
including live screen updates and share/revoke. Browser Suites must be
dispatched explicitly for this surface, as required by AGENTS.md.

The implementation was verified on 2026-09-24 with two interactive Claude sessions
on Windows and macOS and two `kimix` (Kimi K3) sessions on Linux. Each host passed
bridge reconnection, closing one session and continuing the other. These checks
ran development executor builds in isolated worktrees, with temporary state.

### Interactive control verification — 2026-10-09

Real Claude and Codex sessions on Windows and macOS accepted multiple inputs
through the executor MCP transport and retained independent context after a
bridge reconnect. macOS tmux attach/detach preserved the running session.
CtrlC and normal CLI exit were observed through terminal status; Codex exited
its client with code 0 on CtrlC. A Windows PowerShell session returned exit
code 7 while its sibling still answered commands. Reading 56 lines back
retrieved the beginning of a 90-line output without changing the live screen.

Native hide/show preserved the same process. Windows checks observed the
actual visible console handles, and a Rust integration test verifies that a
hidden launcher creates a visible 120-column console with unredirected input
and output. macOS checks verified that hiding and exit close only the launched
Terminal tab, identified by its TTY, while an unrelated tmux window remains.

The focused Windows suite passed 30 tests, with one POSIX-only skip. Database
checks cover fast exit before the start receipt, replay, owner isolation,
exactly-once delivery, queuing behind an active turn and withdrawn membership.
These are transport and database checks. The requested real-agent browser
acceptance is still pending a supported inference connection in the isolated
local instance; a harness pass does not substitute for that conversation.
