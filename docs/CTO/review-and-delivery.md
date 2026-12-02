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
