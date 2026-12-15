# CTO guidebook and delivery acceptance

[The CTO brief](CTO.md) governs the product. Prove a person can discuss a new idea, receive research, agree a design and return to an updated project plan before requiring any development setup. The later stages below exercise one [delivery pilot](software-factory.md). [Baseline and evidence limit](baseline.md)

## Release order

Qualify the guidebook, first conversation and permissions on their own. Test that a hire can advise a team with no connected computer and cannot launch work through a generic trigger. For ordinary development, use T3 for coding and [Nessie triggers for PR delivery](direct-pr-delivery.md). Test the isolated native pilot independently. Its GitHub fixture and single reviewer apply only to that exercise.

## 1. Prepare the official shelf offer

- [ ] Inspect the current published template and the shipped [recruit registry](../../packages/team-admin/src/recruits/registry.ts) and [offer resolver](../../packages/team-admin/src/recruits/offered.ts). Preserve an existing published override. Use one stable CTO recruit key and the established recruit/package, hire and first-conversation paths. Do not identify a CTO by display name.
- [ ] Supply the work-team offer with an always-read CTO guidebook and named, on-demand pages. Follow the [published skill contract](../standards/platform-skills.md) for the index, content checks and references. Ship setup guidance and keep customer configuration and machine access out of the package.
- [ ] Hire from the Agent Store in two unrelated teams. Check independent ownership, team editing, guidebook discovery and recovery from a missing grant. Verify the shelf and direct hire respect publication, including a withdrawn required page, and that restoring a reviewed version allows recovery. Respect customisations and template overrides. [Recruit contract](../standards/nessie-recruits.md) · [Package and setup](../standards/agent-templates.md)

Register the wire key and registry entry together and test parity. Supply the stock portrait, least-privilege tool categories, translated shelf name and summary, and product docs. Concurrent hires in the same team return one accessible agent or the existing access refusal. A hand-made agent named CTO produces the existing name conflict without taking it over. Exercise deletion and rehire.

### First conversation and setup ownership

Extend the [built-in package mapper](../../packages/team-admin/src/agent-templates/built-in.ts) to carry install and afterImport text. Test that both documents arrive and the shelf opens the first conversation. Keep the existing setup-step vocabulary. Use the existing project-channel row and INSTALL.md and IMPORT.md to direct the hirer to the other prerequisites. Test an ordinary member hiring without a computer or admin rights. Every unmet prerequisite names who can resolve it and where.

These prerequisites apply as the team enables delivery. The host row describes the GitHub fixture. An advisory conversation needs none of the machine or repository grants.

| Prerequisite | Person and doorway |
| --- | --- |
| Channel and board tools | Bind the CTO to a project channel. The agent owner or organisation admin grants lists access on the agent. During trigger setup, inspect the effective ticket_read, ticket_comment_add and ticket_move tool requirements. Report and resolve missing permissions through the existing authorized provisioning path. The lists grant alone is insufficient. |
| Board admission and target | A board editor opens Configure Board Settings → Project Manager and confirms the saved board, column, CTO and target. |
| Machine and repository | The computer owner assigns the CTO in Computers and configures an isolated repository workspace and scoped branch-writing credential. |
| Optional project operator | An organisation owner or admin grants project_operator for eligible project conversations. |
| Host verification | An authorized repository administrator installs the proposed repository-scoped GitHub App and verifies branch rules. |

Use a real CTO conversation to verify every increment that changes what a hire does. Carry the prior trial's post-deploy result forward when its owner supplies it. Reproduce any unresolved prerequisite on an isolated test ticket before claiming end-to-end acceptance.

## 2. Admit only the intended tickets and persist the delivery choice

