# Implementation sequence and acceptance

Deliver this plan first. Runtime changes follow in separate reviewable increments. The first customer journey starts at the Admin agents catalogue and ends with a tester opening the revision their ticket describes. The implementation trial and its active production checks remain with their existing owner. [Baseline and evidence limit](baseline.md)

## 1. Offer the CTO on the official shelf

- [ ] Inspect the current published template and the shipped [recruit registry](../../packages/team-admin/src/recruits/registry.ts) and [offer resolver](../../packages/team-admin/src/recruits/offered.ts). Preserve an existing published override. Use one stable CTO recruit key and the established recruit/package, hire and first-conversation paths. Do not identify a CTO by display name.
- [ ] Supply the first-party work-team offer for anyone entitled to hire in Admin. Follow existing interface and audience rules. Ship the engineering method inside the built-in package with no required published skill, following Advertising Agent. Include setup documents. Keep customer configuration and machine access out of the package. Support a fresh installation without any seed team, private CTO or platform operator creating a listing by hand.
- [ ] From the actual Agent Store, hire in two unrelated work teams. Check independent ownership, ordinary team editing, feature discovery and setup, first-run admission on an empty installation without published skills, and missing-grant recovery. Editing one hire cannot alter the template or another hire. Respect existing installed customizations when the offered version changes. [Recruit contract](../standards/nessie-recruits.md) · [Package and setup](../standards/agent-templates.md)

Register the wire key and registry entry together and test parity. Supply the stock portrait, least-privilege tool categories, translated shelf name and summary, and product docs. Concurrent hires in the same team return one accessible agent or the existing access refusal. A hand-made agent named CTO produces the existing name conflict without taking it over. Exercise deletion and rehire.

### First conversation and setup ownership

Keep the existing setup-step vocabulary. Use the existing project-channel row and INSTALL.md and IMPORT.md to direct the hirer to the other prerequisites. Test an ordinary member hiring without a computer or admin rights. Every unmet prerequisite names who can resolve it and where.

| Prerequisite | Person and doorway |
| --- | --- |
| Channel and board tools | Bind the CTO to a project channel. The agent owner or organisation admin grants lists access on the agent. |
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

## 3. Bind proof to the ticket and deliver to Testing

- [ ] Extend the existing session observations and ticket activity with criterion, result, source, repository, exact revision, environment, artifact or preview reference, digest where applicable and verification time. Separate CI status, hands-on observation, review, approval, merge and deployment. Unknown or stale evidence leaves the criterion open.
- [ ] Route implementation, builds and verification through an authorized Nessie Computer. Keep development on its scoped coding session. Use an available machine's reviewed capability for the required platform. Identify missing hardware or credentials explicitly. Keep receipts on the work record across restarts.
- [ ] Ask the reviewer to inspect the recorded PR, send concrete corrections to the implementer, and let the CTO compare evidence against the acceptance criteria. Expose the outcome through existing board/ticket surfaces and scoped notifications. A change to the head must invalidate affected evidence.
- [ ] Prove a tester can open the exact artifact from the ticket in a fresh session. Test inaccessible artifacts, stale preview revisions, missing recovery evidence and a new push after a successful build. Offer an existing preview or a build artifact first. AppBuildBox integration can follow independently.

## 4. Maintain PRs and deliver for approval or merge

- [ ] Add repository-scoped host events and reconciliation to the ticket lifecycle. Cover failing CI, human and approved bot feedback, unannounced base-branch conflicts, closed/reopened PRs and a deleted source branch. Reuse the current session wake, deduplication, reminders and accounting. Preserve holds and ownership across restarts.
- [ ] Implement validated, ranked findings, optional deeper review, read-only enforcement, bounded repair and re-review, per-ticket cumulative spending and an explicit escalation. Add on-demand review and authorized adoption of existing human-authored PRs once ownership can be verified.
- [ ] Implement protected-base policy, independent human approval, stale-approval invalidation and required repository checks. Exercise a real GitHub test repository with branch protection and the configured merge method. Test a blocked merge, a successful merge, and a synthetic merge-queue candidate where applicable.
- [ ] Deliver Final Approval only to an eligible approver. For Done on merge, require a trusted merge readback and notify the requester. For Done on deployment, require the intended environment revision and acceptance result. An approval request, green check or queued deployment cannot close the ticket by itself.

## 5. Prove the CTO can lead a project

- [ ] Give a freshly hired CTO one goal requiring two dependent tickets. It explains the order, writes observable criteria, and identifies which ticket can start. A board editor authorizes the first one in Do.
- [ ] Deliberately omit a relevant recovery check from an otherwise green change. The CTO must detect the gap, obtain evidence, hand off at Testing, explain why the next ticket can start and respect its authorization. Then have a board editor authorize B. Implement and hand it off on a revision containing A’s accepted change. A failed A blocks B’s handoff. For the pilot, record the predecessor link and required revision in the brief and have the CTO verify them. Unattended sequencing requires a durable dependency relation. Use the actual CTO conversation, Admin board and Nessie Computer, not a simulated success message.
- [ ] Disconnect the computer during work, reassign the ticket, then deliver the old result twice. Confirm one implementation, no mutation by the former owner, no completion credited to the new owner and one correctly scoped notification. Revoke a machine grant and verify subsequent commands fail.
- [ ] Capture ticket activity, actual revision and environment, PR/check links, machine outcome and evidence for each criterion. Distinguish source, focused tests, hosted checks, promotion and signed-in acceptance in the PR. Update product docs and translations for each user-facing increment.

Future work can add pre-authorized sequences of named tickets, optional hosted preview provisioning and richer review-depth selection. Each depends on the preceding authorization, recovery and evidence contracts. A project can use the core workflow with its own computers and repositories.
