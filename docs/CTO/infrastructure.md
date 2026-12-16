# What needs building for the CTO

The [CTO brief](CTO.md) describes the intended experience. The six source reviews covered Nessie `1dbcf69b86` on Maxis on 15 December 2026. The follow-up below covers `97f6830ca5`. The acceptance cases still need to be run in the product.

**Start with one conversation that survives an interruption.** A person chooses whether to discuss their existing idea or ask for alternatives. They leave, receive one message, return to the same discussion, agree a design, and open the result from Project Docs. They should be able to do all of this before connecting a computer.

## 1. Make the guidebook reachable

**Reuse.** A test team can configure a shared agent. The [recruit registry](../../packages/team-admin/src/recruits/registry.ts) already supports an always-read skill, and [run admission](../../worker/src/run/execute/run-skill-admission.ts) checks published versions. Use a short index for the first conversation and skill selection. Publish optional pages for research, architecture, planning, tooling, model choice and delivery. Require only pages essential to every hire. Missing optional guidance should affect only that task.

**Build.** Add a stable work-team recruit key, registry entry and [translated Agent Store row](../../admin/src/components/features/agent-store/AgentStoreProvided.tsx). Carry install and after-import guidance through the [built-in mapper](../../packages/team-admin/src/agent-templates/built-in.ts) so the [first conversation](../../admin/src/components/features/recruits/useFirstAgentConversation.ts) opens on hire. The [hire service](../../packages/team-admin/src/recruits/hire.ts) refuses a custom agent with the same name. Let the person choose an eligible existing CTO or a different name. Preserve the existing agent and its settings.

The [setup reader](../../packages/team-admin/src/recruits/setup.ts) finds a project channel. Add a way to return to the specific proposal and selected project. Transfer only an authorised reference when moving from a private chat into a shared room. Recheck access and the [project operator requirements](../../worker/src/run/project-operator-admission.ts) when the person returns. An agent can advise while a protected action waits for its owner.

**Prove it.** Hire twice in one team and once in another. Check that the teams have independent agents. Withdraw a required guide, restore it, then remove an optional module. Ask a vague question and a fully specified one. Only the first should prompt the choice of approach. Revoke board access before resuming in the project and confirm no private message or unauthorised edit crosses over.

## 2. Return the research and save the decision

**Reuse.** [Web research](../../worker/src/run/web-gathering-catalog.ts) can check current primary sources. Use [durable subtasks](../../worker/src/run/subtask-tools.ts) for a long investigation. The [return path](../../worker/src/run/delegation/return.ts) already resumes the original thread. Eligible [voice conversations](../../api/src/services/voice/voice-agent-target.ts) can carry recent messages and save a [transcript and summary](../../api/src/services/voice/voice-transcript-batches.ts). Dictation only enters text. [Compose](../../worker/src/run/pa-tools/knowledge-compose.ts) and [edit](../../worker/src/run/pa-tools/knowledge-edit.ts) can maintain a versioned page in [Project Docs](../../admin/src/pages/project/ProjectDocsTab.tsx).

**Built for the pilot.** A shared agent with `delegationMode: none` can use `spawn_subtask` when its tools allow it. The assignment keeps its brief, selected inference, requester, source restrictions and original conversation. The coordinator receives the findings as evidence and is asked for a short recommendation with sources and gaps. Its [return](../../worker/src/run/delegation/conversation-return.ts) stays non-interactive. A scheduled wake or `check_back_in` has no research return address of its own.

The original question keeps the same return address through capability extensions, Pause and Continue, and automatic budget continuations. A pause saves the Continue control. After progress, a budget handover waits for outstanding subtasks or schedules the next run itself. If the slot stays busy through the last retry or checkpoint evidence becomes unavailable, the authorised requester gets a recovery notice. Neither publishes partial research or sends a push. Stop takes precedence over an answer that has yet to commit. The final reply and its [requester notification](../../worker/src/run/execute/reply-push.ts) commit together. Muting affects delivery to devices only. Restricted returns use a generic preview.

A failure, cancellation or missing grant can leave a single recovery notice in place of the answer. Losing a source stops the return with a retry instruction for the authorised requester. Losing the conversation suppresses both the notice and the answer. The returning coordinator can retry an authority outage for up to ten queue claims. Exhausting retries closes the run and its outstanding assignments. If that final write fails, the [recovery sweep](../../worker/src/run/delegation/return-recovery.ts) waits for the job and executor to expire, then closes the run. If the last handover fails to publish its notice, the sweep waits until no job or successor owns that checkpoint and retries the notice. Recovery checks the sources carried over from earlier runs as well. Settlement retires unused notes. A new chat reply starts independently, even when the same person asks again.