- [ ] Extend the existing typed trigger schema, resolver, overlap checks, dispatch, Project Manager tools and trigger UI. Add an opt-in rule requiring both explicit assignment and the configured column. Keep current assignment-only and pickup behavior for saved rules and unrelated agents. Carry stable IDs, validate the board and agent, and serialize admission with the existing lock.
- [ ] Test both event orders, replay, reassignment, concurrent edits, stale provider echoes, removed access, private owner rules and two unrelated teams. A private hire is outside the default shared catalogue journey. Preserve existing private restrictions unless an explicitly authorized private flow is implemented and tested.
- [ ] Persist the board's delivery default, the authorized per-ticket override and the effective target of each admitted work record. Define upgrade treatment for legacy work and the effect of editing a default during a live ticket. Keep existing rules on their existing behavior. Have Project Manager read back the saved configuration.
- [ ] Replace the generic merge-and-Done instruction for configured CTO work. Enforce the target at machine/repository mutation and board-transition boundaries before enabling that workflow. Test a Testing ticket with green CI: it can reach Testing, and no CTO-controlled actor can merge it. Keep non-development work and existing research handoffs intact.

The combined admission mode excludes assign-on-pickup. Reject conflicting assignment-only or overlapping pickup rules under the board lock. Record the human assignment provenance and a monotonic assignment revision with the assignment. Clearing or changing the assignee invalidates that proof even if the former agent later returns. Refuse both an untrusted assignment followed by a human move and an authorized assignment followed by an unauthorized move.

On start and re-entry, read the current trigger version, membership, assignment generation and column under the ticket lock. Test A→B→A before delayed dispatch, a move out of Do before pickup, and a trigger edit before settlement. For the opted-in workflow, enforce the delivery condition in the common mutations reached by ticket_move and ticket_transition before teardown can record Done. Test both routes.

### Before any implementing or reviewing session launches

1. Reserve a single writer durably at ticket level across computers, with the work and assignment generation, repository, branch, machine and an idempotent launch attempt. Persist intent before dispatch and reconcile its receipt. An ambiguous launch retains the reservation. Successor work waits until the old repository write authority is fenced and its last push reconciled. Leases alone cannot prevent a disconnected process writing to GitHub.
2. Require an enforceably read-only reviewer profile and a separate implementing identity. On the test repository prove that the reviewer cannot push and that the implementer cannot merge, enable auto-merge or enter the merge queue. Include host-side automation in setup inspection. Recheck these controls before issuing credentials.
3. Bind the PR using the authorized create operation and a host read of repository ID, PR number, expected branch, writer, base and head. Refuse an unrelated PR discovered in another worktree. Record each criterion version and tested head. A later head, changed criterion or changed base invalidates affected proof. Preserve the host's merge result and deployed artifact provenance separately for squash, rebase and queue merges.

Run isolated database races for same-owner reconnect, duplicate late delivery after reassignment, and takeover after an ambiguous push. Assert one writer, preserved ownership and no silent replay. These gates precede the first Testing handoff. [Current session guard](../../worker/src/run/ticket-work-coding-sessions.ts) · [Current PR observations](../../packages/executor-manage/src/ticket-work-session-observations.ts)

### Repository binding and upgrade

Use the existing project board-source configuration to identify an already connected GitHub repository where applicable. A native or non-GitHub board also needs a project-to-repository binding, independent of its ticket source. Confirm the immutable host repository ID, base, authorized installation and machine root in project setup. A BoardSource or its user's OAuth cannot grant a background installation access. Recheck installation scope on every host operation. [Board source authority](../standards/board-source-authority.md)

Add nullable versioned fields or relations for repository binding, assignment revision, policy version and trusted evidence. Migrate saved rules to legacy mode. Historical work and observations retain their provenance; leave new proofs unknown. Start assignment revision at a defined zero with no human authorization, then increment on a fresh authorized assignment. Never infer approval or an authenticated writer from old URLs or current assignee alone. Snapshot the effective target at admission; later changes to the board default affect new work. A live target change requires an authorized ticket action and fresh evaluation. For new-mode closure, teardown consumes the host-confirmed merge observation. Cover upgrade, restart and a legacy live ticket beside a newly admitted one.

## 3. Bind proof to the ticket and deliver to Testing

