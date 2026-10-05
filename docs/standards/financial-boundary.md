# The drafts-only boundary — a confined agent prepares, it never moves money

Authoritative standard. [`AGENTS.md`](../../AGENTS.md) carries the one-line
invariant and points here; **this file is the rule**. The design it implements
is [the drafts-only boundary](../plans/2026-10-05-finance-agent/drafts-only-boundary.md)
chapter of the finance agent plan.

## What it forbids

- **A drafts-only run prepares; it never approves, pays, buys, files or sends
  money.** It never approves or authorises a ledger record; creates, changes or
  allocates a payment, transfer, payout or refund; places an order or buys;
  changes a payment method or bank details; sends an invoice or statement to a
  customer; or files a tax return. Reading is allowed, and so is creating or
  editing a record its own system holds as a draft.
- **It is decided in code, from structure.** A builtin's declared `category`
  and `moneyEffect`, an HTTP method, a connector tool's stored descriptor, a
  column — never what the model, a person or a document wrote. Nothing a
  person, an agent, a policy rule, an approval, a grant, a setting or a prompt
  says lifts it.

## Where it is recorded

- `agents.financial_boundary` (`FinancialBoundary`: `none` | `drafts_only`,
  default `none`), on the agent record as `financialBoundary`
  (`mapAgentRecord`), so every ordinary agent read carries it.
- `runs.financial_boundary`, **nullable**: null on a run nothing started,
  written on every run another run starts. A run's **effective** boundary is
  the stricter of its own column and its agent's, resolved once when its
  context loads (`resolveRunFinancialBoundary`) and carried on
  `RunContext.run.financialBoundary`. The stricter, not "the run's, else the
  agent's": a row written `none` before its agent was confined cannot lift the
  agent's. A null column — a replica from before the column never writes it —
  resolves to the agent's.
- `run_thread_pending_messages.financial_boundary` and
  `agent_mailbox_messages.financial_boundary`, nullable: the boundary a run
  would have been created with, when its start pends behind a busy thread or
  travels as a peer delegation's mail.

## Who writes it

- **One function writes the agent column:** `writeAgentFinancialBoundary`
  (`packages/team-admin/src/agent-financial-boundary.ts`). It can only write
  `drafts_only` over `none`. Asked for `none` on a confined agent it throws
  `FinancialBoundaryPermanentError` (`FINANCIAL_BOUNDARY_PERMANENT`); on an
  unconfined one there is nothing to write. The
  `agents_financial_boundary_one_way` trigger refuses the lowering update from
  any other source, raw SQL included.
- **`PUT /api/agents/:agentId/financial-boundary`**, body
  `{ "boundary": "drafts_only" }` (`SetAgentFinancialBoundaryBodySchema`), is
  authorised exactly as an edit of the agent: 404 `AGENT_NOT_FOUND` when the
  caller cannot reach it, then `assertAgentEditAuthority`, whose 403 codes
  include `SYSTEM_AGENT_IMMUTABLE` for a Nessie-managed agent. It is
  idempotent, answers the agent record, publishes `agent.updated` when the row
  changed and audits `agent.financial_boundary.set` (`success` when it changed,
  `denied` when it refused). It also names `{ "boundary": "none" }`, so turning
  the boundary off is answered `409 FINANCIAL_BOUNDARY_PERMANENT` by the
  writer, never a bare validation error.
- **A blueprint** sets `GlobalAgentBlueprint.financialBoundary`;
  `ensureGlobalAgent` writes `drafts_only` through the same writer at every
  boot. A blueprint without it writes nothing, so a later revision never
  lowers the row.
- **Nothing else accepts the key.** The generic update (`UpdateAgentBodySchema`)
  and the Designer's `agent_update` (`AgentUpdateInputSchema`) are strict, and
  `updateAgentRecord` writes named fields only. A clone or a new agent starts
  at the default.

## Inheritance

Every path that starts a run for another run writes
`stricterFinancialBoundary(parent's effective boundary, its own agent's)`, read
from the rows inside the starting transaction (`inheritedRunFinancialBoundary`,
`@nessie/db`) so an agent confined after its run began still binds what that
run starts. A drafts-only agent therefore cannot ask an unconfined agent to do
what it may not.

