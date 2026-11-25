# Install and run the executor

The executor connects a computer you control to Nessie. Install it under the OS
account whose files and programs it should use. You do not need Node.js or a
source checkout.

## macOS

For the released CLI on Apple silicon, use macOS 15 or later:

```sh
brew install unlikeotherai/tap/nessie-executor
```

For the full Nessie desktop app, or the standalone executor with its local
permissions window:

```sh
brew install --cask unlikeotherai/tap/nessie
brew install --cask unlikeotherai/tap/nessie-executor-app
```

Choose the interface you want to use. Run one supervisor for each pairing.
In the executor app, **Settings → Open Nessie Computer when I log in**
controls automatic startup.

Intel Macs running macOS Monterey 12 or later can run the command line from
the [public source checkout](../../executor/CONTRIBUTING.md#intel-mac-command-line).
Use `pnpm start add` to request a pairing code and `pnpm start status` to
check it. Shared workspace files and configured MCP servers work without a
guest VM. Automatic startup at login requires the signed Intel CLI package.

## Debian and Ubuntu

Use the signed APT repository on x86_64 Debian 12+ or Ubuntu 22.04+:

```sh
sudo apt-get update
sudo apt-get install -y curl ca-certificates
sudo install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://packages.nessie.works/nessie-executor.asc | sudo tee /etc/apt/keyrings/nessie-executor.asc >/dev/null
echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/nessie-executor.asc] https://packages.nessie.works/apt stable main" | sudo tee /etc/apt/sources.list.d/nessie-executor.list >/dev/null
sudo apt-get update
sudo apt-get install nessie-executor
```

## Fedora, Rocky Linux and AlmaLinux

Use the signed RPM repository on x86_64 Fedora or Rocky Linux / AlmaLinux 9+:

```sh
sudo curl -fsSL https://packages.nessie.works/nessie-executor.repo -o /etc/yum.repos.d/nessie-executor.repo
sudo dnf install nessie-executor
```

Linux background services require systemd. The packages include the runtime;
APT or DNF installs Git and tmux as dependencies.

## Windows executor

Install the signed standalone executor using WinGet:

```powershell
winget install --exact --id UnlikeOtherAI.NessieExecutor
```

Open **Nessie Computer** from Start or the tray. New team connections run as
your signed-in Windows account. The installer also provides the independent
service-account supervisor. Interactive terminal programs run only in a
user-session connection, where their login credentials are available.

## Pair a team

Run the CLI as your ordinary account, without sudo:

```sh
nessie-executor login --api nessie
```

For your own Nessie server, replace `nessie` with its HTTPS API URL.
The desktop executor's **Add team** starts the same flow.

A new team may reach two folders unless you name one with `--workspace`:
`nessie`, a `Nessie` folder in your home folder (created if missing), and
`shared`, the computer's shared folder — `/Users/Shared` on macOS, `%PUBLIC%`
on Windows, the XDG public-share folder (usually `~/Public`) on Linux. A Linux
account without that folder gets the Nessie folder alone. Change the folders
at any time, as below.

1. Copy the eight-digit code shown on the computer.
2. In Nessie, open **Admin › Computers › Add a computer**. Paste the code,
   select the organisation, team and access scope, and review the fingerprint.
3. Confirm the claimed organisation and team on the computer.
4. Check that the executor is online, review its capabilities in Nessie and
   grant the intended agents access.

Codes expire after ten minutes and work once. Repeat `login` or **Add team**
to pair another team. Each connection has its own machine key, folders,
command rules and startup service.

```sh
nessie-executor teams
nessie-executor permissions --executor <executor-id>
nessie-executor permissions --executor <executor-id> --allow-all --deny "git push *"
nessie-executor permissions --executor <executor-id> --allow "git *,pnpm *"
```

All commands are allowed by default for every team, subject to structural
safety checks — including a team paired before local rules existed, unless it
still names programs from that older allowlist;
the local denylist wins over the allowlist. Folder and command permissions are
stored only on this computer and cannot be changed through Nessie. Nessie
controls which people and agents may use the connection within its team.
Stop the local daemon before changing permissions, then start it again.

Agents can also start Codex, Gemini, Claude, a shell or any other installed
program in an interactive terminal on this computer, as far as these command
rules allow; nothing else is configured. Such programs must already be
installed and signed in under the same account, and macOS and Linux need tmux.
A terminal program has the OS account's access, and its folder is not a
sandbox. Sandboxed `command.run` separately requires the
[guest runtime](../executor-protocol/sandbox-forced-egress-and-credentials.md).

## Startup, status and updates

Interactive `login` enables automatic startup after you confirm pairing. On macOS, a
launchd agent starts that team when you log in. On Linux, a systemd user
service and lingering keep it connected across logout and reboot.

```sh
nessie-executor status
nessie-executor enable <executor-id>
nessie-executor disable <executor-id>
nessie-executor autorestart <executor-id> [on|off]
```

`disable` stops the service without deleting its pairing or permissions.
A service starts its daemon again if it stops without being asked to.
`autorestart <executor-id> off` turns that off for one team, `on` turns it back
on, and without a value it says which; `status` shows it too. On macOS the change
re-registers an enabled agent, which restarts its daemon once. On Windows the
Nessie Computer app runs CLI teams: use its **Restart a connection if it stops**
setting.
For a foreground session, disable its service first, then use
`nessie-executor daemon --executor <executor-id>`.
Pairings created with an explicit `--state-dir` use foreground supervision.

Mac CLI logs are in `~/Library/Logs/NessieExecutor/<executor-id>.log`.
Linux logs are available with
`journalctl --user -u nessie-executor@<executor-id>`.

Upgrade with your package manager:

```sh
brew upgrade nessie-executor
sudo apt-get update && sudo apt-get install --only-upgrade nessie-executor
sudo dnf upgrade nessie-executor
```

On Windows, use `winget upgrade --exact --id UnlikeOtherAI.NessieExecutor`.
Restart each CLI service with `disable` followed by `enable` after upgrading.
CLI pairing keys and local permissions live at
`~/.local/state/nessie-executor/`. Desktop apps keep their state in the account's
application data directory. Both are outside the installed package, so upgrades
preserve them.

## Folder sync

Folder sync keeps a copy of one team's documents in a folder on a computer
that is yours alone, and sends changes both ways. Turning it on here asks
Nessie; the computer's owner then allows it on the computer's Sync tab in
Nessie, and nothing is copied until then. The daemon does the syncing, so the
team's connection must be running. The rules are in
[the folder sync standard](../standards/folder-sync.md).

```sh
nessie-executor sync --executor <executor-id> on                  # default folder ~/Documents/Nessie
nessie-executor sync --executor <executor-id> --root <folder> on
nessie-executor sync --executor <executor-id> status [--json]
nessie-executor sync --executor <executor-id> pause|resume|off
nessie-executor sync --executor <executor-id> verify --json
nessie-executor sync --executor <executor-id> trash [--json]
nessie-executor sync --executor <executor-id> resolve --conflict <id> --resolution keep_mine|keep_nessie|dismiss
nessie-executor sync --executor <executor-id> confirm-held|restore-held [--batch <id>]
nessie-executor sync --state-dir <dir> --input-stdin
```

- `--executor <id>` finds the CLI pairing's state directory;
  `--state-dir <dir>` addresses an app-owned connection directly. One of them
  is required. Without a verb, `sync` prints `status`.
- `on` takes `--root <absolute folder>`, or reuses the folder already chosen,
  or the default `~/Documents/Nessie`, which is created on first use. Any other
  folder must exist, be writable, not be a link, and not overlap a workspace
  folder, the agents' `~/Nessie` or the executor's state. A folder that
  already holds files asks first; run again with `--accept-existing-files` to
  add them to Nessie.
- `on` writes a marker file, `.nessie-sync-<executor-id>`, into the folder.
  It identifies the folder: deleting the folder or its marker stops sync with
  `root_missing` and deletes nothing in Nessie, and choosing a moved folder
  with its marker resumes.
- `pause` and `resume` stop and restart sync on this computer; `off` turns the
  switch off and leaves the files in place.
- `verify --json` compares the server snapshot, read as the owner, with every
  file under the team folder: `{ expected, present, missing, mismatched,
  extra, skipped }`. It passes when `missing` and `mismatched` are empty;
  `skipped` names each deliberate exclusion. See
  [the verification runbook](../testing/folder-sync-verification.md).
- `trash` lists **Deleted files**: what sync moved out of the folder in the
  last 30 days, with entry ids. Restore one through `--input-stdin` with
  `{"command":"restore_trash","entryId":"<id>"}`; it comes back beside
  anything now at its path, and the next pass sends it to Nessie.
- `resolve`, `confirm-held` and `restore-held` queue a choice for the daemon's
  next pass. `confirm-held` and `restore-held` act on the held batch the
  status shows unless `--batch` names it, and are refused when the batch
  changed.
- `--input-stdin` reads one JSON command (`FolderSyncConsoleCommand`, at most
  64 KiB) — the consoles use it so no path or choice is on the command line —
  and prints the JSON answer: `applied` with the new state,
  `confirm_existing_files` with a count, or `refused` with a reason.

Exit codes: `0` done (always `0` for `--input-stdin`, whose answer says what
happened); `1` an error, with the reason on the last stderr line; `2` a verb
was refused (the reason is printed); `3` `verify` found missing or mismatched
files.

Sync keeps its own state in `<state dir>/folder-sync/`, never in the folder,
and its switch is not part of the executor's permissions: turning it on or off
never needs a restart or a policy review.

## Remove a team

```sh
nessie-executor unpair --executor <executor-id>
```

`unpair` turns the team's startup service off, then signs off with Nessie using
the connection's own key, so Nessie shows the computer as **Disconnected** for
that team straight away. It then deletes the connection's key, local
permissions and any file drafts not yet applied; your folders are untouched.
If Nessie cannot be reached, the local removal still happens and `unpair` says
so: Nessie then shows the computer as Offline until someone disconnects or
deletes it there. The desktop apps' **Remove** on the Teams tab does the same.

To remove the software, remove each team (or disable every CLI service, or turn
off the app's login setting and quit it), then uninstall through the same
package manager. Uninstalling alone preserves pairing state and does not
revoke the server record.

For local configuration details, see [local controls](../executor-local-controls.md).
For release operators, see [package distribution](../releasing-executor-packages.md).
