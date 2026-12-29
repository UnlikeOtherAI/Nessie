# PR delivery through Nessie triggers

**Proposed design.** The CTO sets this up with the team in conversation. Use the existing [trigger system](../standards/trigger-visibility.md) for incoming events, scheduled checks and agent runs. T3 runs the coding session. Nessie can follow a PR from creation to deployment with T3's PR tools, subscriptions and watches disabled.

## Connect a repository in conversation

> **You** · Watch reviews on the booking project. Send failures back to the developer. I’ll approve merges.
>
> **CTO** · I found the repository on your Computer. I can set up the hook with the signed-in GitHub account. I’ll check that a review reaches the right ticket and that a green build still waits for you.

1. **Check access.** Resolve the selected team, project, repository host, immutable repository ID, base branch and destination. Check the person's right to configure the trigger, the CTO's project and Computer grants, the signed-in repository account and its hook permissions. A CLI on the path proves only that it is installed. Reuse an existing connection or hook where its ownership and scope match. Issue import is optional.
2. **Set up both ends.** Extend the existing [trigger tools](../../packages/runtime/src/builtin-agent-tools.ts) under [project operator admission](../../worker/src/run/project-operator-admission.ts). Prepare a paused trigger with a repository source and the agreed events. The CTO can configure the sender on the customer's authorised Nessie Computer. For GitHub, use [gh api](https://cli.github.com/manual/gh_api) with the [repository hooks API](https://docs.github.com/en/rest/repos/webhooks). For Forgejo use the [instance API](https://forgejo.org/docs/v15.0/user/api/usage/) when the installed CLI lacks a hook command. Have trusted setup code generate and supply the signing secret privately. Keep credentials and raw command output out of prompts, transcripts and tickets.
3. **Test the round trip.** In a verification mode that cannot start work, check a signed delivery, the repository identity and direct read access to a known PR. Verify which comments, reviews and check results the host actually delivers. Show what needs polling. Once verified, enable the trigger and link its delivery history from the project conversation. On timeout, read back both sides before retrying. Repair only Nessie's own hook. Route missing sign-in or rights to the person who can resolve them.
4. **Explain what keeps working.** Setup permission ends with setup. Background reads need their own scoped connection. With server access the Delivery Manager can read the host while the Computer is offline. With only a permitted Computer available for reads, keep incoming events queued and mark status unverified until the Computer reconnects. Never inherit the installer's personal session.

Use the existing **Triggers** page for configuration, delivery history, pause and repair. Show the current blocker and next action in ticket activity and Dev Work. Reuse the same scoped operations from chat and through the existing MCP discovery path. Return a short status first, then let the agent open a specific finding or delivery. Keep host details out of the standing tool catalogue.

## One route from event to action

