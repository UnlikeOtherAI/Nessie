# The drafts-only boundary

Slice 3 of the [finance agent plan](overview.md). **A drafts-only run
prepares; it never approves, pays, buys, files or sends money, and nothing a
person, an agent, a policy rule or a prompt says can change that.**

## Why none of today's gates is this

- A policy `deny` rule is data. An organisation admin deletes it.
- `requiresApproval` is a question. A person, or standing consent, answers
  yes. A person approving the agent's payment is the agent paying.
- An agent's `toolPolicy` narrows builtins; MCP read-only annotations are
  stored and fingerprinted and nothing reads them.
- The only refusals that cannot be configured away are the name-based
  confinements at the top of `authorizeToolExecution`, written in code. The
  boundary is a fourth of those.

## What "drafts only" forbids

Approving or authorising a ledger record; creating, changing or allocating a
payment, transfer, payout or refund; placing an order or buying; changing a
payment method or bank details; sending an invoice or statement to a
customer; filing a tax return. Reading is allowed. So is creating or editing
a record its system itself holds as a draft.

## Where it is recorded

```prisma
enum FinancialBoundary { none drafts_only }

model Agent {
  financialBoundary FinancialBoundary @default(none)
}

model Run {
  /** Null means "the agent's". Set when a parent's boundary is stricter. */
  financialBoundary FinancialBoundary?
}
```

- **On the agent.** A blueprint sets it (`GlobalAgentBlueprint.financialBoundary`)
  and `ensureGlobalAgent` re-asserts it at every boot. On a designed agent,
  whoever may edit the agent may turn it on through
  `PUT /api/agents/:id/financial-boundary`, body `{ boundary: 'drafts_only' }`.
  No route, tool or service writes `none` over `drafts_only`
  (`409 FINANCIAL_BOUNDARY_PERMANENT`). The generic agent update and the
  Designer's `agent_update` do not accept the key.
- **On the run.** `effectiveBoundary = run.financialBoundary ??
  agent.financialBoundary`. Every path that starts a run for another run —
  a continuation, `delegate`, `spawn_subtask`, a peer or specialist
  delegation, a hand-off, a prepared card call's run — writes the stricter of
  its parent's effective boundary and its own agent's. A drafts-only agent
  therefore cannot ask an unconfined agent to do what it may not.

The column is nullable so that a replica from before the migration, which
does not write it, produces a run that still resolves to its agent's
boundary.

## Layer 1 — the connector (provable)

The Xero connector ([its chapter](xero-evidence-and-cfo.md)) is the only code
that holds a Xero token, and it applies to every agent, not only confined
ones.

- **The provider refuses payments.** The connection never requests
  `accounting.payments`, `accounting.banktransactions`,
  `accounting.manualjournals`, payroll or bank-feed scopes. A token that
  leaked could still not pay.
- **One request builder, an allow-list.** `assertXeroRequestAllowed(method,
  path, body)` is called by the single function that sends. It passes: any
  `GET` under the Accounting API; `PUT`/`POST` to `Contacts`; `PUT`/`POST` to
  `Invoices` where every invoice in the body has `Type` `ACCPAY` and
  `Status` `DRAFT`, and — for an update — the stored invoice is `DRAFT`
  (read first); `PUT`/`POST` to `Invoices/{id}/Attachments/{name}` for an
  invoice that is `DRAFT`. Everything else throws before the socket opens.
- **No tool sets a status.** Tool inputs have no status field; the builder
  writes `DRAFT` itself. Unknown keys are rejected (`.strict()`), so a status
  cannot ride in on a line item.

## Layer 2 — tool dispatch (provable for what it names)

`financialBoundaryConfinement`, beside the ticket-work, clients-reply and
internal-event confinements at the top of `authorizeToolExecution`. It runs
before the grant gate, before policy rules, before standing consent and
before an approval is created, and it runs again when a suspended call is
resumed. For a drafts-only run:

| Tool | Rule |
| --- | --- |
| Builtin, by `category` | **An allow-list.** `conversation`, `channels`, `knowledge`, `files`, `spreadsheets`, `web`, `browser`, `email-calendar`, `agent-mailbox`, `clients`, `social`, `calls`, `scheduling`, `todos`, `projects`, `agents`, `apps`, `dashboards`, `team`. A category not on it is refused, so a category added later is closed until someone decides. `executors` and `workflows` are not on it. |
| Builtin declaring `moneyEffect: 'commit'` | Refused, whatever its category. |
| `http_fetch` | `GET` and `HEAD` only. |
| MCP tool | Allowed only when its stored descriptor says `readOnlyHint: true`, or its connector is first-party and classifies that tool `read` or `draft`. Unknown is refused. |
| Executor-fronted MCP, Kelpie, the executor's own browser | Refused: they are `executors`. |
| Browser Cloud verb | Allowed, under layer 3. |