- A continuation: the API's resume core (an approval, a card, Continue) and
  the worker's automatic continuation; and a restart, which replays the same
  input.
- An assignment — specialist, temporary worker (`spawn_subtask`), outcome-job
  design or lead (`startDelegationRun`) — and the coordinator's continuation
  when its assignments return.
- An agent conversation an agent starts or sends into
  (`wakeConversationAgent`), and a hand-off to a global agent (`agent_handoff`
  → `deliverGlobalAgentBrief`).
- A peer delegation: the boundary rides on the mailbox message and is written
  on the run the mailbox starts.
- A start that pends behind a busy thread keeps its boundary on the pending
  row; the drain writes the strictest of its batch on the follow-up.
- A run answering its own agent's card takes the effective boundary of the run
  that posted the card, whose prepared call it may execute; it is resolved when
  the run's context loads and written on its row.
- `delegate` and `history_lookup` run inside the parent run and share its
  context.

A run a person, a trigger, a schedule, a reminder, an email or an event starts
has no parent run: its own agent's boundary applies.

## The confinement at tool dispatch

`refuseOutsideFinancialBoundary` (`worker/src/run/execute/financial-boundary-notice.ts`,
deciding through `financialBoundaryRefusal` in `financial-boundary.ts`) is the
first confinement at the head of `authorizeToolExecution`: before the registry
and grant gate, policy rules, standing consent, the structural approval gates
and approval creation. It runs on every call — a model's, a sub-agent's, a
prepared card button's, a resumed one — so a decided approval is decided
again. For a drafts-only run:

| Tool | Rule |
| --- | --- |
| Builtin, by `category` | An allow-list, `DRAFTS_ONLY_CATEGORY_DECISIONS`: `conversation`, `channels`, `knowledge`, `files`, `spreadsheets`, `web`, `browser`, `email-calendar`, `agent-mailbox`, `clients`, `social`, `calls`, `scheduling`, `todos`, `projects`, `agents`, `apps`, `dashboards`, `team`. `executors` and `workflows` are refused. A category added to `TOOL_CATEGORIES` does not compile until it is decided there; one missing at run time reads as refused. |
| Builtin declaring `moneyEffect: 'commit'` | Refused, whatever its category. |
| `http_fetch` | `GET`, its default, and `HEAD` only (`write_request`, naming the host). |
| Connector tool | Allowed when its stored descriptor says `annotations.readOnlyHint === true`, or its connector is first-party and its registry row's `metadata["works.nessie/effect"]` — the projected `Tool._meta` key — is `read` or `draft`. Anything else is refused. First-party is an instance-wide catalogue entry (`organizationId` null) whose `defaultTransportConfig.transport` is `first_party`; never a name. |
| A machine's tools, local programs, Kelpie, any other name | Refused. No executor toolset is built for a drafts-only run. |
| `tool_catalog` | Allowed: it only lists and loads. |
| Browser Cloud verbs | Allowed here. The browser's fence, payment tripwire and reviewer are specified in the plan and land separately; they ask `isDraftsOnlyRun`. |

- **A refusal is the `tool_denied` result** with reason `financial_boundary`
  and a message that names the boundary and says a person must do the step
  themselves. It is never an approval request and cannot become one.
- **The builtins it refuses are withheld** from the model's list
  (`resolveWithheldRunToolIds`). Connector tools stay listed, because each
  one's class is its own, and are refused when called.

## What cannot lift it

| Attempt | Why it fails |
| --- | --- |
| A policy `allow` rule at any scope | The confinement returns before rules are read. |
| The agent's `toolPolicy` or a `ToolGrant` | A grant exposes a tool; the confinement still refuses the call. |
| Standing consent | Read after the confinement. |
| An approval card pressed Allow | None is created, and a resumed call is authorised again; its proof is never spent. |
| The Designer, or the generic agent update | The key is not in their schemas. |
| Delegating to another agent | The child run inherits. |
| A prepared card button | Its call goes through the same authorisation, in a run that inherits the poster's boundary. |
| An environment variable or setting | None is read. |
| A person asking the agent in chat | The model's wish is not an input. |

