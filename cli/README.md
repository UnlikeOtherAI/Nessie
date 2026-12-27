# Run the CTO workflow from a terminal

Use the repository CLI from a prepared Nessie checkout. Build `@nessie/error-reporting`
and `@nessie/cli` through Builderella first. In the examples, `nessie` means
`node cli/dist/index.js`. For a source checkout with dependencies built, use
`pnpm --filter @nessie/cli exec tsx src/index.ts`.

Use a current **person session** issued by the normal Nessie sign-in flow for
your selected team. Have the trusted sign-in client or secret manager inject
the bearer value in `NESSIE_CTO_SESSION` for this process. The CLI does not
read browser profiles, refresh credentials or switch teams. A paired agent
credential cannot authorize Run now. The default API is `https://api.nessie.works`. For local deployments or tests,
set `NESSIE_CTO_API` to an HTTP loopback origin such as `http://127.0.0.1:5454`
and use a session issued by that instance. Other origins are refused.
Do not put credentials in arguments, source, shell history or logs.

### Find the work

The examples use shell variables for the IDs returned by each step.
Keep JSON output private. It includes ticket and question text.

```sh
nessie cto --help
nessie cto context --json
nessie cto inspect --team "$TEAM" --project "$PROJECT" --json
nessie cto backlog --team "$TEAM" --project "$PROJECT" --board "$BOARD" --json
nessie cto ticket --team "$TEAM" --project "$PROJECT" --ticket "$TICKET" --json
nessie cto writers --team "$TEAM" --project "$PROJECT" --json
```

Omit `--board` to scan all boards. The scan pages through visible tickets and
reads their dependencies and work. Ready candidates are in the inbox or
assigned, with every visible dependency done and no visible live work or
open Dev record. The list excludes epics, managed boards and external tickets.
Check code overlap yourself. Hidden tickets and unlinked sessions cannot be
ruled out. Only tickets with a current Run now rule and edit access are marked
startable. Nothing in the scan assigns tickets or moves them.

### Ask the CTO in the project

Choose the joined project channel and the exact bound agent from `inspect`.
Generate one UUID for the draft and keep it for retries. Pipe the same text
twice, first to check the destination, then to send. This posts to the room
and mentions the agent by ID. Anyone with access to the room may read it.

```sh
nessie cto message --team "$TEAM" --project "$PROJECT" --channel "$ROOM" --agent "$CTO" --request "$DRAFT" --dry-run < brief.txt
nessie cto message --team "$TEAM" --project "$PROJECT" --channel "$ROOM" --agent "$CTO" --request "$DRAFT" --yes < brief.txt
```

The message ID proves delivery to the room. It does not establish that the
agent replied, authorized a change or launched a writer.

### Start one ticket and verify pickup

Use the assigned agent's trigger ID from `ticket`. Review the brief, rule,
agent and Evals before confirming. A dry run makes no change to the ticket.
It saves just the signed ten-minute challenge under the owner's
`~/.nessie/cto-previews` directory so a lost response can be retried.

```sh
nessie cto start --team "$TEAM" --project "$PROJECT" --ticket "$TICKET" --trigger "$RULE" --dry-run --json
nessie cto start --team "$TEAM" --project "$PROJECT" --ticket "$TICKET" --trigger "$RULE" --confirm "$REVIEW" --json
nessie cto receipt --team "$TEAM" --project "$PROJECT" --ticket "$TICKET" --event "$EVENT" --json
```

Retry a lost confirmation with the **same review ID** on the same host.
The API returns the original event for a replay. A new preview is a new
decision. An accepted event can still be refused at dispatch. Only a work
record with that exact start event proves pickup. Check the work status,
wake count and matching writer separately. A queued, parked or offline record
may have no running writer. Older servers, superseded records and lost edit
access can leave pickup unverified. Reconcile the original request before
considering another launch.

For an existing ticket Goal, read its state and objective. Only resume when
you intend to authorize continued work and any associated spend.

```sh
nessie cto resume --team "$TEAM" --project "$PROJECT" --ticket "$TICKET" --work "$WORK" --dry-run
nessie cto resume --team "$TEAM" --project "$PROJECT" --ticket "$TICKET" --work "$WORK" --revision "$REVISION" --yes
```

Read the Goal again after a lost response. Check `ticket` and `writers` for
progress. A stopped Goal, missing assignment, non-resumable hold or rule
requiring a fresh column entry needs its usual authorized action.

### Check T3 and an existing Computer

```sh
nessie cto computers --team "$TEAM" --json
nessie cto doctor --team "$TEAM" --computer "$COMPUTER" --agent "$CTO" --json
nessie cto sessions --team "$TEAM" --computer "$COMPUTER" --json
nessie cto questions --team "$TEAM" --computer "$COMPUTER" --thread "$THREAD" --json
nessie cto reconnect --team "$TEAM" --computer "$COMPUTER" --dry-run
nessie cto reconnect --team "$TEAM" --computer "$COMPUTER" --yes
```

Use `doctor` to compare stored Computer operations and Dev management access
with the effective ticket grants on each verified T3 environment. Review every
`otherAgent` entry. Use for Dev can also grant other eligible project operators.
A null list means the read was unavailable. An empty list covers only what
you can see. Grant lists of 50 or environment lists of 200 may be incomplete.
Neither a grant nor a heartbeat proves that a particular launch will pass.

Add `--local` on the paired host to check only that pairing's local app policy.
Keep listed-only access if enabling T3 would trust all future apps. A missing
T3 Connect report cannot distinguish a managed tunnel quota from a connection
failure. Check T3 Connect's own status for the current limit. Check for a
matching service archive separately on Intel Macs. The signed local bridge
can handle an owner's live standalone request against a verified repository.
Ticket runs need the registered Dev environment and its own agent grant.

Use the local T3 thread ID from `sessions`. Check even completed turns.
A missing snapshot, unavailable bridge or missing question body is inconclusive.
Review approvals, questions and secret prompts in T3 Code. The CLI never
answers or interrupts turns and never links imported threads by branch or title.

For reconnect, run as the pairing owner **on the paired host**. Use the
existing Computer ID, never a label or a new pairing code. Linux starts the
stopped systemd user unit. To also enable boot startup and keep the account's
user services running after logout, explicitly add `--enable-linger` to both
steps. A Mac with a loaded CLI launch agent can start it during the owner's
login session. Desktop pairings need the owner's app. On Windows, sign in
interactively as the owner, open Nessie Computer from Start, check the
existing team in the tray and keep the account signed in. For a service
pairing check the installed service with the owner. Never copy the pairing,
change accounts or launch a second daemon. Recheck `computers` for an online
heartbeat. Owner pauses, schedules, grants and live-turn restrictions still apply.

With `--json`, stdout contains one JSON object. Exit 0 means the requested
operation succeeded, 1 means a refusal or failure, and 2 means recovery is
blocked or verification is pending. Only schedule reads or explicitly
approved actions with a current session. Never loop on fresh start previews.

# Nessie CLI fault reporting

Fault reporting is off by default. Set `NESSIE_CLI_SENTRY_DSN` to opt in to
reports for unexpected command failures and fatal process errors. Reports contain a fixed fault
category and sanitized stack frames. Usage errors, missing local prerequisites
and ordinary subprocess failures stay in the terminal.

`nessie local doctor` and Postgres readiness errors show the database host and
port. Local HTTP readiness probes stop at their retry deadline.