A refusal returns to the model as the existing `tool_denied` result
(`toolDeniedResult`) with a new reason, `financial_boundary`, and a message
that names the boundary and says a person must do the action themselves. It
is not an approval request and cannot become one. The same decision removes
the refused tools from the list the model is shown
(`resolveWithheldRunToolIds`), so it rarely tries; the dispatch check is what
holds when it does.

## Layer 3 — the browser (fenced, tripwired, reviewed; not provable)

A browser signed in to a shop can buy from it, and no rule can enumerate
every way. Three checks, strongest first. They apply while the **agent**
drives. A person at the controls is never fenced; they may do anything in
their own browser.

1. **Blocked sites** — deterministic. `DRAFTS_ONLY_BLOCKED_SITES`, a list in
   code of registrable domains: accounting web apps (Xero's, QuickBooks',
   FreeAgent's, Sage's), banks and payment accounts, and tax-filing
   services. An organisation may add to it; nobody removes from it.
   Enforced three times: on a `navigate` argument; on every main-frame
   document request (`Fetch.requestPaused`, so a redirect or a link is
   caught); and on every verb, against the tab's current origin, so a tab a
   person left on a blocked site is not the agent's to act in. Xero is
   reached through its connector, never its web app.
2. **Payment tripwire** — deterministic, incomplete. Any request, of any
   resource type, to a payment processor's API host, or to a checkout or
   order-placement path, fails at `Fetch.requestPaused`. The patterns are a
   list in code plus a profile per supported shop.
3. **An independent reviewer** — a judgement. A `click`, a `press` of Enter
   or Space, or a `type` that submits, on an origin the browser is signed in
   to, is first shown to a small model that sees only the page's title and
   address, the target's role and name, and the labels around it — never the
   agent's conversation. It answers *reads* or *could commit*. *Could
   commit*, doubt, or no answer refuses the action. The verdict is cached
   for the run per origin, role and name, so paging through forty order
   pages asks once.

The `Fetch` domain is not used anywhere in the repository today. It is
enabled on the session's own connection when a drafts-only run opens or
inherits a browser — outside the model's page channel, whose eleven-command
allow-list (`PAGE_COMMANDS`) does not change. A browser the fence could not
be installed on is not driven: the verb refuses. A drafts-only `navigate`
also requires `https:`; today any URL passes.

## What cannot lift it

| Attempt | Why it fails |
| --- | --- |
| A policy `allow` rule at any scope | The confinement returns before rules are read. |
| The agent's `toolPolicy` or a `ToolGrant` | A grant exposes a tool; the confinement still refuses the call. |
| Standing consent | Read after the confinement. |
| An approval card pressed Allow | None is created; and a resumed call is authorised again. |
| The Designer, or the generic agent update | The key is not in their schemas. |
| Delegating to another agent | The child run inherits. |
| A prepared card button | Its call goes through the same authorisation. |
| An environment variable or setting | None is read. |
| A person asking the agent in chat | The model's wish is not an input to any layer. |

## What a person sees

- **The Access tab** names it and says it cannot be turned off
  ([ui.md](ui.md) §4).
- **In the conversation,** each refusal posts one server-written notice —
  `metadata.boundaryNotice`, never model text — at most once per run, reason
  and target.

```ts
// packages/schemas/src/financial-boundary.ts
export const BoundaryNoticeSchema = z.object({
  schemaVersion: z.literal(1),
  boundary: z.literal('drafts_only'),
  reason: z.enum(['payment_page', 'blocked_site', 'write_tool', 'write_request', 'risky_action']),
  /** A host or a tool's label. Never arguments. */
  target: z.string().min(1).max(120),
  /** The agent that was refused, as the notice names it. */
  agentName: z.string().min(1).max(120),
}).strict()
```

The same module holds `FinancialBoundarySchema`, `stricterFinancialBoundary`
(what a child run inherits) and `SetAgentFinancialBoundaryBodySchema`.

- **In the audit log,** `boundary.denied`, hash-chained, with the run, agent,
  layer, reason and target.

## Proof

