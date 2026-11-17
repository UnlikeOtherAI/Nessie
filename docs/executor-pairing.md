# Pair a machine with Nessie

Platform instructions: [macOS](running-the-apps/executor-menu-bar-macos.md#pairing-and-unpairing),
[Windows](running-the-apps/windows-desktop.md#pairing-and-unpairing), and
[Linux](running-the-apps/linux-desktop.md#pairing-and-unpairing).

## Before pairing

Install the executor on the computer that will run the work. For production,
choose **Nessie**, which connects to `https://api.nessie.works`, and sign in at
[Nessie](https://app.nessie.works). A development build can also offer a local
server: select production explicitly when that is the intended destination.
Keep executor state outside a repository or worktree; it contains the machine's
private key and must stay owned by the account that runs the executor.

Pair as the person whose OS account owns the programs. Pairing uses the current
team and starts with personal access; share it afterwards from Sharing.
API clients must use `/api/executor-pairing/options` for the selectable team
IDs; these are UOA team identifiers, not Nessie's internal team-row IDs.

## Find your machines

**Admin › Computers** (`/admin/computers`) and **Your settings › Your
computers** (`/settings/computers`, from the avatar menu's **Your settings**)
are one screen, the Computers home, with three tabs:

- **Step 1 · Install** — what a computer is for and the Nessie Computer
  downloads, drawn as the two desktops. A platform whose installer is not
  published yet says "coming soon" and downloads nothing; what is published is
  the one list in `admin/src/components/features/executors/home/computer-downloads.ts`.
  Inside Nessie Desktop on Windows or Linux it leads with **Connect this
  computer**.
- **Command line** — the Homebrew, APT and DNF installs, shown only once one of
  them is published.
- **Computers** — one table of every computer you may use: its platform,
  whether it is Online, Offline, Turned off, Disconnected or has a Problem (with
  when it was last seen), how you reach it (**Yours**, **Shared by** its owner,
  **Everyone in** the team, or **Project:** the project it is shared with — a
  project you cannot open is not named), and how many sessions you can open are
  running on it. A person who has set nothing up themselves lands on Install;
  machines others shared do not count.

The list reads `GET /api/executors?index=1`, whose rows carry `viewerAccess` —
how the reader reaches each computer, decided by the server beside its
visibility predicate. Folder edits waiting for your approval appear as one
notice above the table, with **Review edits**. **Sessions** in the header opens
the cross-computer sessions list. A help rail explains what agents can do, who
decides, how a computer connects and what the status words mean.
Each machine opens its own detail page, `/admin/computers/:executorId`, whose
Back returns to wherever it was opened from. A project's Settings › Computers
shows the same table, filtered to that project.

Presence arrives over the signed-in tab's shared WebSocket and updates the
lists and machine detail together. A missed heartbeat expires after
60 seconds; a background sweep announces the change within the next ten
seconds. Reconnecting the browser re-reads the current authorized inventory.
Online describes the machine connection, not permission for an agent to act.
A machine's state reads as a word — Online, Offline, Turned off (paused), Not
finished (pairing never completed), Finishing (draining), Disconnected or
Error — and its page's Overview says it as a sentence.

## Pair a computer

Adding a team that is already connected selects its existing connection, with
the same permissions. The browser follows that computer automatically instead
of asking for a new code. Other teams keep their own connections and access.
If you cancel while the server cannot be reached, you can close the dialog;
Nessie Computer finishes cancelling automatically when the connection returns.
Neither recovery asks you to sign in or confirm the connection again.

Admin › Computers shows the organisation-server sentence and copyable address
only for a custom server outside `nessie.works` and its subdomains. The setup
guide and Add a computer dialog share this rule. Custom addresses use a wide
field that wraps on narrow screens; copying preserves the complete address.

Open **Nessie Computer** on the machine and choose **Connect a team**. It asks
for a code from `https://api.nessie.works` straight away (**Use your
organisation's own Nessie server** asks another address), and shows eight
digits with a countdown, **Copy** and **Open Nessie to finish**; no
fingerprint. The team may reach the computer's default folders (a `Nessie`
folder in the home folder and the shared folder), which Access changes
afterwards.

**Open Nessie to finish** opens `/admin/computers?create=1&code=<code>` on the
paired server: a one-shot link the page strips at once, which opens **Add a
computer** on its code step with the code filled in and looked up. Otherwise
press **Add a computer** on Admin › Computers (or Your settings › Your
computers); the dialog asks whether Nessie Computer is installed, shows where
its code appears, and takes the eight digits. Either way Nessie looks the code
up and shows the computer's name and system with one question, **Connect**;
nothing is claimed before that press, and nobody compares a fingerprint. A
computer the person does not recognise is left alone with **Use another
code**. Connect claims it for the current team as their own computer, under
the name the machine gave itself. That is the whole pairing: there is no second
step on the machine. Nessie binds the machine's key at once, and the machine's
next status check (every three seconds) saves the connection and starts its
work. The dialog then tests the connection until the computer is heard from —
after about a minute it says what to check and offers to keep waiting or open
the computer — shows **Computer connected** with the folders and programs it
lets agents use, and offers to share it with the whole team or named people. Add agents on the
machine's page, where the dialog finishes.

The machine then says **Connected to** the organisation and team that took
it, and that team is selected in its Teams list. If it is not the team you
meant — or you never entered the code — choose **Remove** there: the computer
signs off and Nessie shows it as Disconnected (see below). Cancelling an open
attempt on the machine after its code was entered does the same.

The code lasts ten minutes and works once. Leading zeroes are part of the code.
If it expires, start again on the machine. Anyone who learns a live code can
attach the machine to their own team, so show it only to the person pairing;
[the protocol](executor-protocol/code-pairing.md) records
the trade-off and its limits.

Verify that the machine says **Paired**, names the intended organisation and
team, and appears **Online** in Nessie's Computers list. Online proves a daemon
connection; it does not assign an agent. Add agents in **Agents** and share the
machine with people, projects or the whole team in **Sharing**. Both changes
take effect directly. Install and sign in to Claude or kimix separately as the
same OS user.

For live output, open **Admin › Computers › Sessions**, or a computer's **Sessions**
tab. Agents return the same session link. **Share session** gives named users
in your organisation view-only access to that session, including scrollback;
the URL alone grants nothing. Remove a viewer in the same dialog to revoke it.

## Multiple accounts and servers

Each connection has its own machine key, server, workspace policy and agent
permissions. Adding another account preserves existing connections. Approving
one account never grants another account access.

- macOS: choose **Connect a team** in Nessie Computer. Settings,
  folders and tools apply to the selected connection. Quitting stops the app's
  managed daemons.
- Windows: choose **Connect a team** in Nessie Computer, select the server and workspace, and
  claim the code from the intended account. Start and Stop act on one row.
- Windows and Linux Desktop: **Computers → Add a computer → Connect this
  computer** opens the native folder picker and reuses the normal account/team
  review; the claim completes the connection and starts its executor with no
  further dialog. Mac Desktop opens the menu bar app, which owns its
  connections.
- CLI on macOS/Linux: run `nessie-executor pair` again to add a connection.
  On Windows, `pair --cli` explicitly chooses a user-session CLI connection;
  ordinary `pair` points to the tray. `status` lists independent bindings.
  Linux enables one user service per paired executor ID.

An unfinished CLI pairing resumes before another is created. Repeating login
starts a new code only after the server confirms the pending attempt
expired. Waiting attempts and claimed pairings retain their original key;
a failed status request leaves the attempt available for another retry.
The retry affects only its pending directory and preserves other paired teams.
After the server's code receipt retention ends, the original signed machine key
still recovers the exact paired connection, or confirms that the unclaimed
attempt expired. Recovery never creates a connection or changes its grants.
Explicit replacement requires `--replace --executor <id>` (or `--state-dir`), so it
cannot silently select another account. Independent pairings do not copy keys
between OS accounts or between the Windows user and service supervisors.

Folder and command rules are changed only on the computer. Both standalone
apps share one console, and `nessie-executor login` / `teams` provide the CLI
flow. See [local executor controls](executor-local-controls.md) for per-team
rules, the interactive terminals they govern, and launch-at-login.

## Replacing a connection

The CLI can replace an explicitly selected connection with
`pair --replace --executor <id>`. Replacement revokes the old executor using
the machine's existing key, so it does not leave another active executor
behind. Existing access and audit history stay with that old record.

Windows service, Desktop and CLI connections keep their own state and keys.
Adding an account does not retire another supervisor's connection. Desktop's
local forget control is separate from server-side revocation; arrange revocation
before forgetting the key. The Mac app discovers every existing connection in
its documented roots and exposes each in its account selector.

Each connection belongs to the current team; add another connection to use
another account, team or server on the same machine. **Add agent** and **Remove**
apply immediately, without permission review or another identity check. Signed
machine capabilities become active automatically. Several agents can share an
executor; removing one leaves the others assigned. The owner shares access
through people, projects and the whole-team switch; see
[executor sharing](standards/executor-sharing.md).


## Manage a machine

A computer's page (`/admin/computers/:executorId`) is drawn by
`ComputerPage` over its own model (`computer-page-model.ts`), which
`useComputerPageData` fills from the API as the reader is answered. Anything
only the computer's administrators may read is `null` for everyone else, and
the page says who can see it rather than drawing an empty list. The header
holds Back, the OS mark, the name and the **Turn off or remove** menu; the
status pill, its line and the tab strip sit below the rule.

**Overview** says whether it can take work right now (with what the computer
reported when it has a problem), what is set in Nessie — its name, renamed by
pressing it in the page's title (`PATCH /api/executors/:executorId {label}`,
the lifecycle's manage check, audited as `executor.renamed`), the agents
allowed and who can use it —
and, set on the computer itself, the folders, programs and apps of its signed
report in force, the AI models it runs (with their shared host controls), its
local apps' last reported status, and, inside Nessie Desktop, the device's own
start and stop controls.

**Agents** is one switch per agent, writing the one grant. **People** lists
the owner, people (Can use or Admin), the Everyone in this team switch and
projects (Can use); sharing with a project or the whole team also makes the
machine manageable by the team's administrators.

**Sessions** lists the sessions on it, running now and earlier: the reader's
own and shared ones, and for its administrators every session the computer
reports, with the driving agent when the reader may see it, a ticket's work
linked to its board, and Close for the person who paired it. Watch opens the
session's own page. Its administrators also see **Apps in use** — live
conversation leases, with End.

**Activity** shows **Waiting for your approval** — the reader's own reviewed
drafts from this computer, applied or rejected through the password-confirmed
promotion, whether or not they administer it; the tab's count is theirs — and,
for its administrators, standing ticket access on a private machine and the 20
most recent sessions as **Recently**, linking to their conversations only when
the viewer can open them. Drain stays an operator API action; it is not a
graceful finish-and-resume operation.

**Disconnect and Delete** are both confirmed lifecycle changes that anyone who
manages the machine can apply without a fresh identity check. Disconnect
(`revoke`) ends the pairing: work stops, the daemon's next connection is
refused, and the machine stays listed as Disconnected. Delete (`remove`) does
the same and also sets `removedAt`, which hides the executor from the list,
its detail page and every further change; it works from any state, including
a pairing that never completed. The row itself is kept, because run bindings,
leases and the audit trail point at it, and a removed executor is always
revoked, so every revoked-status guard still refuses its daemon. Either way
the machine can pair again: a new pairing mints a new machine key, and the
code-based replacement path retires the previous record by proof from its old
key.

## Platform operation

Stopping the local program, pausing a machine, disconnecting it, deleting its
server record and uninstalling the program are different operations:

| Action | Result | Use again |
| --- | --- | --- |
| Stop local daemon / quit owning app | Local connection stops; pairing remains | Start the same daemon/app |
| Remove the team on the computer | The computer signs off: Nessie shows it Disconnected at once; local key, permissions and drafts are deleted | Pair again with a new key |
| Pause in Nessie | Server stops accepting work under the paused executor | Resume after reviewing its state |
| Disconnect in Nessie | Pairing is revoked; work stops; history remains visible | Pair again with a new key |
| Delete in Nessie | Revokes and hides the record; audit references remain | Pair again |
| Uninstall | Removes local software; does not itself revoke server access | Reinstall and inspect retained state |

To unpair from the computer, use **Remove** on the executor's Teams tab or
`nessie-executor unpair --executor <id>`. Before deleting the key, the
computer signs `POST /api/executor-pairing/sign-off` with it (domain
`nessie.executor.pairing.sign-off.v1`). Nessie then revokes the executor with
the same fence as a replacement — sessions stop, leases and standing policies
end — records `executor.pairing.signed_off`, sets the status detail to "This
computer removed the team." and publishes the change, so every list shows
**Disconnected** rather than letting the machine age into Offline. A retry
after a lost answer, or a sign-off from an already disconnected machine,
answers the same way without a second revocation. If Nessie cannot be reached
the local removal still completes and says so; **Disconnect** or **Delete** in
Nessie then. Preserve any outputs you need first: unpairing deletes drafts not
yet applied and does not preserve running terminal sessions.

If a code is expired, repeat **Add team** or `nessie-executor login` on the
machine to request another. If it was claimed for the wrong destination,
remove that connection before pairing again. If a paired machine is offline, check its local
process/service and logs, API connectivity, runtime integrity and the machine's
server status before replacing the pairing. A descriptor rejected with an
unknown capability or enum usually means the server and installed executor
versions differ; deploy compatible versions, then restart the supervisor.
Do not edit signed manifests, weaken key permissions or create another pairing
to conceal a runtime verification failure.

- **Windows:** the installed service starts at boot; the tray owns local
  pairing. See [Windows desktop](running-the-apps/windows-desktop.md).
- **Mac:** the menu bar app starts an already-paired executor when launched.
  Its **Start at login** setting controls automatic launch. See the
  [menu bar guide](running-the-apps/executor-menu-bar-macos.md).
- **CLI:** interactive pairing displays the same eight digits and waits. Once
  the code is entered in Nessie it prints `Connected to <organisation>, <team>.`
  and, on macOS and Linux, turns on the login service. It asks nothing. Native
  apps use the same packaged runtime through its JSON pairing commands.
  `pairing-confirm` remains only for native hosts released before this change
  and answers exactly as `pairing-status`.

Production Windows controls require a release with a pinned, verified Windows
publisher. A distributable Mac app requires its configured Developer ID
certificate and notarization. A missing certificate is a release blocker;
pairing does not weaken either verification gate.

## Protocol and verification

The [management element audit](testing/executor-detail.md) records why each
detail-page element remains, moves into a dialog, or is removed.

The [executor protocol](executor-protocol/code-pairing.md)
defines machine proof, expiry, atomic claims and replacement. The code is a
lookup value, never a machine credential.
UOA-bound organisation and team names are read from UOA's public team lookup,
never through a person's session; Nessie retains only stable references for the
connection ([team names](executor-protocol/team-names.md)).

`pnpm --filter @nessie/admin test:e2e:executor-pairing` runs the wired Add a
computer dialog headlessly against controlled API answers on this worktree's
development ports. It covers rate-limited and refused codes, the claim's exact
body (current team, personal scope, the machine's own name, leading zeroes),
the absence of any fingerprint, the wait until the computer is online, the slow
and cancelled waits, duplicate reuse opening the retained computer without
changing grants, what the computer shares, sharing with the whole team and
a named person, a fresh reopen, and Nessie Desktop's Connect this computer on
Windows and Linux, at desktop and phone widths. Screenshots go to
`e2e/screenshots/executor-pairing/`. `test:e2e:computers-home` draws every
state of the Computers home and the dialog over the fixture in
`e2e/computers-home/`. These browser fixtures prove the client flow; server
tests independently cover cryptographic and transaction gates.
