# Builderella in Dev

## Dev → Builderella

Use the Builderella menu item in Dev or the shortcut in Machines. The dashboard
uses only a live, private Nessie Computer belonging to the person in the selected
team. Each signed heartbeat reports the stable fleet ID and temporary public key.
The owner must permit Builderella in local apps and have a private pinned HTTPS
login on the controller computer. At the login's port, the Computer checks
loopback and its assigned IPv4 and IPv6 addresses. A numeric local login
address goes first. Hostnames, including mDNS names, never supply targets.
Every connection binds to its destination address as its own source, checks
both endpoints against the current interfaces and verifies the certificate
pin before sending credentials. The controller must answer /whoami. A worker,
a remote CLI login or a server reader alone cannot populate the dashboard.

Each fleet has a separate tab. Labels identify the reporting Computers. The first
eligible Computer in label and ID order supplies that fleet. New sign-in is
required if the source changes. The embedded dashboard is the MIT Builderella
client, including its English copy and its role-based controls. It has no direct
network transport, persistent login or access to the discovery credential.
Use a secure origin or localhost for Web Crypto.

Machines reads the controller's optional `adaptive` values from the same fleet
response as the capacity bars. Live avg is rolling host CPU use. The adaptive
cap scales scheduling capacity for new work. Display whole percentages by
rounding down basis points, as Builderella does. Below 100%, the Load card
also shows clean attempts towards the next recovery step and the last reported
cause when present. Omit adaptive readings for controllers without this field.

Nginx serves `/builderella.html` with its own same-origin framing policy.
The native admin bundle keeps the dashboard assets but excludes the frame
document, just as it excludes the HTML prototype preview. Only `index.html`
is a cacheable app entry.

Apply the builderella_dashboard migration and deploy the API before updating
Computers. The envelope carries a fresh browser P-256 public key, request ID,
expiry and AES-GCM ciphertext. The request and response authenticate separate
directions, fleet and connection key. Requests expire after 30 seconds and
leave the queue on completion or timeout. The next dispatch clears expired
rows after an interrupted API process. An ordinary heartbeat wake delivers up
to eight requests once, without retrying an ambiguous write. After a timeout,
check the controller state before repeating an action. Large responses are
bounded to 8 MiB of input and 390 kB compressed. Event reads resume by sequence.

With no controller, Dev shows how the build queue works, links to the upstream
repository and opens Machines for setup. The first fleet to appear opens its
sign-in automatically. Losing an already selected fleet never selects another.

In the Dev fixture, open /e2e/dev/index.html?page=builderella, enter demo,
check Overview and Jobs, then switch from London to Prague. The second fleet
must ask for a new sign-in. Try an invalid entry and &fleets=none. On a private
test connection, verify pause, app withdrawal and a mismatched certificate
each remove the dashboard. Check that a different pairing owner or team cannot
read the Computer or dispatch an exchange. Use only disposable test resources
to check write actions.

## Team build observations

Open **Dev → Machines → Builds**. Capacity and Live load link to the same inventory.
A computer's Monitor includes its own rows. Availability still controls Dev admission.
It neither reports a Builderella installation nor stops a build.

## Configure the trusted reader

Mount a protected JSON file outside the checkout. Set `NESSIE_BUILDERELLA_CONFIG`
to its absolute path in the API and worker processes. Each array item represents
one team. Use the real stable identifiers from Nessie and Builderella and replace
the placeholders below. Do not use machine names to make a match.

```json
[{
  "teamId": "<team UUID>",
  "computerId": "<paired computer UUID required to see this connection>",
  "fleetId": "<flt_…>",
  "certificate": "<absolute path to the trusted controller leaf certificate in PEM format>",
  "reader": "<absolute path to a protected Builderella viewer credentials.json>",
  "workers": [
    {"computerId":"<computer UUID>", "workerId":"<mch_…>"},
    {"workerId":"<another mch_…>", "label":"Build machine"}
  ],
  "projects": [{"projectId":"<project UUID>", "builderellaId":"<prj_…>"}],
  "grants": [{
    "userId":"<Nessie user UUID>", "principalIds":["<prn_…>"],
    "control":{"credentials":"<absolute path to the submitter's separate credentials.json>",
      "principalId":"<submitting prn_…>", "subscriptions":[]}
  }]
}]
```