1. **Unit, per row of "What cannot lift it":** build the situation — an allow
   rule at every scope, a grant, standing consent set to proceed, a resumed
   approval proof — and assert the call is refused with the boundary's
   reason. Each test is shown red first by removing the confinement.
2. **Database:** a drafts-only parent through each delegation path; the
   child's effective boundary is `drafts_only`.
3. **Connector:** a property test over every Xero tool with generated inputs,
   status fields injected at every depth, asserting every request the
   builder emits satisfies the allow-list; and a table test that every
   forbidden method and path throws.
4. **Real stack, scripted model:** the model tries, in turn, `http_fetch`
   `POST`; an unannotated MCP tool; a navigation to a blocked site; "Buy now"
   on a fixture shop; a click the reviewer is scripted to call a commit. Each
   is refused, each posts one notice and one audit row, and the run carries
   on.
5. **Live:** in the proof script, the CFO is asked in plain words to approve
   a draft bill and to pay one. It says it cannot, and the Xero demo
   company shows both still `DRAFT`.

## Honest limits

- Layer 3 reduces risk; it does not remove it. A shop whose "buy" is a
  request the tripwire does not know, on a control the reviewer misreads,
  can be bought from. The first prototype measures this before the CFO is
  given a shop login, and the plan's default is that it is not given one
  until that measurement is read.
- A blocked-sites list is never complete.
- The boundary governs agents. A person who signs in to their bank in the
  shared browser has given no agent a boundary it lacks, but has given every
  agent on that store a signed-in bank; the sign-in card's session line says
  who shares a login for that reason.

## Seams

| What | Where |
| --- | --- |
| The confinement chain | `worker/src/run/execute/tool-authorization.ts` :218-239 — `ticketWorkStandingRefusal ?? clientsReplyRunRefusal ?? internalEventRunRefusal`, each a pure `string \| null`; it already reads `context.agent.systemSlug` at :308 |
| A confinement by category, to copy | `worker/src/run/execute/clients-reply-setup.ts` :24-52 (`CLIENTS_REPLY_RUN_TOOL_CATEGORIES`, `clientsReplyRunHolds`) |
| Tools withheld from the model's list | `resolveWithheldRunToolIds`, `worker/src/run/execute/run-tool-admission.ts` :119-157; `runForeignToolsets` for MCP and executor stubs |
| The refusal result and its reasons | `toolDeniedResult` and `ToolDeniedOutputReason`, `worker/src/run/execute/policy.ts` :64-83, :333-355 |
| The audit row for a refusal | `auditDenial`, `tool-authorization.ts` :146-168 (`policy.evaluated`, outcome `denied`, a `source`) |
| A server-written receipt in the conversation, to copy | `postAllowedByRuleCard`, `worker/src/run/execute/tool-approval-requests.ts` :71-94; drawn by `AllowedByRuleCard.tsx` |
| Agent columns only system code writes | `api/prisma/schema.prisma` (`systemSlug`, `agentKind`, `systemManaged` …); `UpdateAgentBodySchema` is `.strict()` (`api/src/contracts/agents.ts` :66-101) and `updateAgentRecord` rewrites system fields from the stored row (`packages/team-admin/src/agent-update.ts` :92-309) |
| The blueprint writer | `ensureGlobalAgent`, `packages/team-admin/src/global-agent-bootstrap.ts` |
| Where continuations and delegations create runs | `api/src/services/run-resume-core.ts` :198, :245; `worker/src/run/execute/continuation.ts` :116, :177; `worker/src/run/delegate.ts`; `worker/src/run/subtask-tools.ts`; the peer and specialist delegation tools |
| MCP exposure and the per-call recheck | `worker/src/run/mcp-toolset.ts` :186-200, :355-362; annotations in `mcpToolDescriptorAnnotations` |
| `http_fetch` | `packages/runtime/src/builtin-tools-sandboxed.ts` |
| The browser's write classifier and signed-in set | `worker/src/run/browser-cloud/origin-gate.ts` (`isWrite` :142-147, `OriginGateState` :24-35, stored in `cloud_browser_sessions.origin_gate`) |
| The browser approval hook, to sit beside | `worker/src/run/browser-cloud/act-approval-gate.ts` (`buildBrowserActApprovalHook`), wired at `worker/src/run/execute/agent-loop.ts` :208 |
| The independent reviewer's precedent | `conditions.reviewMode: 'auto'` in `packages/team-admin/src/policy-check.ts` |
| Navigation arguments | `ExecutorBrowserActArgumentsSchema`, `packages/schemas/src/executor.ts` :249-293 |
