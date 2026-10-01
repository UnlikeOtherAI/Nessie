# Identity and forwarding — who a call acts for, and what comes back

Requirements 4 and 5. Decisions D6, D10, D11, D12 of the [overview](overview.md).

## The person a call acts for

Every DeepCRM call acts for exactly one person in one UOA team, and DeepCRM
applies that person's role and record visibility. Nessie holds exactly one
proof per run — `actionContext.uoaIdentity`, the UOA session or captured
launch-origin identity — so the person is the one that proof belongs to, and
the run's `effectiveUserId` must be that same person. One predicate,
`resolveDeepCrmPerson` in `packages/runtime/src/deepcrm-mcp-identity.ts`,
answers it for run setup (which decides whether DeepCRM tools are offered at
all) and for every dispatch (which signs):

```ts
export type DeepCrmPerson = {
  userId: string
  identity: { subject: string; tokenVersion: number; organizationId: string; teamId: string }
}

export type DeepCrmPersonRefusal =
  | 'no_person'          // agent actor with no captured origin: ticket work, document review, event/webhook fire
  | 'person_mismatch'    // effectiveUserId names someone other than the identity's owner (a PA presence)
  | 'not_signed_in'      // no uoaIdentity, or tokenVersion null (a local/no-IdP install, or a legacy session)
  | 'wrong_team'         // the identity's active org/team is not the connector team's externalOrgId/externalTeamId

export const resolveDeepCrmPerson = (
  actorContext: AuthorizedActionContext,
  team: { externalOrgId: string; externalTeamId: string },
): { person: DeepCrmPerson } | { refusal: DeepCrmPersonRefusal }
```

Rules, in order:

1. `identity = actionContext.uoaIdentity`; absent, or `tokenVersion === null`,
   or `organizationId`/`teamId` null → `not_signed_in`.
2. `actor.actorType === 'user'`: the person is `actor.actorId`; if
   `effectiveUserId` is set and differs → `person_mismatch`.
3. `actor.actorType === 'agent'`: the person is `effectiveUserId`; absent →
   `no_person`. (A captured launch origin sets both; `ticket.work`, document
   review and event fires set neither.)
4. `identity.organizationId !== team.externalOrgId || identity.teamId !== team.externalTeamId`
   → `wrong_team`.