Recent, readable replies enter a call in conversation order. The in-call history tool returns up to 20 visible matches, including replies, from up to 960 recent rows. An interrupted call with saved speech leaves a partial record in that conversation. A late final batch updates the same record and replaces its transcript, including when an older server marked the partial record complete. A lost database acknowledgement cannot discard a committed transcript file. [Recovery](../../api/src/services/voice/voice-transcript-recovery.ts) rechecks the caller’s access and finishes an expired claim without another model call. Shared-agent voice handoffs can read sources. They cannot post search cards or act on spoken agreement.

**Still to prove.** Exercise a real call and review the citations with the pilot agent on its configured model. For a project decision, confirm the proposal and page in writing. Recheck destination, source disclosure and base version at write time, reconcile concurrent edits and retain human review for shared publication. The pilot does not automatically save a proposal or start work.

## 3. Turn the design into work

**Reuse.** In a bound project conversation, a [granted shared agent](../../worker/src/run/execute/run-tool-admission.ts) can list and read tickets, [edit existing work](../../packages/team-admin/src/project-task-update.ts), update Checklist and Evals and place a child under a same-board epic. Follow [project management guidance](../platform-skills/project-management/SKILL.md) selectively. Assignment and column changes can start work, so leave them alone during refinement. A read-only mirror can reject an edit. Show the proposed change where the person can act.

Start with existing release dates, calendar events and documents. Link the decision and blockers in the ticket. Use the team's [iterations](../../api/src/routes/iterations.ts) where applicable. A deadline, a sprint and permission to release are separate decisions.

**Build.** Bring project-scoped ticket search by key or text and [linking an existing document](../../api/src/mcp/tools/task-document-links.ts) into the shared CTO's tools. Paired MCP already exposes these operations under its own permissions. Enforce project membership and the source and destination checks again in chat. A separate dependency record becomes necessary when Nessie needs to decide automatically that a predecessor is complete. Bind acceptance evidence to the agreed criteria and tested revision before using it to advance work. An editable Eval tick alone cannot prove a result.

**Prove it.** Ask for a technical refinement by ticket key. Keep the original ticket, unrelated criteria, column and assignee. Return after a decision changes and find its latest version. Refuse a restricted attachment. Give the CTO a slipping milestone and ask what to defer. Repeat without a release date and expect an order without an invented deadline.

## 4. Make a model choice that can actually run

