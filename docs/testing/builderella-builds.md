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

For unattended monitoring, grant the agent the read tools and computer access
in Nessie. Set `agentGrants` in the team configuration to an array of objects
with `agentId`, `projectIds` and `principalIds`. Only public projects in the
selected team and computers granted to that agent are eligible. Scheduled runs
cannot use a person's control credential. The private assistant uses the
requester's access. Grant it `dev_build_read` to enable the investigation.

The controller view is scoped by the computer grant, selected team, project
visibility and submitting principal. Map each fleet project to only one
team. Cross-team or duplicate project mappings and ambiguous worker bindings
invalidate the configuration. Unaccounted reservations suppress worker totals.
Raw specifications, commands, paths, reports and logs stay out of tools.
The controller does not expose the last line's timestamp on this interface.
Quiet is a controller finding. Only a duration in its known format is shown.
CPU is a delta between worker contacts. The
observation window is bounded and process-local. Gaps, restarts and step
changes restart measurement. A cold reader needs a full minute before an idle
diagnosis. Machines that stop reporting have no live availability.

## Check the flow

- Use the Dev fixture at `/e2e/dev/index.html?page=builds`. Try
  `&builds=none`, `&builds=readonly`, and `&builds=changed`. The existing
  `pnpm --filter @nessie/admin test:e2e:dev` journey exercises phone and desktop
  under fixture transport. No fixture stop reaches a controller.
- The DB-free `pnpm exec turbo run test:dev-builds --filter=@nessie/executor-manage`
  gate checks projection, evidence, grants and the stop dispatch with a disposable controller double.
- Run the Turbo test:dev-machines gate with an isolated DATABASE_URL for
  @nessie/executor-manage and @nessie/api. Run the MCP registry and skill
  checks in the API MCP suite.
- In a configured test team, open the long-running build and ask the assistant.
  The assistant's private conversation should use dev_build_read, compare
  the last step, output finding, CPU and memory and send no stop. Verify that
  another team, project or revoked computer grant cannot read it. Connected
  programs need coding_sessions_read and Dev access. The builds section exposes
  nessie_dev_builds_list, nessie_dev_build_get and nessie_dev_build_stop_request.
  The last returns the review path. No tool issues a cancellation.
- Only on a disposable job, cancel the dialog, check that nothing changed,
  then confirm. An old proof, changed attempt, changed controller epoch or wrong
  submitting identity must fail closed. The control credential must belong to
  the submitting principal. Running work also requires management of its paired
  computer. Check a shared receipt with another consumer, then test the last
  consumer. A stop request alone never proves release. Builderella currently
  accepts a job ID, without an atomic attempt precondition. Nessie rereads the
  attempt immediately before dispatch and does not automatically retry.