The identity is never re-derived from a `ProductAccountLink`: the Clients path
(#959) trusts the session identity directly, and so does this one — the
delegation exchange is where UOA re-checks the person, on every mint.

### Per way an agent runs

The table describes attribution. Worker execution additionally requires the
sealed original executable source, canonical current Run/Task/agent/channel,
private entitlement and actual current grant. Cached `uoaIdentity`, saved
`approverIdentity` or a copied delegation actor cannot admit a person. A
continuation signer must equal that original effective human; historical or
cross-person continuations without a sanctioned original proof remain refused.
[Retained provider authority](../2026-09-30-team-isolation/native-public-connectors.md)
states the current native publication and await checks.

| Run | Person | Identity | DeepCRM tools offered |
|---|---|---|---|
| A person's message in a channel, DM, reply thread, or their PA conversation | the poster | their session | yes |
| A shared agent in a room with several people | the poster of the message this run answers (one run per triggering message; a drain takes the latest person's actor, whose messages it consumes) | their session | yes |
| A Personal Assistant presence answering its own principal | the principal (poster = principal) | their session | yes |
| A Personal Assistant presence answering somebody else | — `person_mismatch` | the poster's, but the run acts as the principal | no; refusal copy below |
| A card press, Continue, Restart | the run's actor as resumed (a press: the presser; a Restart: the original poster) | as stored on the run | yes |
| A schedule or interval fire, any Personal Assistant trigger, a `schedule_task` fire | `launchOrigin.userId` (the author) | captured at creation; `needs_reauthorization` when UOA stops verifying it (existing) | yes |
| A webhook or event fire of a shared agent | — `no_person` | none | no |
| `ticket.work`, a document review | — `no_person` | none | no (withheld with `TICKET_WORK_PERSON_TOOL_IDS`' reasoning) |
| A task set item | — | captured owner identity | no: task set items have no MCP toolset at all today; unchanged |
| A specialist or temporary assignment, `spawn_subtask` | the original requester (`delegationActor` copies actor, `effectiveUserId`, `uoaIdentity`) | copied | yes |
| A peer delegation (mailbox) | the original requester | captured | yes |
| Channel-policy follow-up work | the saved authorizer | saved | yes |
| A DeepCRM approval continuation | the person who pressed (`approval.approverIdentity`) | captured at resolve ([approvals.md](approvals.md)) | that one call |

**Withholding.** `buildMcpToolset` takes a new option
`deepCrmPerson: ReturnType<typeof resolveDeepCrmPerson> | null` from
`prepareRunExecution` (`run-setup.ts`), which calls the predicate once per
managed DeepCRM row's team. A run whose answer is a refusal gets no DeepCRM
entries in `entries`, so `tool_catalog` never lists the capability and the
routing block is not rendered; the toolset keeps the refusal in
`deepCrmRefusal` so a model that calls a DeepCRM name it remembers from an
earlier run is answered with the refusal sentence, not "Unknown MCP tool".

*Rejected alternative for unattended work:* a standing "act for <person>"
authorization confirmed by a card, as ticket-work machine access is
(`executor_standing_policies`). Sound, but a feature of its own; not needed for
the requested outcome; open question O1 with the refusal as the default.

## The one caller — `deepcrm-mcp-identity.ts`

The module that already attaches what DeepCRM needs for a person's own calls
(`humanToolCallHeaders`) gains the agent case and the two non-tool calls, and
nothing else dials DeepCRM:

```ts
export type DeepCrmAgentToolCall = DeepCrmHumanToolCall & {
  provenance: { agentId: string; runId: string; toolCallId: string }
}

export type DeepCrmListCall = {
  identity: DeepCrmHumanToolCall['identity']
  team: DeepCrmHumanToolCall['team']
  audience: string
  requestId: string
}

export type DeepCrmMcpIdentityService = {
  appCredentialHeaders: () => Record<string, string>
  humanToolCallHeaders: (call: DeepCrmHumanToolCall) => Promise<Record<string, string>>
  /** An agent acting for a person: agentId/runId/toolCallId, sub = the person, bound to tool + args. */
  agentToolCallHeaders: (call: DeepCrmAgentToolCall) => Promise<Record<string, string>>
  /** tools/list, prompts/list, resources/read, tasks/*: a human or sync context with no tool binding. */
  listCallHeaders: (call: DeepCrmListCall & { actor: 'human' | 'agent'; provenance?: DeepCrmAgentToolCall['provenance'] }) => Promise<Record<string, string>>
}
```

`agentToolCallHeaders` signs `X-Nessie-Context` with
`{ iss, aud, sub: person.subject, agentId, runId, toolCallId, requestId,
delegation_jti, tool, args_sha256, iat, exp (120 s), jti }` — no `actor`
claim; DeepCRM's `verifyNessieContext` requires all three provenance ids
exactly when `actor` is absent. The delegation is the same five-minute
`ai.invoke` exchange, cached per (audience, subject, tokenVersion, org, team)
as today. `listCallHeaders` signs the context without `tool`/`args_sha256`;
DeepCRM binds only `tools/call` (`expectedToolInvocation` returns undefined for
other methods).

`args_sha256` is over `params.arguments` alone — DeepCRM's
`expectedToolInvocation` hashes `params.arguments` — so a continuation's
`inputResponses` and `requestState` never enter the hash.

The worker builds the service at startup exactly as the API does
(`createDeepCrmMcpIdentityServiceFromEnv(process.env)` in `worker/src/index.ts`,
beside the DeepSignal one) and passes it to `buildMcpToolset` as
`deepCrmIdentity`. Absent (no app key, no UOA signer): DeepCRM rows are
withheld with refusal `unavailable` and the app page says DeepCRM is not set up
on this instance (team-enablement.md).

## The worker's forwarding dispatch

`worker/src/run/deepcrm-transport.ts` (the `deepwater-ledger-transport.ts`
twin):

```ts
export const isManagedDeepCrmCatalog = (catalog: { integratedProducts: Array<{ slug: string }>; name: string; visibility: string }): boolean =>
  catalog.name === 'deep-crm' && catalog.visibility === 'public'
  && catalog.integratedProducts.some((product) => product.slug === 'deep-crm')

/** The transport for one call: the instance's URL, the app key, and the signed identity pair. */
export const deepCrmCallTransport = (input: {
  identity: DeepCrmMcpIdentityService
  mcpUrl: string
  headers: Record<string, string>       // from agentToolCallHeaders / listCallHeaders
}): McpTransportConfig
```

In `mcp-toolset.ts`, `isManagedDeepCrmRow(row)` selects the branch the way
`isManagedDeepWaterRow` does. The branch:

1. **At build:** skip `resolveCredentialRefWithSource` and the credential
   requirement (the app key is the deployment's, never a person's); require
   `options.deepCrmIdentity` and a resolved person (else withhold, above).
   Exposure is still `isMcpRegistryRowExposed` — grants and scope decide.
2. **At dispatch:** the fresh re-read of the row and fingerprint (existing);
   `args = deepCrmToolArguments(args)`; the transport is
   `{ transport: 'http', url: NESSIE_DEEPCRM_MCP_URL, headers: appCredentialHeaders() }`
   with `applyMcpRequestIdentity(transport, await agentToolCallHeaders({...}))`
   — the same composition Clients uses; `requestId` is the run's request id
   plus the tool-call id; `toolCallId` is the provider's tool-call id, required
   (`DEEP_CRM_TOOL_CALL_ID_REQUIRED`, as DeepWater requires it).
3. `callInstanceTool({ transport, toolName: row's original name, args, timeoutMs: 20_000 })`.
   Twenty seconds: `crm_search` and `crm_records_query` are bounded by
   DeepCRM's page caps; the long-running tools return a Task at once.
4. **The answer** goes back as it is:
   - `resultType` absent or `complete`, `isError: false` →
     `{ success: true, output: content[0].text }` — DeepCRM's `content[0].text`
     is the serialised `structuredContent`, which is what the model reads;
     `structuredContent` rides on the result for the tool log.
   - `isError: true` → `{ success: false, output: content[0].text }` — the
     structured error `{ code, message, next, ...details }` verbatim; the
     model reads `next` (`retry_with_approval | fetch_and_retry | use_redirect
     | fix_input | fatal`) as DeepCRM meant it. Nessie appends one sentence
     only for `POLICY_DENIED`: *"<Person> may not do this in DeepCRM; a team
     admin or owner can."*
   - `resultType: 'input_required'` → the MRTR path ([approvals.md](approvals.md));
     the model receives the sentence that chapter specifies and the run parks.
   - a transport failure, timeout, 5xx → `{ success: false, output:
     'DeepCRM did not answer (<reason>). Say so; retry once if it matters.' }`
     — retries are the model's choice, never silent (spec §7).
   - UOA refuses the person (`classifyUoaExchangeFailure` → `identity`) →
     `{ success: false }` with *"<Person>'s sign-in no longer lets them use
     DeepCRM in <team>; ask them to sign in again."* and the run is classified
     `requester_identity` as DeepWater's are (`isRequesterIdentityRefusal`), so
     an unattended run fails once and its trigger moves to
     `needs_reauthorization` through the existing path.
5. `recordMcpConnectorUsage` as today (operational, cost-free —
   `metadata.metering: 'operational_only'`); `recordMcpSourceScope` with the
   connector's team scope; and the person's user scope when the result carries
   a non-team-visible record (below).

### Refusal copy the model reads

`worker/src/run/deepcrm-refusal-copy.ts`, one table, also used by the Access
tab's summary line:

| Refusal | Sentence |
|---|---|
| `no_person` | "DeepCRM acts for a person, and this run has none (it was started by a ticket, a document change or an event). Say so; a person can ask you directly, or set up a schedule that runs as them." |
| `person_mismatch` | "DeepCRM would act for <principal>, but <poster> asked. Answer without DeepCRM, or suggest they ask their own assistant." |
| `not_signed_in` | "DeepCRM needs <person> to be signed in with UnlikeOtherAI; ask them to sign in again." |
| `wrong_team` | "<Person> is signed in to another team; DeepCRM here belongs to <team>. Ask them to switch teams and ask again." |
| `unavailable` | "DeepCRM is not set up on this Nessie." |
| dispatch: row changed | "DeepCRM changed `<name>` since this run started. Open the DeepCRM guide in `tool_catalog` again to load its current form." |
| dispatch: grant gone | "…it now needs a grant from an owner — the agent's Access tab, [Access](/agents/<id>?tab=access)." |

Names of people are the display names the run already renders in its prompt;
never an email or a UOA subject.

## Long-running work — three Nessie-owned forwarders

`crm_records_bulk_assert`, `crm_find_duplicates` and `crm_export` return an
SDK Task; the follow-ups (`tasks/get`, `tasks/result`, `tasks/cancel`) are
JSON-RPC methods, not tools, so `tools/list` cannot carry them and an agent
could never finish what it started. Nessie declares exactly three forwarders
in `worker/src/run/deepcrm-task-tools.ts` — `mcp_crm_task_get { taskId }`,
`mcp_crm_task_result { taskId }`, `mcp_crm_task_cancel { taskId }` — each a
thin call to the corresponding method over the same signed transport
(`listCallHeaders` with agent provenance), standard access, present whenever
the run holds any DeepCRM tool, absent from the picker (they grant nothing:
DeepCRM answers `NOT_FOUND` for a task the tenant does not own). They live in
the `deep-crm` capability's ninth group, **Long-running work** (order 9,
Nessie's). These are not hand-copies of DeepCRM tools; they forward protocol
methods that have no tool. `@nessie/mcp-client` gains `getTask`,
`getTaskResult` and `cancelTask` (wave 0), generic `client.request` calls with
the SDK's Task schemas.

## What the model sees

### `tool_catalog`

`mcpCatalogOperations` (`worker/src/run/tool-catalog-adapter.ts`) routes every
entry whose row carries `metadata.deepCrm` into a capability of its own:

```ts
{
  capabilityId: 'deep-crm',
  label: 'DeepCRM',
  brief: 'This team\'s customer records in DeepCRM: people, companies, deals, activities, tasks, lists, pipelines, '
    + 'search, files and compliance, as the person you act for (<person>). Ids come from reads; call '
    + 'mcp_crm_schema_get first and cache it by schema_version. Some tools need a team admin\'s approval or a '
    + 'confirmation from <person>; you are woken here when it is decided. 75 tools in 8 groups.',
  groups: [ { groupId: 'schema', label: 'Schema' }, … in DeepCRM's order …, { groupId: 'tasks', label: 'Long-running work' } ],
  guides: [ 'filtering', 'limits', 'templates', 'playbook-qualify-lead', 'playbook-prepare-account-review', 'playbook-clean-duplicates' ],
}
```

The brief is Nessie's (≤ 600 characters; the count and the person are filled
in at build). The operations' descriptions and schemas are DeepCRM's. `open`
pages 8 000 bytes as today; `load` keeps the 24 000-byte schema budget — the
model loads a group's schemas, not the product's. Opening a `deep-crm` page
stamps the team scope into the disclosure basis as a `connected-apps` page
does (`recordMcpGuidePageSources`).

### Guides — DeepCRM's resources and prompts

Agents do not read MCP resources; the toolset projects tools. Every tenant
resource is reachable through a tool already (`crm://schema` and its lists
and views index through `crm_schema_get`; `crm://schema/{type}` through
`crm_schema_get { object_type }`; `crm://lists/{slug}` and `crm://views/{slug}`
through `crm_list_status` / `crm_view_run`), so no resource-forwarding tool
exists. The static ones become guides: at every sync the caller reads
`crm://help/filtering`, `crm://help/limits` and `crm://templates`
(`resources/read`) and `prompts/list` + `prompts/get` for the three prompts,
and the projection stores them as `ProductTeamEnablement.metadata.sync.guides`
(`DeepCrmGuideText { id, title, text, etag }`, each ≤ 32 KiB; larger is
truncated with a marker line). Prompt text has `crm_` rewritten to `mcp_crm_`
at store time (spec §6) by one regex over `\bcrm_[a-z_]+\b` that leaves
`crm://` URIs alone. A guide the sync could not read keeps the last copy. The
tenant-specific `crm://templates` list is a guide because it is the template
registry, not tenant data.

Prompts are guides, not skills: Nessie's skill machinery (external-tool-
integration.md §5 "Companion Skills") is not built, and a guide is what
`tool_catalog` already pages.

### The routing block

`worker/src/run/execute/deepcrm-routing.ts`, rendered only when the run
holds DeepCRM tools, naming only what it holds (the `research-routing.ts`
discipline; facts are structural):

```
DeepCRM:
- You act in DeepCRM as <person> (<team>); DeepCRM applies their role and what they may see.
- Read the workspace model first (mcp_crm_schema_get) and cache it; on SCHEMA_CONFLICT or
  UNKNOWN_ATTRIBUTE re-read it once, then retry once.
- Ids come from reads (mcp_crm_record_get, mcp_crm_records_query, mcp_crm_search); never guess one.
- A DeepCRM error carries `next`: fix_input means change the arguments; fetch_and_retry means read
  first; use_redirect means the record moved; fatal means stop and say so.
- When a call answers that a confirmation or approval was requested, this run pauses until a person
  decides; do not call the tool again for the same change.
- If DeepCRM refuses with POLICY_DENIED, say who can do it (a team admin or owner) instead of retrying.
- Bulk upserts, duplicate scans and exports return a task: poll it with mcp_crm_task_get, read the
  result with mcp_crm_task_result, and do not start a second one for the same work.
```

Lines about approvals and tasks render only when the run holds a tool that can
raise them (an explicit tool; one of the three Task tools).

## Disclosure (D11)

`recordMcpSourceScope` stamps the connector's team scope on every DeepCRM
result, as for any team-scoped connector. In addition,
`deepCrmResultAudienceScopes(structuredContent)` walks the result for records
(`record`, `records[]`, `hits[].record`, `links[].related`, `entries[].record`,
`items[]`, `candidates[]`, `duplicates[]`) and, when any carries `visibility`
of `users` or `private`, adds `{ scopeType: 'user', scopeId: person.userId }`
to the sink: a record DeepCRM shows only to named people is that person's
source. Role-dependent attribute visibility is open question O3.

The private-conversation write gate applies to every DeepCRM tool exactly as
to every external tool (`externalContentToolNames`): a shared agent in a run
with private-conversation lineage may not send it to DeepCRM, reads included,
and the routing block says not to retry but to answer without DeepCRM. The
Personal Assistant in its own conversation is unaffected.

## Usage rows

Each dispatch writes one `connector_usage_events` row through
`recordMcpConnectorUsage` — operation, latency, success — with
`metadata.metering: 'operational_only'`; DeepCRM calls are unmetered and carry
no cost field anywhere (`usage.costFields: []` in the manifest). Nessie's
Usage page counts them under the DeepCRM connector as it counts DeepWater's.