**Delivered in C1.** [Read-only T3 readiness](../standards/dev-section.md#read-only-t3-planning)
lets only the connection owner read the report in setup. Ticket runs cannot read it.
Plan with the granted CTO in a joined project room or your DM. Compare the
twice-weekly findings with listed models, effort controls, favourites, a requested
T3 project default and quota per machine and provider. Setup cannot launch.
C2 revalidates against fresh T3 reads inside `dev_thread_start` before dispatch.
Setup preflight reports `catalogMatch` for the exact environment, T3 project and selection.
`no_reported_constraint` leaves authentication unknown. `no_adapter` concerns
child tasks. `t3ProjectAdmission` remains `unknown_until_launch`. The configured
choices in `recordedLaunches` cannot confirm which model ran. Keep native
choices in `coding_session_list`.

**Reuse.** An authorised person can set up [scheduled work](../../worker/src/run/schedule-tools.ts) with two weekdays and a time zone in conversation. Reuse that recurring task for public release research. A [ticket run](../../worker/src/run/execute/ticket-work-setup.ts) cannot create it. Keep the dated finding separate from live machine eligibility.

| What the CTO can learn | What this proves |
| --- | --- |
| Official release notes and model documentation | A provider announced a model, its intended use and the terms it publishes. |
| [Personal subscription adapters](../../packages/model-subscriptions/src/adapters.ts) for Kimi and GLM | An eligible owner can fund agent inference through supported subscriptions. This alone grants no coding-session access. |
| [Computer quota data](../../packages/executor-manage/src/executor-monitor.ts) | Some owners can inspect remaining allowance. The same account on two machines still has one allowance. An unknown allowance stays unknown. |
| [Native coding-session list and start](../../worker/src/run/ticket-work-coding-sessions.ts) | A granted Claude Code or Codex connection can offer model and effort choices and record a reason. Local profile selection respects owner policy. An explicit or default Fable selection is refused for the writer. |
| [Dev T3 launch](../../packages/mcp-manage/src/dev-t3-client.ts) | Sends the project, exact selection, isolated worktree and receipt ID. A started run supplies separate model evidence. Current T3 reports no run effort. |

**C2.** Dev dispatch records the exact provider choice, [reason](../../worker/src/run/ticket-coding-model-guidance.ts) and configured selection separately from started-run evidence. Live verification remains open. Verify each provider independently, including Gemini. Compare similar completed work by time to acceptance, retries, measured cost and defects found in review.

**Prove it.** Run the twice-weekly check across a restart. A model missing from a short or incomplete list remains unconfirmed. Refuse that selection until verified. C2 may add a targeted search. C1 sends neither search nor refresh. Give the CTO two Codex and two Claude accounts with different grants and a duplicate login on another machine. Do not double-count capacity or leak the account owner. Compare a translation edit with an equally small permission change. Confirm a revoked choice is refused, an explicit user choice is honoured and a lost launch receipt never creates a second session.

## 5. Execution and recovery in T3

**C2 implementation.** [Ticket writers](../standards/ticket-writers.md) reserve one implementation across
T3 and native starts. The ticket and Dev Work show the same writer. The worker can publish the verified
branch through Forgejo or GitHub with a configured publisher and request a separate review pinned
to the head. Stock Nessie Computer relays the T3 launch. Withdrawal blocks writes through Nessie,
interrupts the turn and archives its thread. Nessie waits for an archived, inactive thread.
OS-level Git credential revocation on a person's own Computer is outside the stock Computer contract.
The isolated tests cover this flow. The live evaluation below remains outstanding.
The external T3 launch creates a top-level thread. A parent ID is recorded only when T3 supplies one.

**Reuse.** [Dev](../standards/dev-section.md) discovers connected environments and can start, read, wait, send to and interrupt a [ticket-linked thread](../../worker/src/run/dev-thread-tools.ts). The [authority check](../../worker/src/run/dev-thread-authority.ts) requires live ticket work and the right Accounts grant for an ordinary shared CTO. A person still signs in and answers protected prompts in T3. The [existing ticket start](../../api/src/routes/ticket-work.ts) checks assignment and board rules. A design discussion confers no launch permission.

**Build.** Tie each authorised start to the selected project and repository, workspace, role, current assignment and work generation. Keep one active writer across native and T3 work for that change. Reuse the original request identifier after an ambiguous launch. Reconcile the thread before failover. Carry questions, interruptions and results into the [durable ticket wake path](../../worker/src/control/ticket-work-session-wake.ts) once. Let the CTO answer ordinary engineering questions and route protected decisions to the person who can act.

**Specialist turns.** The [coordinated writer](../standards/ticket-writers.md#coordinated-specialist-turns)
keeps the Nessie CTO work assignment as the coordinator and the reserved T3
thread as the developer. A saved design specialist supplies HTML for UI work.
Architect and tester guidance can finish in either order and reaches the writer
in the agreed order after the CTO releases it. Questions, decisions and turn
outcomes use the same worker sweep and ticket wake after a restart. The sweep
classifies questions independently before the CTO can answer. An interrupted
writer retains its reservation until the sweep can account for an in-flight
send. A released writer's queue belongs to that reservation, so a replacement
can use the same ticket generation.

Extend the [delivery gate](../../worker/src/run/ticket-work-delivery.ts) to combine scoped session evidence with independent reads from the repository host. A thread role alone cannot make a reviewer read-only. A URL in tool output cannot prove a merge. Keep Testing, approval, merge and deployment distinct. Nessie's [Forgejo queue](../standards/forgejo.md) needs its own candidate and production receipts. The [native pilot](factory-contract.md) documents failure drills to apply to equivalent T3 actions.

**Prove it.** Launch from a live granted T3 environment and observe the same thread in Dev and T3. Lose the response, restart and recover exactly one writer. Revoke the grant, then replay an old result. Check that a reviewer can report a broken recovery path on a green PR without writing to it. Push a fix and verify that the old approval and checks cannot satisfy the new head.

## 6. See and investigate Builderella work

**Update at `97f6830ca5`.** [Dev Builds](../testing/builderella-builds.md) now covers the configured reader, investigation, MCP reads and confirmed stops. The original audit below describes the earlier baseline. Reuse the monitor for project delivery. Verify the project grants and the connection between a build, a ticket and its revision before relying on it for unattended decisions.

**Reuse.** An owner can already expose a reviewed [local MCP server](../standards/executor-local-mcp.md) in a compatible machine-bound run. That requires its own permission. A missing report means the installation is unknown. A working CLI, a reachable controller and an enrolled worker are three different facts. The [Nessie monitor](../../api/src/routes/executor-monitor.ts) samples host activity. The [Dev build setting](../../packages/executor-manage/src/dev-machine-state.ts) describes when the computer may accept work. Neither measures resources reserved by Builderella.

In read-only checks on Maxis, Builderella returned nine enrolled workers and a quiet-output finding. That observation says nothing about how many a particular Nessie team may see. The [Builderella MCP catalogue](https://github.com/UnlikeOtherAI/builderella/blob/091ecd0df3e36d98d67c3b5adc6901a312f5a98b/crates/bella-mcp/src/tools/mod.rs) exposes fleet capacity, findings and individual job checks. Findings omit healthy jobs. The [CLI](https://github.com/UnlikeOtherAI/builderella/blob/091ecd0df3e36d98d67c3b5adc6901a312f5a98b/docs/cli.md) can list all active jobs with attempt start times and reservations. Use the controller's current measurements of available capacity. Reservations and host utilisation answer different questions.

**Build.** Project the authorised data into Dev and MCP through the same narrow interface. Bind a controller and stable worker ID to the correct Nessie Computer. Verify visibility for the selected team, computer and build project before returning rows or totals. Keep controller credentials, command lines, environment and unrestricted logs out of the agent context. A matching host name grants nothing. Show queue time separately from the current attempt, timestamp observations and keep stale data out of live availability.

Support a deliberate stop and a separate request to investigate. Validate the current attempt and caller's authority for the job. For shared work, distinguish releasing one consumer from stopping everyone's build. Track cancellation, cleanup and reservation release separately. Pausing Dev or ending an MCP wait cannot confirm a stopped build. Let the agent [check back](../../packages/runtime/src/builtin-schedule-tools.ts) on a known job. For unattended follow-up, persist the job, snapshot, work generation and consumer reference. Reconcile after reconnect and wake the existing ticket once per meaningful transition.

**Revision evidence.** Dev Work and Builds show deployment-bound job receipts,
including finished attempts. Apply the [setup and recovery guide](../testing/builderella-builds.md#ticket-revision-bindings-and-trusted-checks)
for an independently verified export, frozen check and live PR head. Operator
submission and source attestation are required with the current controller.
The build sweep can wake the original work after a result or release.

**Prove it.** Render two five-hour builds with different last-output times. Ask an agent about the quiet one and check that neither stops. With two consumers, release one and confirm the other continues. Exercise a permitted cancellation on disposable work, observe cleanup and confirm that resources return. Replay old events after a restart. Repeat from another team and a machine with the same name but a different ID. Neither may reveal the build or act on it.

## 7. Connect PR feedback and team learning

**Build on triggers.** The [GitHub board hook](../../packages/board-source-github/src/adapter.ts) covers issues, comments and labels. The [PR reader](../../worker/src/run/ticket-work-github-read.ts) and [merge polling](../../worker/src/control/ticket-work-merge-sync.ts) depend on an active GitHub board source. Preserve those paths for existing work. Add [direct repository delivery](direct-pr-delivery.md) through the existing trigger lifecycle, independent of board import. Start with Forgejo and repeat on GitHub. Give the CTO a scoped way to configure a sender on a granted Computer, verify a delivery and recover an interrupted setup.

**Build on memory.** Add [agent nominations and Jev review](team-learning.md) before sharing a practice across projects. Validate the team boundary separately from repository access. A shared lesson cannot change project policy.

## Order of work

1. **First conversation.** Test the guidebook on an existing shared test agent while the recruit and return path are built. Make research, voice or text discussion, one saved decision and a link back work together.
2. **First plan.** Refine an existing ticket from that decision. Preserve user edits and respect any release date. Add the twice-weekly research task through the authorised conversation. Keep all of this usable with no development machine.
3. **First development task.** Prove the CTO can connect a repository from chat. Verify one authorised T3 start, the actual model used, one Builderella job, direct PR feedback and recovery from a lost response. Exercise stop separately.
4. **First handoff.** Exercise the project's chosen merge setting from its first ticket. Verify both reviews, tester evidence and the Delivery Manager's quiet and intervention paths. Reuse a lesson on a second project in the team and confirm it stays inside that team.
