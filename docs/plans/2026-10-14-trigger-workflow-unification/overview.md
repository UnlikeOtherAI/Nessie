# One trigger system, configurable workflows, optional agents

Status: proposal for an implementation decision, 14 October 2026. This audit
inspected Nessie at `933e0708e8c3b11719745731f4bafcfe5e0269a0`. Three
`gpt-6-luna` agents independently mapped activation sources, mail/provider
intake, and the existing workflow engine; the integration review reconciled
their findings against source. This is source evidence, not a production
inventory or a measured cost saving. No application code changed.

## Recommendation

Make every new assignment enter through a trigger and an executable workflow.
Make agent inference an explicit, optional step. Reuse Nessie's existing
`AgentTrigger`, delivery records, PostgreSQL queue, workflow runner, tool
authorization and run executor. Do not introduce another scheduler or engine.

The product model is **each trigger connected to an agent has a simple,
editable workflow**. Its default is “when this happens → run this agent”.
A person can insert deterministic steps before/after the agent or replace its
work with narrow actions. Different triggers on the same agent can have
different procedures, and multiple triggers can feed the same next steps.
Timers use the shared schedule-trigger machinery. They must not have to build a large automation graph
or ask an LLM to configure a basic connection.

**Clients intake is part of the foundation for every incoming message type.**
Email is a first workflow example, not the boundary of the architecture.
Every current Clients provider and every future supported message adapter
must publish the same typed incoming-message event after canonical storage.
Provider-specific reading, attachment, reply and approval rules remain intact.

The main gap is not missing triggers. It is that several product features own
their own admission and orchestration paths, and even some designed triggers
can only wake an agent. The workflow runner cannot yet express all the useful
deterministic actions or carry the authority those paths need.

Merely putting a trigger in front of every existing agent prompt would improve
traceability but would not save the orchestration cost. The work must move
fetching, filtering structural facts, grouping, waiting, routing, drafting
storage, approvals and delivery into typed actions. Models remain responsible
for meaning, judgment and composition.

## Table of Contents

- [Current activation map](activation-map.md): source chains, trigger bypasses,
  continuations, separate inference lanes and existing foundations.
- [Target and migration](target-and-migration.md): execution contract, email
  examples, ordered delivery, interception controls and acceptance criteria.
- [Timers and joining triggers](timers-and-joins.md): schedules, multiple
  inputs, any/all joins and reply-versus-timeout behavior.
- [Other procedures outside workflows](outside-workflows.md): the broader
  business-process inventory and the boundary with runtime infrastructure.
- [Monitor trigger](monitor-trigger.md): scheduled web-resource change
  detection, durable comparison and the same shared workflow/join destination.

## What the audit found

| Family | Today | Required change |
| --- | --- | --- |
| Ordinary manual, scheduled, interval, webhook and open-event triggers | Can target either an agent or a workflow installation. | Retain the trigger and delivery; represent direct agent targets as a simple workflow. |
| Chat, explicit to-do run, executor launch, product/global-agent handoff | Separate admission paths create or queue runs. | Publish a typed request and match a built-in trigger; preserve the explicit person's authority and response latency. |
| Hosted agent email | Durable receipt and processing claim, structural gates, Jev reply decision, then a main agent wake. | Expose that fixed procedure as a workflow with independent deterministic and model steps. |
| Shared Clients email, SMS/MMS, Facebook Messenger and Instagram DMs | Structural responder admission directly wakes the assigned agent. | Turn responder admission into a reusable action behind a configured event trigger/workflow. |
| Private connected Google, Microsoft and IMAP mail | Already emits arrival events to saved triggers; workflow delivery is explicitly refused. | Add owner-bound workflow authority and private source/output confinement before enabling this route. |
| Ticket, document and catalogued internal events | Designed triggers exist, but domain-specific fire paths start agents. | Preserve their work records, coalescing and authority while allowing workflow targets. |
| Goals, reminders, approvals, delegation returns and research completion | Dedicated continuations can create successor runs or resume checkpoints. | Route correlated signals to the already admitted workflow; retain the original assignment and budget. |
| Task Sets and inline helper loops | Task Sets run a separate durable inference processor; inline helper loops run inside a parent. | Connect Task Sets through their existing processor and receipts; account for nested model work under the calling step. |
| Web-resource Monitor (requested new trigger) | One-shot fetch/change-detect and dashboard polling exist; no generic URL Monitor trigger is shipped. | Use shared schedule claims for deterministic checks; a changed observation feeds the same workflow or join. |

Two concrete blockers affect the first useful workflows:

1. A trigger-started workflow uses an installation service actor. The current
   classifier requires a valid person/team attribution, so it fails on these
   runs. Authority must be explicitly granted and revalidated; selecting an
   arbitrary owner or fabricating a user context is not a solution.
2. Private mail explicitly rejects workflow targets at dispatch and retry.
   Those checks protect personal data. They must be replaced by equivalent
   owner-bound workflow admission, never simply removed.

The existing designer also cannot make arbitrary agent tools into workflow
actions. Its runtime has a restricted builtin registry. A new email action
must use the existing authorized domain service and effect receipts.

## First useful delivery

Start with canonical Clients message intake across supported providers, then
pilot a shared Clients email workflow that prepares a draft for human review.
The existing `prepareCommsEmailDraft` service already performs one bounded
composition call without tools or sending. A governed workflow action can
reuse that behavior after explicit unattended authority is implemented.
This offers a concrete comparison with launching a general agent loop.

The hosted agent inbox follows: its existing Jev gate already avoids main
agent runs for no-reply mail. Wrapping that gate alone is not a saving;
replacing avoidable agent work with typed actions is.

An initial workflow should be able to stop after structural admission without
calling a model, ask one bounded classifier question when meaning matters,
and call an agent only for the branch that requires composition or reasoning.
An ignored message, duplicate, historical import or folder-excluded message
must not start a generative agent. Existing background indexing has separate
accounting and is not falsely counted as free.

Extend the Clients workflow actions to each supported reply capability,
then migrate hosted inboxes, private connected-mail automation, the remaining
direct starts and specialized continuation/Task Set integration. Each source
cuts over only when its equivalent authority, recovery and user controls exist.

## Scope and dependencies

This proposal extends the approved
[first-class workflows plan](../2026-08-12-workflows-first-class.md), using the
implemented guarded sequence/classifier tree as the starting point. The user's
requirement for multiple triggers joining shared next steps adds bounded
convergence and correlated waits to that graph contract; the current absence
of joins is a gap to fix. It does not assume that plan's
future immutable version, approval, wait, connector or nested-workflow steps
already shipped. It preserves the ban on content keyword/regex intent routing.

The [run-liveness plan](../2026-10-12-run-liveness-and-ownership.md) owns queue
and run recovery. The [reliability/evaluation proposal](../2026-10-13-repository-improvements/reliable-workflows-and-evaluation.md)
owns shared measurement contracts. Reconcile their landing state before
implementation; do not duplicate their work. The
[internal-events standard](../../standards/internal-events.md),
[mail processing standard](../../standards/agent-email-processing.md) and
[connected mailbox contract](../../standards/connected-mailboxes.md) remain
authoritative for current behavior.

No external framework comparison, production database scan, provider call,
runtime test, browser test or deployment was performed for this audit. The
primary checkout's existing conflict was left untouched. Proposed event and
action names in the migration document are design vocabulary, not shipped API.
