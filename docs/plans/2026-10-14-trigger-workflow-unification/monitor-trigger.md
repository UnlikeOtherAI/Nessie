# Monitor trigger: a web resource changed

Requested addition, not currently implemented. A **Monitor** is a trigger
connected to a simple workflow. It observes a configured web resource and
fires only when that resource's selected representation changes. Its output
can start shared next steps or contribute to a correlated any/all join.

## Existing pieces and the missing capability

- [web_fetch](../../../worker/src/run/content-tools.ts#L151) already performs
  bounded, SSRF-checked and IP-pinned fetching and returns extracted content
  with a hash. It is a one-shot tool, not a monitor.
- [change_detect and state tools](../../../worker/src/run/workflow-builtin-tools.ts#L176)
  compare/store installation state. Separate read/compare/write calls do not
  provide atomic monitor observation and delivery.
- [Dashboard refresh](../../../worker/src/control/dashboard-refresh.ts#L1)
  polls dashboard JSON sources with conditional-fetch metadata and its own
  cache lifecycle. Its [fetch policy](../../../packages/dashboard/src/source-fetch.ts#L10)
  provides useful egress/credential/bounds behavior to reuse. It is not an
  existing Monitor trigger and its poller must not become another automation
  scheduler.
- `document_changed` monitors Nessie document versions. It does not monitor
  arbitrary web resources.

## Configuration and user experience

Add `monitor` to the shared trigger catalogue, configuration schema, API/MCP
descriptions and existing trigger editor. Its configuration contains:

| Field | Meaning |
| --- | --- |
| Resource | A saved URL and explicit source capability. Initial implementation: public HTTPS response/static HTML or JSON. |
| Check schedule | Interval or cron/timezone using the shared schedule-trigger contract, including pause/end and explicit missed-occurrence policy. |
| What to compare | Normalized static text by default; response bytes for a file, or a specifically selected JSON field/HTML element when supported. |
| Baseline behavior | First successful fetch establishes baseline without firing by default; an explicit “run on first observation” option is separate. |
| Destination | The existing simple workflow/agent connection and optional join input/correlation binding. Several monitors or other triggers may share the same next steps. |

Show Test check, the selected comparison preview, last successful check,
last change, next check and actionable failure state in the existing trigger
detail. Test check is read-only and does not move the live baseline or fire a
workflow. Changing the resource or extraction rule creates a new configuration
revision and explicitly resets/re-establishes its baseline. Editing cadence
alone should not discard a valid content baseline.

This is structural change detection, not a prompt asking a model whether
something is important. Normalize documented whitespace/markup differences;
ignore fields only through a person's explicit structural selection. Content
meaning, importance, sentiment or language classification belongs in an
optional downstream model step. Ordinary checks and joins use zero inference.

## Shared scheduling and durable observations

Extend the current schedule calculation and due-claim path for Monitor's
cadence. Reuse `nextRunAt`, scheduler ownership, nominal occurrence identity
and queue delivery. A due occurrence queues a bounded deterministic resource
check; it does not create an agent Run or a response workflow just to poll.
There is no dedicated Monitor `setInterval` or new scheduling service.

Keep a narrow per-monitor checkpoint containing configuration revision,
monotonic observation/change revision, comparison hash, last successful fetch,
conditional-fetch validators, health and authorized content references.
The checkpoint belongs to the monitor; it is not mutable arbitrary state in
the connected workflow. Several workflows do not race to decide its baseline.

The operation is:

1. Claim a due occurrence under the shared scheduler and capture its config
   revision and prior checkpoint version.
2. Fetch outside the transaction through the existing governed transport.
   Use ETag/Last-Modified when supplied; `304` can refresh check health against
   an existing valid baseline without a change event.
3. Parse/select/normalize within declared bounds. A missing selected element,
   parse error, provider error or access denial is a failed check, not empty
   content that looks like a change.
4. In one short transaction, revalidate current claim/config/authority,
   compare the prior checkpoint and advance it. On a genuine change, write
   the durable change receipt/trigger delivery and dispatch to the configured
   workflow input. The source fact, checkpoint and durable dispatch commit
   together. Join consumption may be handled idempotently by its queued
   consumer using that same receipt.
5. Advance the schedule with the declared cadence/misfire policy. Reconcile
   a crash with the same occurrence key, never a new paid/model invocation.

Only a current poll owner can commit, including after lease expiry or an edit
while fetch is in flight. Old results cannot overwrite a newer observation.
Use trigger ID plus monotonic change revision for change identity: A→B→A is
two changes, even though the final hash was seen before. Retries of one
observation do not emit another delivery. An error preserves the last good
baseline and records bounded retry/backoff through the shared machinery.

Emit `monitor.resource_changed` with monitor/trigger ID, configuration and
change revisions, observation timestamps, previous/current authorized source
references and hashes. Payloads/logs omit whole page bodies and credentials.
Downstream steps can fetch an authorized stored observation/diff without
accidentally reading a later page version. Bound retained observations and
diff sizes; record when a requested artifact has expired rather than replacing
it with a new fetch and pretending it is the old observation.

A due-but-unchanged poll does not satisfy a join. A changed observation follows
the same activation-versus-signal targeting as every other trigger. In an
all-input join, another event and a Monitor change must belong to the same
declared source correlation/window before shared next steps run.

## Source authority and limits

Reuse the existing pinned safe-fetch transport, per-request and redirect URL
validation, public destination policy, deployment-origin denial, byte/time
limits and sanitized errors. Resolve/recheck on every attempt, not only when
the URL is saved. Never execute page scripts in the worker.

Start with public unauthenticated resources. Authenticated resources require
a separately admitted source capability with server-owned, origin-bound
credential references and live grants. No plaintext credentials in trigger
config, URL userinfo/query secrets, cross-origin credential forwarding or
borrowed personal browser cookies. A browser-rendered monitor is an explicit
future source capability with its own permission, cost and recovery contract;
do not silently fall back to a browser or agent when static fetch cannot see
the resource.

Configuration, observations and workflow results obey selected-team/source
visibility and disclosure rules. Fetched text is untrusted data. Network and
storage work is bounded and measured; “no LLM” does not mean polling is free.
Apply a platform minimum interval and per-team/per-origin concurrency/rate
limits without asking a model how often to check.

## Acceptance

- Creation and Test check work through the normal trigger surface; the same
  Monitor can feed shared steps alongside schedules and incoming messages.
- Baseline, unchanged, changed, A→B→A, conditional `304`, changed selector,
  missing selector and errors each have distinct tested behavior.
- Two workers, stale lease, config edit during fetch, crash before/after
  checkpoint commit and replay produce no lost or duplicate change activation.
- Reply/event/timer/Monitor joins use exact signal receipts and advance once.
- SSRF, redirect, response-size/timeout and selected-team/source tests pass.
- A normal check makes no classifier, generative or browser-model call.
  Semantic classification occurs only in a visibly configured workflow step.