Use a trusted operator to provision the files. Protect both the credentials and
the mappings from modification by build jobs, users and agents. The HTTPS
controller IP, leaf SHA-256 fingerprint and bearer come from the mounted
Builderella login. The runtime also verifies the fleet ID. The reader needs only
viewer rights. Omit control to grant read access alone. For a shared job, put
the consumer's receipt in subscriptions as an object with jobId and buildKey.
Never paste a key into chat or an API request. A bare cancellation cannot
detach a subscribed job. The controller decides if other consumers remain.

An unpaired worker must be explicitly listed under a connection that the
person may read. An external trusted inventory can instead report a computerId,
state (absent, unjoined or stopped) and observedAt (Unix milliseconds) without
a workerId. Refresh those records within five minutes. Missing or expired
information does not establish absence. This integration does not probe
computers or install software.

## Who can read a build

The selected team, Dev access, project read access, principal mapping and
computer visibility must all agree. A team member can read a public project
without joining it. Protected projects require membership or organisation
admin rights. Reading a public project alone never authorises a stop.
A person can ask the CTO in a project room
where it has the read tools. Nessie checks the binding, active run, original
person-authored messages and current membership on each call. This read reaches
only the room's project. Personal readings keep the person's disclosure scope
even in a shared room. A private assistant in its home conversation already
has the eligible built-ins. Its owner needs the same team, computer and project
access as in Dev. The assistant cannot change the allocation.

Give a shared agent explicit access to `dev_builds` and `dev_build_read`.
For team-wide triggers, also allow that agent on the computers in Nessie
and add `agentGrants` in the team configuration. Each item needs `agentId`,
`projectIds` and `principalIds`. Only mapped public projects in the selected
team and organisation-wide computers assigned to the agent in that team
are eligible. Unpaired workers are excluded. An agent's private or project-only computer assignment never
allows it to publish that computer's readings to a room. A private trigger
runs as its current owner and keeps the reply private. Neither kind can use
a person's control credential.
A manual team trigger keeps the agent's access even when a person presses Run now.
Each reader also needs Dev access in the channel's team to see a build reply.
If a member loses access, the next read shows a placeholder for that reply.
A room share cannot override the denial. Personal and private trigger replies
still require the original person's access.
For a trusted internal event that opens a thread per subject, Nessie checks
the original kickoff, delivery, event permissions and destination again.
Ticket work, delegated runs and child launches cannot use these reads.
A ticket assignment alone grants no visibility into builds.

If Builds has no connection, configure the selected team and mount the reader.
If it reports missing access, check the person's grant, project access and
computer sharing. Check the worker binding if one machine is missing. An expired
inventory entry means unknown. A report of absence must come from inventory.
Do not put a certificate, login or build key into an agent prompt.

## What the readings mean

A worker sweep under a shared database lock checks configured fleets every
five seconds. The API and workers read the same short-lived counter samples
from PostgreSQL. Apply the Dev build samples migration before enabling the
reader. The table holds a hashed stream identifier, a contact time and CPU and
memory counters. A healthy sweep prunes samples older than two minutes.
Controller epochs, attempts, generations and step transitions each start
a new stream. A gap over 15 seconds or a decreasing counter breaks the window.
Builderella can repeat the last good counters on a new heartbeat. Identical
CPU and memory counters add no evidence. A quiet build with only repeated
readings stays quiet and its current CPU rate is unknown. To test this,
replay a minute of identical counters with advancing heartbeat times, then
repeat with the CPU counter increasing by one millisecond per reading.
Only the second sequence can support a stall finding.
CPU is the change in CPU milliseconds per
elapsed millisecond. A high-CPU report supplies a fallback when no delta is
available. Fresh readings continue while a stop request is pending.
Without a fresh contact and a valid report the usage stays unknown.

The controller does not give the time of the last output line. A stall needs
a matching quiet report with a known duration and at least a minute of low
CPU use and stable memory on the same step. Check again before acting.
A machine total is shown only when visible reservations match both resource
counters. Opening one job still checks the other active reservations, but
unrelated gaps do not change the job's status. A mapped finished attempt
remains readable after the worker leaves the fleet. Missing readings,
reconciliation or a capped active list make fleet coverage partial.
A partial view reports no count of hidden jobs. Names and step labels are
untrusted. Raw job specs, logs, command lines and credentials stay out of tools.

## Discovery

