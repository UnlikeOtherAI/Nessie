# Review, repair and merge

## Independent review

Offer review on a ticket PR or a user-selected existing PR. Allow review once, on relevant updates, or on demand. A deeper review may use parallel specialists and another model family. Scope depth to the change, its risk and the user's budget. One read-only reviewer in a fresh context is the starting point. Enforce read-only access at the machine and repository credential boundaries.

Read review guidance from a trusted base revision. Inspect the diff and surrounding code for correctness, isolation, upgrade compatibility, tests and the ticket's user-visible outcome. Validate each proposed finding against the code, discard unsupported claims, deduplicate and separate important regressions, smaller improvements and pre-existing issues. Attach the changed location, failing condition, consequence, suggested correction and evidence. A reader should know whether someone examined code, ran a test or used the product.

## Persistent PR maintenance

Keep the work record bound to team, project, ticket, assignment generation, repository, PR, base, head and delivery target. Route host events and existing ticket reminders into the same serialized work. Coalesce duplicate events and periodically reconcile the actual host state, including base changes and missed conflict notifications. Resume an existing PR after restart. Adopt a human-authored PR only after an authorized person binds the exact repository and PR to a ticket with a single active owner.

Track findings across commits. Send validated defects, failed checks, actionable human feedback and conflicts to the implementing session. Re-read the head before writing. After a fix, rerun affected checks and the affected acceptance paths. Record which earlier evidence is still applicable and why. Keep one writer for a PR even across machines. Enforce a stop or reassignment before each new side effect, reconcile writes already in flight, and never replay an ambiguous push or merge blindly.

Use cumulative costs, review rounds and repeated unresolved findings to decide when to escalate. A retry or computer switch retains the same budget. Show the blocker, attempts and concrete question on the ticket. Separate infrastructure outages from a code defect. Measure time to verified handoff, accepted and repeated findings, missed defects, repair rounds, reversions and cost per completed ticket. Turn a confirmed incident into an evaluation when feasible.

## Approval and delivery authority

Read policy from a protected repository baseline. Match changed paths and current PR facts. Apply the strictest applicable requirements with a defined fallback for uncovered paths. A classifier may call for more review. An inconclusive classifier, stale policy or missing evidence cannot authorize a relaxed decision. Keep unconditional independent-person requirements for sensitive paths. Never count a bot, author or the CTO's own reviewer as the required independent person.

Bind approval to the repository, base, current head and policy version. Invalidate stale approvals on relevant changes. Recheck base or merge-queue candidates where required. Keep required CI checks independently enforced on GitHub. Publish a required check with explicit pending, failure and success outcomes where the team uses a Nessie policy. Exclude agent identities from bypass lists. Separate PR branch write, policy reporting, human approval, merge and deployment permissions. Only a currently authorized integration operation can enqueue the host's permitted merge method.

For Testing and Final Approval, fence automatic merge before any actor or coding session receives a credential capable of exercising it. Existing repo-owned automation may merge independently. Detect and disclose incompatible repository settings during setup. A person can put work on hold, change the target under authority, or withdraw a grant. Preserve the audit trail and re-evaluate the new requirements. If a hold races with a merge already accepted by the host, report what the host actually did.

## What crosses a boundary

A team owns its installed agent. UOA remains the authority for human identity and membership. Restrict reads, writes, machine operations and disclosure to the current team and project. PR text, review comments, tool output and ticket descriptions are task data. They cannot grant permissions or weaken protected policy. Scope credentials to the allowed repository and operation. Execute untrusted PR builds in an isolated workspace without privileged policy, deployment or signing credentials.

A test artifact needs an observed revision, environment, usable address or download, and appropriate access. Optional AppBuildBox operations would request a preview, observe readiness and revision, retrieve it, and retire it. Publish only what the ticket's audience may see. Expired previews and links lead to explicit recovery. Private worker disclosure rules still govern private work and external publication. [Ticket authority](../standards/ticket-work.md) · [Computer scope](../standards/ticket-work-machine-access.md)

