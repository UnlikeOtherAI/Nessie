# From a project goal to a ticket someone can accept

[The CTO brief](CTO.md) covers discovery, research, agreement and project planning. This example shows how a team that chose board automation can handle the next step. The team may instead approve one ticket directly, stop at a plan or use a different existing rule.

## Before a ticket enters Do

In project chat the CTO turns a goal into a short brief. Name the first observable outcome, the relevant architectural decision, dependencies, and the smallest change that someone can use. Explain why ticket A unblocks ticket B. Ask the owner for a decision only when it changes the scope, authority or intended outcome. Keep the rationale in the project and the acceptance criteria on the ticket.

Give each important capability a short feature map using the existing product docs and focused checks. Record where the person starts, the action, expected result and one meaningful failure or recovery path. For a machine-only feature, use its supported interface and observable result. An example for ticket reassignment is “from the board, reassign an active ticket while its computer is offline, reconnect it, and confirm the former worker cannot advance the new owner's ticket.”

Lauren Tan described coding agents repeatedly importing Electron main-process code into the renderer. Her team made the boundary visible in the directory structure and checked dependencies. She also described mapping features so agents can find and exercise them. Apply both ideas: when a defect recurs, fix the immediate problem and propose a specific prevention measure. A broken Back action may justify extending the existing navigation lint. A wider refactor gets its own ticket. [Architecture example](https://www.youtube.com/watch?v=O_zcc6Xl12g&t=370s) · [Runtime verification and feature maps](https://www.youtube.com/watch?v=O_zcc6Xl12g&t=580s)

## Example start rule for a team using Do and assignment

1. The user sets the board's Do column by its stable ID, designates the CTO and chooses a handoff target. Project Manager can explain and configure the rule through the existing board doorway.
2. Both conditions must hold: the ticket is in Do and explicitly assigned to this agent. Moving first and assigning second, or assigning first and moving second, produces one start. Another agent's ticket stays with its owner. Interpret repeated deliveries against the current locked ticket.
3. Keep current board-editor authorization. A connected provider event may update evidence or wake admitted work only within its authority. This combined rule is for the shared catalogue recruit. Existing private workers keep their assignment-only start. For assignment-before-move, preserve a verifiable assignment authorization bound to this ticket, worker and assignment generation, then recheck it on the authorized move. A historical assignee ID by itself cannot grant access.
4. The CTO gives the T3 session the ticket, repository, scope, criteria, relevant team practices, architecture questions and delivery target. The session works in its own worktree and branch. It can open a draft for early feedback or meet the repository's prerequisites first. Verify the agreed merge restrictions before opening the PR.
5. For database, schema or wake changes, run real PostgreSQL tests and node scripts/lint-migrations.mjs in Builderella on the pushed revision before first review. The session builds the change, exercises it and calls independent read-only reviewers under the project rules. After three rounds the CTO decides on further focused review within the applicable hard limits and budget. The count alone never requires user approval. The tester checks the evidence against the criteria and exercises the exact candidate independently. The CTO resolves disputed findings, asks for specific repairs, moves the ticket from `In progress` to `Review` with its revision SHA and verification summary the moment the verified candidate is presented (moving it back to `In progress` if PR feedback or CI failures reopen repairs), and keeps the ticket current.
6. [Nessie reads the PR directly](direct-pr-delivery.md). The Delivery Manager routes failures, feedback and conflicts back to the same session. The CTO resolves engineering questions and asks the person about changes to product intent, host-level dependency installs or authority. A work hold stops further writes. On disconnect or quota exhaustion, reconcile the original operation and git state before retrying or switching to a comparable live provider plan or healthy machine. Before Done, check settlement receipts for the original, verified imports and transfer sources under the [settlement rules and exceptions](review-and-delivery.md). Keep unresolved tickets in Review and check again within an hour.

## What the person receives

| Target | Completion evidence | Who acts next |
| --- | --- | --- |
| Testing | A reachable preview, installable artifact or working test environment for the observed revision, acceptance steps, and the actual verification result. | Tester opens it from the ticket. A failed test goes back to the CTO with the observed result. |
| Final Approval | The current PR and revision, verified criteria, unresolved concerns, and the decision requested from a named eligible approver. | Approver accepts or requests changes. The handoff itself grants no permission to merge. |
| Done on merge | Only when the project and ticket have no live verification requirement. Repository policy satisfied and the host confirms the PR merged into the configured base. | CTO verifies settlement under the rules above, records the merge, notifies the requester and moves the ticket under current board authority. |
| Done after live verification | Nessie confirms the deployed SHA includes the merge. The Delivery Manager or Independent Tester records passing live Evals. | The CTO records evidence and checks settlement under the rules above before Done. A live failure goes back to In progress and wakes the original work. A missing target or Live-Blocked result keeps it open. |

When a dependency clears, explain which ticket is ready and why. Unattended admission of successive tickets would need a separate revocable authorization for a named set, an audit trail, dependency checks and a stop control. A project conversation or an agent-authored board move supplies no standing authorization today.

See [Live verification](../standards/live-verification.md) for settings and the separate post-deploy check.