General MCP clients need Dev access and the explicit `coding_sessions_read`
scope. Discover Builds in the coding-sessions domain through
`nessie_tool_section_list`, then request the schemas by name.
`nessie_dev_builds_list` pages through jobs and workers, newest jobs first.
Pass the worker ID or the paired Computer UUID (`executorId`) as `workerId`.
The cursor resumes after the last returned job and worker, even if a newer
job arrives or a previous one leaves the list.
Keep `status`, `projectId` and `workerId` unchanged when passing `nextCursor`
as `cursor`. Pages default to ten rows per list and accept up to sixteen.
`nessie_dev_build_get` takes a single `buildId`. Only detail includes the
step window, recent samples and a review link when the caller has control.
The JSON limit is 28,000 bytes and characters. The fixed ChatGPT catalogue
does not include the build tools. The page assistant can open the confirmation
dialog in Dev. Only the signed-in person can submit it.

## Check the flow

- Open Dev → Builderella in the Dev fixture and sign in with `demo`. The
  `test:e2e:dev-builds` journey checks a reduced cap, an uncapped machine,
  Compatibility, and switching to a second fleet without adaptive data at
  1280 and 390 pixels. Both fleets use the same sample machine IDs.
- Use the Dev fixture at `/e2e/dev/index.html?page=builds`. Try
  `&builds=none`, `&builds=readonly`, and `&builds=changed`. The focused
  `pnpm --filter @nessie/admin test:e2e:dev-builds` journey exercises phone and desktop
  under fixture transport. No fixture stop reaches a controller.
- Export a migrated, isolated `DATABASE_URL` and run
  `pnpm exec turbo run test:dev-builds --concurrency=1`. The PostgreSQL cases
  exercise sample storage, expiry, revocation and run checks. The other cases
  cover projections, trigger authority, MCP discovery and runner admission,
  skill budgets and stop dispatch. No test contacts a real controller.
- Run `pnpm exec turbo run test:disclosure-authority --filter=@nessie/runtime --filter=@nessie/api --concurrency=1`
  with the same isolated database. Check the public project feed and single
  message before and after a personal Dev denial, then restore access.
  The test also covers push eligibility and an existing room share.
- Run the Turbo test:dev-machines gate with an isolated DATABASE_URL for
  @nessie/executor-manage and @nessie/api. Run the MCP registry and skill
  checks in the API MCP suite.
- In a configured test team, open the long-running build and ask the assistant.
  The assistant's private conversation should use dev_build_read, compare
  the last step, output finding, CPU and memory and send no stop. Verify that
  another team, project or revoked computer grant cannot read it. Connected
  programs must have the read scope. Check that a read-only connection gets
  no review link and that no tool can cancel a job.
- Only on a disposable job, cancel the dialog, check that nothing changed,
  then confirm. An old proof, changed attempt, changed controller epoch or wrong
  submitting identity must fail closed. The control credential must belong to
  the submitting principal. Running work also requires management of its paired
  computer. Confirm that the acknowledgement is required even when the
  build looks stalled. Check a shared receipt with another consumer, then test the last
  consumer. A stop request alone never proves release. Builderella currently
  accepts a job ID, without an atomic attempt precondition. Nessie rereads the
  attempt immediately before dispatch and does not automatically retry.

## Ticket revision bindings and trusted checks

Open **Dev › Machines › Builds** and select the job. **Ticket revision**
opens its Dev Work view. The ticket's **Builds** section also links to
retained finished jobs. In a project conversation the CTO can list the ticket's jobs by `taskId`
and inspect one by `buildId`. Pass `buildEvidence: true` to include revision
links, coverage and enrollment in either tool's response. The same read requires
the existing selected-team, project, Computer and submitting-principal
grants. Linked run-derived tickets also require the run's disclosure grant.

For setup and recovery, ask the operator responsible for the missing fact.

| What Dev shows | Who can resolve it |
| --- | --- |
| Not checked, not installed, or installed without enrollment | The Nessie Computer owner verifies installation. The fleet operator enrolls the worker and records its stable ID. |
| No controller reading | The deployment operator checks the pinned TLS certificate, `whoami` fleet and viewer IDs, and the team reader credential. |
| Stale or offline worker | The fleet operator restores contact and checks the enrolled worker ID. An unknown reservation stays unknown until reconciliation. |
| Build or ticket unavailable | The team operator checks Dev and project access. The Computer owner checks its existing read grant. The deployment operator checks the Builderella submitting-principal grant. |
| Check coverage missing | The verifier operator checks the source binding, check policy, isolated worker and read-only forge access. Rerun only when that evidence cannot be recovered. |

