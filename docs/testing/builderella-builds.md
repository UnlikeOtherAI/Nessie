# Builderella in Dev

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