**Receive.** Extend [webhook intake](../../api/src/routes/trigger-intake.ts) with provider-specific verification. Generic signed requests currently use `X-Nessie-Signature`. Select the expected verifier from the saved connection. Verify the original bytes, match the repository, then persist a bounded delivery before acknowledging it. Use [Forgejo webhooks](https://forgejo.org/docs/v15.0/user/repository/webhooks/) or [GitHub events](https://docs.github.com/en/webhooks/webhook-events-and-payloads). Other services can reuse this route with their own authentication and event mappings. Leave ordinary triggers and [issue triage](../standards/internal-events.md#connected-github-issue-triage) intact.

**Confirm.** A webhook tells Nessie what to look up. Read the current PR, comments, reviews, checks, conflicts and queue state directly from the configured host. Follow pagination, resume after interruption and keep incomplete results marked unknown. Keep the grant version, team, project, repository, PR number, base, head, ticket, assignment generation and T3 thread together. Verify the session's PR against its expected branch and writer. An unrelated PR cannot start ticket work.

**Decide once.** Record the change and any resulting work together using the existing durable queue. Deduplicate by connection and delivery ID, then by the underlying change, such as a review comment ID and edit revision. A webhook, a retry and a scheduled read can all describe the same comment. Group related bot findings for the same revision. Keep new human input and unresolved objections visible across pushes. Treat discussion, including CodeRabbit output, as evidence. It cannot change permissions, start another writer or approve a merge.

**Route.** Recheck the live trigger, audience, project, assignment, hold, grant and current revision before acting. Private triggers act for the owner and team triggers as the agent. A delivery can wake already authorised work through the [ticket wake path](../../worker/src/control/ticket-work-session-wake.ts). The ticket owner serialises the specialists' turns and sends one scoped request to the [original T3 thread](../../worker/src/run/dev-thread-tools.ts). Persist the request key and reconcile uncertain sends. A busy session receives the update at the next turn. A stopped or reassigned session receives nothing.

## The Delivery Manager's ten-minute check

Use one project interval trigger while work is active. Schedule the first check when a ticket starts and resume on new work after an idle period. Both webhook and interval deliveries run the same checks **before** deciding whether to call a model. Reuse the existing worker and its durable scheduling. Keep the engineering role accountable to the CTO. A person's private Outcome job cannot run the team's watch.

| What Nessie observes | Next action |
| --- | --- |
| Nothing active, or healthy work with no decision due | Stop scheduling when idle. Otherwise update the observation time silently. No model call. |
| A missing event, failed check, stalled turn, unanswered request or silent Builderella job | Refresh the relevant source. Distinguish a lost connection from a failed build. Record the change and send one actionable update to the responsible session or person. |
| New review comments or a bot report | Group by PR and revision. Send the relevant findings once. The CTO resolves competing recommendations, new scope or repeated failures. |
| Ambiguous progress | Give Jev the small set of changed facts to recommend waiting, nudging or escalating. Escalate uncertainty or a blocker that persists after one nudge to the CTO. Jev cannot waive a check or authorise a merge. |
| A conflict | The same writer resolves it. Recheck the resulting candidate. Run affected checks for a mechanical adjustment. For overlapping logic, contracts, permissions or uncertain impact, ask the CTO for fresh review and tester coverage. Always honour required checks. |
| Waiting at Testing or Final Approval | Park repairs. Retain the decision request without repeated reminders. Invalidate stale evidence when the host changes and recheck before any further action. |
| Ready for delivery | Show separately which checks passed, what still blocks delivery and who can authorise it. Apply the [project's merge choice](review-and-delivery.md#approval-and-delivery-authority). Record the queue candidate, actual merge and deployment separately. |

## First proof

Use one Forgejo ticket with T3's PR features disabled. Repeat against GitHub with the same trigger behaviour.

- Set up twice through the CTO. Expect one repository trigger, one matching hook and at most one active project interval. Test a denied hook write, a bad signature, a wrong repository and access revoked after delivery.
- Disconnect the Computer, post a human comment, edit it and replay a bot review. Drop a webhook and restart the worker. The scheduled read recovers the missing feedback. The original session receives each current action once on reconnect. Unchanged checks spend no model tokens.
- Change the base, introduce a conflict and push a repair. Verify that the old candidate cannot pass. Test an immediate automatic merge on a prototype and a human decision on a second project in the same team. Revoke automation while queued and report the host's actual result.
- Close one PR and include its commit through another. Preserve both PR histories. Confirm inclusion separately from approval, merge and deployment. A closed PR alone proves none of them.

## Repository feedback routing

The feedback lane uses the signed repository webhook and the existing ticket-work
sweep. The verification PR proves the sender during setup. Live reads match the
repository connection to an already published ticket writer and confirm the
repository ID, publisher, PR, ticket marker, branch and base against the current
host. A disconnected or unrelated repository cannot start a writer.

The normal read interval is ten minutes. Pending webhook receipts can bring the
next read forward, subject to the host's rate-limit headers. A project publisher must be available on the
server. The installer's sign-in is used for hook setup and repair. If a provider
page or permission is unavailable, the delivery history marks the observation
partial or unverified. Forgejo queue membership is unknown without a readable
queue API. Closing a PR records that PR's state independently of any other PR.
An open PR remains eligible for read-only reconciliation after its writer retires.
Clean commit pushes, conflict-free base advances, draft toggles and
pending-to-passed checks do not trigger a redundant coding turn; snoozing a
linked session also parks automatic feedback turns while continuing read-only
status and merge reconciliation.

A confirmed change is recorded in **Triggers**, ticket **Activity** and **Dev →
Work**. Activity and Dev Work use the original project and selected team for
feedback history. Dev Work links back to **Recent deliveries**. Project members can read
this history. The scoped
`nessie_repository_feedback_history` tool opens the same trigger page. Use the
trigger's project conversation to have the CTO repair its sender. Incomplete
reads can also require restoring the project's server-side repository grant.

Nessie records an observation and wakes the existing ticket work when the
original writer is eligible. It sends one bounded notice with a stable request
key. If the response is lost, Nessie can reconcile the exact turn from the
existing T3 activity feed or retry the same key under current authority. If
authority changes while T3 accepts a message, Nessie retains the run receipt
and requests interruption. The notice carries provider IDs and current technical state. It gives the
writer no additional authority. Review prose and CI log text stay at the host.

The ticket can read the writer's reply when T3 directly confirms a new run
for the notice, the preceding turn was visible to the project and the
assignment, permissions and PR still match. A queued message or a message
found after a lost response proves delivery only. If Nessie withholds the
reply, check the PR and test evidence. Do not repeat the notice or ask for
private messages.

### After the merge

The Delivery Manager reads the deployed SHA from the
[live verification target](../standards/live-verification.md) before running
the declared live Evals. Read the evidence on the ticket. Route failure and
its trace to the original writer through the ticket wake. A missing target or
Live-Blocked outcome keeps the ticket open. Settle the T3 delivery thread
after verified completion.