- [ ] Extend the existing session observations and ticket activity with criterion, result, source, repository, exact revision, environment, artifact or preview reference, digest where applicable and verification time. Separate CI status, hands-on observation, review, approval, merge and deployment. Unknown or stale evidence leaves the criterion open.
- [ ] Route implementation, builds and verification through an authorized Nessie Computer. Keep development on its scoped coding session. Use an available machine's reviewed capability for the required platform. Identify missing hardware or credentials explicitly. Keep receipts on the work record across restarts.
- [ ] Ask the reviewer to inspect the recorded PR, send concrete corrections to the implementer, and let the CTO compare evidence against the acceptance criteria. Expose the outcome through existing board/ticket surfaces and scoped notifications. A change to the head must invalidate affected evidence.
- [ ] Prove a tester can open the exact artifact from the ticket in a fresh session. Test inaccessible artifacts, stale preview revisions, missing recovery evidence and a new push after a successful build. Use a project-provided, tester-accessible HTTPS preview for the first slice. Check its revision from the running environment. A later downloadable artifact needs explicit agent publication and audience controls; ordinary ticket attachments currently require a human uploader. AppBuildBox integration can follow independently.

## 4. Maintain PRs and deliver for approval or merge

- [ ] Test CTO-led trigger setup and [the delivery checks](direct-pr-delivery.md#first-proof) on Forgejo and GitHub with T3's PR integration off. Cover failed CI, human and bot feedback, conflicts, closed and reopened PRs, a deleted source branch and missed events. Verify the ten-minute check stays silent on healthy work.
- [ ] Collect two independent adversarial verdicts for the same candidate. Verify the CTO can reject an unnecessary abstraction, request a focused repair and obtain fresh tester evidence. Account for cumulative spend and escalate unresolved blockers.
- [ ] Test [each merge choice](review-and-delivery.md#approval-and-delivery-authority) from the first PR. Exercise a policy change on queued work, required host checks, stale approval and independent human approval where required. Verify a blocked merge, a successful merge and the actual queue candidate where applicable.
- [ ] Exercise [team learning](team-learning.md#proof), including one revision, a final refusal and cross-team isolation.
- [ ] Deliver Final Approval only to an eligible approver. For Done on merge, require a trusted merge readback and notify the requester. For Done on deployment, require the intended environment revision and acceptance result. An approval request, green check or queued deployment cannot close the ticket by itself.

## 5. Prove the CTO can lead a project

- [ ] Give a freshly hired CTO one goal requiring two dependent tickets. It explains the order, writes observable criteria, and identifies which ticket can start. A board editor authorizes the first one in Do.
- [ ] Deliberately omit a relevant recovery check from an otherwise green change. The CTO must detect the gap, obtain evidence, hand off at Testing, explain why the next ticket can start and respect its authorization. Then have a board editor authorize B. Implement and hand it off on a revision containing A’s accepted change. A failed A blocks B’s handoff. For the pilot, record the predecessor link and required revision in the brief and have the CTO verify them. Unattended sequencing requires a durable dependency relation. Use the actual CTO conversation, Admin board and Nessie Computer, not a simulated success message.
- [ ] Disconnect the computer during work, reassign the ticket, then deliver the old result twice. Confirm one implementation, no mutation by the former owner, no completion credited to the new owner and one correctly scoped notification. Have one person hire, another own and grant the computer, and a third authorized editor assign. Revoke machine access before assignment and mid-ticket. Confirm dispatch is fenced in both cases.
- [ ] Capture ticket activity, actual revision and environment, PR/check links, machine outcome and evidence for each criterion. Distinguish source, focused tests, hosted checks, promotion and signed-in acceptance in the PR. Update product docs and translations for each user-facing increment.

Future work can add pre-authorized sequences of named tickets, optional hosted preview provisioning and richer review-depth selection. Each depends on the preceding authorization, recovery and evidence contracts. A project can use the core workflow with its own computers and repositories.