Drain older API and worker replicas before applying the ticket wake migration.
They cannot fold the new wake reason into a saved kickoff safely. The browser
opts into the revision fields so older open tabs retain the original response
shape. Enable the revision configuration after the new replicas are active.
Use optional `readerPrincipalId` in `NESSIE_BUILDERELLA_CONFIG` to bind the
viewer credential to the exact principal as well as its pinned fleet. Trusted
checks require it. Configure only the dedicated verifier fleet described in
the [factory contract](../CTO/factory-contract.md#where-builderella-fits).
Provision disposable workers with no candidate-writable harness, personal
credentials, production access or writable shared cache. Verify each worker
ID on that fleet and pair its Nessie Computer. Limit the verifier's developer
credential to the independent operator. A writer must have no way to act
as that principal or change the deployment configuration.

Each entry in `trustedChecks` has `id`, Builderella `project`, independent
`principalId`, paired `workerIds`, `specDigest`, and a `repository` with
`provider`, `host`, `name` (owner/repository), `id`, and an absolute
`readerTokenFile` for that repository. Use a repository-scoped read token.
Compute `specDigest` from a trusted resolved spec, before any writer input.
The digest is SHA-256 of the complete compact JSON representation with
object keys sorted recursively and array order preserved. The spec includes
commands, arguments, environment, compatibility, placement, outputs and
cleanup. Match recipes against the changed paths using their approved
literal inputs. Stop if an input is unclassified. Declare every supported
OS, restrict source to the LAN and disable new cloud capacity. Use the
operator-owned test harness and an immutable, clean export of the forge
head, including pinned submodules and approved input artifacts. LAN
placement does not establish isolation.

The deployment operator can record a receipt in `revisions` once the
independent export and actual Builderella snapshot have been compared.
The row requires `jobId`, the submission's `buildKey` (64 lower-case
hex characters), Builderella `project`, submitting `principalId`,
`snapshotId`, `taskId`, `writerId`, `workId`, `generation`,
`assignmentRevision`, stable `repositoryId`, 40-character `head`,
and `role` (`implementer` or `verifier`). Only verifier rows name a
`checkId`. Do not infer these fields from capture metadata, labels, run
text or environment variables. Builderella exposes the snapshot digest
and client-supplied capture metadata, but cannot establish which forge
commit was exported. The operator's independently established mapping
is part of the trust boundary.

Select and submit with the existing Builderella component workflow, or
reuse its receipt only for identical source, approved frozen spec, inputs,
isolation and check policy. Keep verification non-cacheable until these
constraints can be enforced. Recover by reopening the recorded job ID after
reconnecting. For a lost submission receipt retry the original selection with
the identical build key through Builderella. Dev reads never submit or cancel
jobs during recovery. The Builderella controller remains the authority for the
result and reservation release. Artifact digests are shown only for the
matching job, snapshot and attempt. Store one job/key binding per ticket consumer. Two consumers may share a job
when their bindings agree on source, principal, project, repository, revision
and check policy. The existing Builderella read API has no subscriber lookup.
The operator records the key used at submission. Nessie matches the saved key
during reconciliation and keeps it out of browser and agent output.

A verifiable check needs the canonical job outcome, a matching frozen
spec and an allowed attempt, recorded cleanup and release, and matching head
reads from the open PR and its forge branch. The ticket shows the current
forge head with missing coverage when an entitled check has no job for the
new head or a retained job cannot be read. The current writer and assignment
must match the receipt. An unavailable forge head stays unknown. A successful
rerun clears an infrastructure gap, while a genuine failed check remains
visible in coverage. An earlier result is historical when a new
revision is observed. An absent binding or unavailable proof supplies no
check pass. Builderella evidence does not create host CI checks, approve a
ticket or change merge policy. Teams using their own CI can leave this
configuration absent.

For an opt-in wake, set `wakeAgentId` to the ticket's existing work agent
and give it the same team build-read grant. The controller sweep recovers
by job ID and records the wake once per attempt outcome or release in the
existing trigger-delivery ledger. It rechecks the active ticket, work
generation, assignment, public project, agent binding, team-visible trigger
and permitted shared Computers. A run-derived ticket is excluded. The wake carries a generic instruction to continue the ticket. It creates
no public build activity row and supplies no job, revision, outcome, verdict
or capacity details to the ticket run. People with build access can inspect
those details in Dev Work. A shared
detach remains the separate confirmed action in the existing build detail.