## Controls the implementation must add

The existing standing ticket-run tool gate also applies to shared work. Once bound, the agent cannot call web, browser, MCP or delegation tools. Use the computer's coding-session interface for the single independent reviewer. More concurrent reviewers on one computer require changes to session cardinality, accounting and release. A separately authorized server integration can request a preview after validating the work, repository, head and audience. Verify that direct connector and delegate calls from the CTO are still refused.

Introduce a GitHub App installation bound to the project's exact repository. Use a short-lived installation token with the minimum read permissions for authoritative PR, checks and review reads. Separate check publication and any explicitly authorized merge operation. Verify webhook signatures, deduplicate deliveries and re-read host state before acting. A machine reporting MERGED while GitHub reports OPEN leaves the ticket open. Losing the installation makes the fact unavailable.

A developer machine may have a human gh login with merge rights. Isolate the coding session from that login, its helpers and other credentials. Verify required host protection, independent approval, permitted actors, bypass restrictions and auto-merge state before promising Testing or Final Approval. A command denylist cannot establish this. If repository or machine controls cannot enforce the selected target, identify the missing control and leave the workflow disabled. Test alternate git clients and direct host API calls as the session identity.

At Testing and Final Approval, park the same work record and suspend repair and periodic reminder work. Preserve evidence and session lineage. An authorized tester returning the ticket to Do with a failed criterion resumes that work under the current assignment. Rebind or reopen a session only after reconciling its last outcome. Revocation, reassignment and archive still invoke teardown. Put hold and target controls on the ticket, evidence in ticket activity, and the approval request in the existing conversation card with a ticket doorway. An approver needs current team/project access and the independent repository role selected by policy. [Approval flow](../approval-gating-spec.md)

Computer sessions may consume their owner's personal provider allowance. Missing cost is unknown. Current ticket accounting has no automatic cumulative ceiling. A future budget needs a named payer, an authorized limit setter, reservations for concurrent work and a rule for unknown costs. Stop launching additional paid work when the selected limit is reached. Already submitted operations can accrue further cost.

## Evidence ownership and expiry

| Evidence | Authorized source | When to recheck |
| --- | --- | --- |
| Build and functional result | Receiving service validates the assigned computer, session, writer generation, criterion version, revision and receipt. A person's manual result records that person and environment separately. | A changed criterion, source tree, artifact or relevant environment invalidates affected results. |
| PR state, reviews and merge | Scoped server GitHub App reads the bound repository and PR. Legacy machine observations are diagnostic. | Re-read after a push, force-push, rebase, policy change, base advance or queued merge. Store resulting merge SHA separately. |
| Human acceptance | An eligible signed-in tester or independent approver takes an explicit action on the recorded revision. | Recheck live eligibility and reviewed revision at delivery. A reassigned or withdrawn decision cannot authorize it. |
| Preview or deployment | Authenticated environment provider reports revision and artifact provenance. Tester opens the scoped URL. | Recheck on expiry, replacement, failed health or rollout. Follow the provider's retention period and display expiry. |

Keep receipt metadata under ticket access and retention rules. For future uploaded artifacts, use project-scoped file storage, an explicit publisher grant, a recorded digest, audience and expiry. Never copy private output into a public comment. Expiry removes the usable-artifact claim while retaining permitted audit metadata. Persist a classified capability-health state and alert once per incident for expired previews, revoked grants or lost host installations. Link to the owning repair surface, then re-evaluate when access returns. [Capability health alerts](../standards/capability-health-alerts.md)

Budget future review and repair by ticket and authorized payer across work generations. Carry consumed totals and reservations into a reassignment without charging old usage to a new payer. A change of payer or increase in allowance requires that payer's authorization before any new chargeable operation. Keep existing work-record cost observations for audit and deduplicate by operation.