## What a person sees

- **The agent's Access tab** names the boundary and says it cannot be turned
  off; only someone who may edit an agent Nessie does not manage is offered
  the switch.
- **One notice per run, reason and target.** A server-written assistant message
  carrying `metadata.boundaryNotice` (`BoundaryNoticeSchema`) and a plain-text
  twin for search, push and later turns — never model text. It is stamped for
  the person the run acts for (their `user` scope on the message's own basis,
  without widening the run's sink, so the agent's later replies keep their
  audience), and a run that acts for nobody posts none. Once-only is the
  messages table's `(thread_id, client_message_id)` uniqueness
  (`boundary-notice:<run>:<reason>:<sha256 of the target>`), so it holds across
  replicas and a crash-resumed run.
- **`target` is a host or a tool's human label**, printed verbatim: a
  builtin's `label`, a connector tool as `<title> (<app>)`, a request's host,
  and a name nobody offered as "an unlisted tool" — never an id or arguments.
- **Every refusal is audited** as `boundary.denied`, hash-chained, outcome
  `denied`, with `{ runId, agentId, layer, reason, target }`
  (`recordFinancialBoundaryRefusal`, which the browser layer calls with
  `layer: 'browser'`).

## Changing it

- A new tool category is decided in `DRAFTS_ONLY_CATEGORY_DECISIONS` in the
  same change (`financial-boundary.test.ts` fails otherwise).
- A builtin that can commit money declares `moneyEffect: 'commit'`; it is never
  inferred from a name.
- A new path that starts a run for another run writes the inherited boundary
  and is added to "Inheritance".
- A first-party connector's projection stores each tool's
  `_meta["works.nessie/effect"]` under the same key in its registry row's
  `metadata`.

### Cloud browser request fence

A drafts-only cloud browser installs a separate CDP Fetch attachment for every
owned target before it navigates. This attachment survives selection of another
tab. Browser-level auto-attachment on the session's own provider connection
pauses popup targets before their initial navigation; recursive page attachment
covers frames and workers. Page attachment alone does not cover popups. HTTPS
navigation, blocked accounting/bank/tax domains and payment API/checkout paths
are checked from URL structure; the model's page channel gains no commands.
Every verb rechecks the current origin. Signed-in click, type and commit-key
acts require an independent reviewer over bounded, scrubbed page facts, with no
conversation or field values. An absent reviewer or failed fence refuses.
Human control claims bypass request interception while the live claim lasts.
The host/path lists are incomplete and the browser layer reduces risk rather
than proving that an unknown shop cannot commit a payment.

The browser reviewer uses the independent `reviewer` utility purpose, receives
only bounded page facts, and records its inference usage in the owning run.
Only the exact `reads` answer permits the gesture; uncertainty, malformed
output or inference failure refuses it. The reviewer prompt in
`worker/src/run/execute/browser-boundary-reviewer.ts` was approved on
2026-10-05; further prompt edits require consultation with the owner.

Organisation administrators can add domains through the existing scoped-setting
API using `browser.draftsOnlyBlockedSites` at organisation scope. Its value is
an array of at most 200 lower-case domain names. The shared write service
rejects clearing, removing prior entries, and writing at team or personal scope;
there is no generic scoped-setting deletion route. Every intercepted request
reads current additions, so a live browser honors additions without reopening.

On 2026-10-05, the Minis real-Chromium regression first failed because a popup
reached the checkout fixture. After browser-level attachment was added, Turbo
`test:finance-browser --filter=@nessie/browser-cloud` exited 0 at `1eb42442c`: 131
passed, zero failed, seven live-Browserbase experiments skipped. The enabled
Chromium case blocked script, popup, iframe and redirect requests before the
fixture received them and allowed checkout under human control. This proves
local CDP behavior, not live Browserbase or an unknown provider payment path.
