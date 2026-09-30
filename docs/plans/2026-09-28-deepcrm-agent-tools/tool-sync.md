# Tool sync — DeepCRM's `tools/list`, projected

Requirement 1 (full coverage, no hand-copies) and requirement 3 (defaults that
cannot drift). Decisions D1, D2, D3, D5, D12 of the [overview](overview.md).

## What DeepCRM puts on the wire

DeepCRM registers 75 tools today (`api/src/mcp/tools/*.ts` through
`defineTool`, listed in the fixed order schema → records → links → lists →
activity → pipeline → io → search → quality → compliance). Each `Tool` in
`tools/list` gains a `_meta` block (MCP 2025-06-18 `Tool._meta`, which SDK
≥ 1.30's `registerTool` accepts; [deepcrm-changes.md](deepcrm-changes.md) →
"Tool `_meta`"):

```json
{
  "name": "crm_record_get",
  "description": "Fetch one visible record by id or a unique attribute. …",
  "inputSchema": { "type": "object", "properties": { "…": {} } },
  "annotations": { "readOnlyHint": true },
  "_meta": {
    "live.deepcrm/group": { "id": "records", "label": "Records", "order": 2 },
    "live.deepcrm/access": "standard"
  }
}
```

The `tools/list` result keeps its existing top-level `ttlMs: 300000`,
`cacheScope: "private"` and `_meta["live.deepcrm/etag"]` (the server build).

### Groups

The eight groups are `mcp-surface.md` §10's prefix groups, given stable ids so
a rename of a label never moves a tool:

| `id` | `label` | `order` | Tools today |
|---|---|---|---|
| `schema` | Schema | 1 | 18 |
| `records` | Records | 2 | 12 |
| `links` | Links | 3 | 3 |
| `lists-views` | Lists and views | 4 | 9 |
| `activity` | Activities, tasks and pipelines | 5 | 14 |
| `search-quality` | Search, quality and merge | 6 | 5 |
| `compliance` | Compliance | 7 | 6 |
| `io` | Files, exports, changes and webhooks | 8 | 8 |

The registration is the list. DeepCRM's `surface.test.ts` asserts every tool
carries both keys and that the counts equal the §10 table `pnpm docs:mcp`
regenerates (which gains Group and Access columns). Nessie never holds a group
table; the picker orders groups by `order` and labels them by `label`.

### Access classes

`live.deepcrm/access` is `standard` or `explicit`. DeepCRM owns the
classification; it is `docs/spec/nessie-integration.md` §3 made executable.
The seed classification for the DeepCRM wave:

- **explicit (28):** `crm_merge_records`, `crm_unmerge`, `crm_record_delete`,
  `crm_record_erase`, `crm_suppression_remove`, `crm_write_guard_set`,
  `crm_export`, `crm_webhook_set`, `crm_webhook_delete`; every schema-group
  tool but `crm_schema_get` and `crm_derived_refresh_status` (16); and the
  structural tools outside that group, `crm_pipeline_define`,
  `crm_pipeline_update`, `crm_event_type_define` (they run `schema.define`).
- **standard (47):** everything else — every read, `crm_record_create /
  update / assert / restore`, `crm_records_bulk_assert`, `crm_link`,
  `crm_unlink`, `crm_activity_log`, `crm_note_add`, `crm_task_*`,
  `crm_list_*`, `crm_view_*`, `crm_pipeline_stage_set`, `crm_event_ingest`,
  `crm_file_register / link / list`, `crm_search`, `crm_find_duplicates`,
  `crm_data_quality`, `crm_changes_since`, `crm_suppression_add / check /
  list`, `crm_webhook_list`.

The rule DeepCRM's spec states — every granted mutator's resolving read is in
the standard set — holds, and its test in DeepCRM says so (deepcrm-changes.md).

**A tool with no `live.deepcrm/access` projects as `explicit`.** That is the
answer to "what does a tool that appears later default to": a tool DeepCRM
forgot to classify waits for a grant; it is never on by default. DeepCRM's
registration check makes the case unreachable in practice, and Nessie's
projection fails closed if it is reached.

## Nessie's descriptor and row

### `@nessie/mcp-client` (wave 0)

`McpToolDescriptor` gains `meta?: Record<string, unknown>`, copied from the
`Tool._meta` of `tools/list` by the client's normaliser, alongside
`annotations`. `meta` is **not** part of `fingerprintMcpToolDescriptor`: a
relabelled group must not invalidate a grant; a changed access class is handled
by the projection (below), not by the fingerprint.

`McpToolResult` gains the MRTR fields the normaliser drops today
(`packages/mcp-client/src/client.ts` `normaliseCallResult` keeps only
`isError`, `content`, `structuredContent`):

```ts
export type McpToolResult = {
  isError: boolean
  content: unknown[]
  structuredContent?: Record<string, unknown>
  /** MCP 2026-07-28 MRTR: `complete` (or absent) or `input_required`. */
  resultType?: 'complete' | 'input_required'
  /** Present only with `input_required`: `elicitation/create` requests keyed by name. */
  inputRequests?: Record<string, { method: 'elicitation/create'; params: Record<string, unknown> }>
  /** Present only with `input_required`: opaque, echoed verbatim on the continuation. */
  requestState?: string
}
```

`callTool` (and `callInstanceTool` in `@nessie/mcp-manage`) accept an optional
`continuation?: { inputResponses: Record<string, unknown>; requestState: string }`,
sent as params-level siblings of `arguments` (mcp-surface §0.4). The client
declares `elicitation: {}` among its capabilities so DeepCRM's
`clientCapabilities` check accepts approval-gated calls; the client registers
no elicitation handler because DeepCRM is stateless and never sends
`elicitation/create` as a request.

### The DeepCRM class of a descriptor (`@nessie/mcp-manage`, wave 0)

`packages/mcp-manage/src/deepcrm-tool-class.ts`:

```ts
export const DeepCrmToolGroupSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
  label: z.string().min(1).max(60),
  order: z.number().int().min(0).max(999),
}).strict()

export type DeepCrmToolClass = {
  group: z.infer<typeof DeepCrmToolGroupSchema> | null   // null: DeepCRM named none → "Other" (order 999)
  access: 'standard' | 'explicit'                       // absent or unparseable → 'explicit'
}

export const deepCrmToolClass = (descriptor: Pick<McpToolDescriptor, 'meta'>): DeepCrmToolClass
```

### The registry row

`projectMcpToolDescriptors` gains one optional input,
`classify?: (descriptor) => { requiresExplicitGrant: boolean; metadata: Record<string, unknown> }`,
merged into the row's `metadata` beside `mcpToolDescriptorAnnotations`. Only
managed products pass it; the generic App Store path is unchanged. A DeepCRM
row:

```ts
ToolRegistryEntry {
  organizationId,
  scopeKey: `mcp:${organizationId}:team:${teamId}`,
  toolId: `mcp:${instanceId}:crm_record_get`,
  label: 'crm_record_get',                 // DeepCRM sends no title; the name is the label
  description: '<DeepCRM's description, verbatim>',
  inputSchema: <DeepCRM's inputSchema, verbatim>,
  outputSchema: null,
  handlerKind: 'mcp', source: 'mcp-remote', transport: 'mcp',
  transportConfig: { transport: 'mcp', serverId: instanceId, toolName: 'crm_record_get' },
  status: 'active', enabled: true, builtin: false,
  mcpInstanceId: instanceId,
  metadata: {
    requiresExplicitGrant: false,          // access === 'explicit'
    mcpToolDescriptorAnnotations: { readOnlyHint: true },
    deepCrm: { group: { id: 'records', label: 'Records', order: 2 }, access: 'standard' },
  },
}
```

`mcpToolPolicyDefault(metadata, scopeKey)` keeps reading only
`requiresExplicitGrant`, so a standard row is deny-mode (on unless the policy
says `false`) and an explicit row is allow-mode (off until a fingerprinted
grant exists) with no new code in the exposure gate.

## The projection function

`packages/mcp-manage/src/deepcrm-projection.ts` — `projectDeepCrmTeamTools`,
the one function enable, Refresh, Sync as me and the sweep call:

```ts
export type DeepCrmProjectionInput = {
  organizationId: string
  teamId: string
  instanceId: string
  descriptors: McpToolDescriptor[]        // the probe's tools/list, in DeepCRM's order
  toolListEtag: string | null             // _meta["live.deepcrm/etag"]
  guides: DeepCrmGuideText[]              // crm://help/*, crm://templates, prompts (identity-and-forwarding.md)
}

export type DeepCrmProjectionResult = {
  added: string[]                          // tool names
  changed: string[]                        // descriptor differs (label, description, schema, annotations)
  reclassified: Array<{ name: string; from: 'standard' | 'explicit'; to: 'standard' | 'explicit' }>
  removed: string[]
  regranted: Array<{ name: string; agentIds: string[] }>
  toolCount: number
  explicitCount: number
}
```

Inside one transaction, under the product transition lock
(`runWithProductTransitionLock(tx, { organizationId, teamId, productSlug: 'deep-crm' })`,
the DeepWater lock generalised with the slug in its key):

1. Parse every descriptor with `deepCrmToolClass`; refuse the whole projection
   (`DEEP_CRM_TOOL_LIST_MALFORMED`) if `tools/list` is empty or any descriptor
   lacks a name or an object `inputSchema` — a broken list must never replace a
   good one.
2. Write `McpServerInstance.discoveredTools = descriptors`,
   `lifecycleState: 'active'`, `healthFailureCount: 0`.
3. `projectMcpToolDescriptors(tx, { organizationId, instance, descriptors, classify })`
   — existing rows keep their ids, new rows are inserted.
4. **Managed post-pass**, the difference from a third-party projection:
   - every row of this instance whose tool is in the list: `status: 'active'`
     (the owner's CRM choice stands in for review, as DeepWater's enable does);
   - every row of this instance whose tool is **not** in the list: deleted
     (`ToolGrant` cascades; `Agent.toolPolicy` keys of deleted rows are swept
     by `pruneAgentToolPolicyKeys(tx, deletedRowIds)`, a new helper beside
     `mergeAgentToolPolicy`). A retired DeepCRM tool leaves nothing behind
     rather than a `pending_review` ghost, because nobody can review a tool
     that no longer exists;
   - for every row whose descriptor changed but whose name and access class
     did not: re-pin every `ToolGrant` on the row to the new
     `descriptorFingerprint` (`synchronizeMcpAgentGrant` per grant), record
     `regranted` (D5);
   - for every row reclassified `standard → explicit`: delete its grants (none
     should exist) and leave `toolPolicy` untouched — the agent's `true`, if
     any, is not a grant for an explicit row (`isMcpRegistryRowExposed` needs
     the fingerprinted grant), so the tool goes dark until an owner grants it;
   - for every row reclassified `explicit → standard`: delete its grants
     (standard rows carry none) — the tool becomes on by default for every
     agent whose policy does not say `false`.
5. Write the sync state onto `ProductTeamEnablement.metadata.sync`
   ([team-enablement.md](team-enablement.md)): `toolListEtag`, `lastSyncedAt`,
   counts, `health: 'ok'`, and the guides.
6. Audit `integration.deepcrm.tools_synced` with the result counts and names
   (never schemas), actor = the person who synced or `system` for the sweep.
7. After commit: publish `integration.product.updated { productSlug: 'deep-crm', teamId }`
   on the team's realtime lane (content-free), so an open Access tab or app
   page refetches; and, when `reclassified` or `added` contains an explicit
   tool, raise **one** `UserAlert` per same-Team registered organisation owner/admin keyed
   `deep-crm-tools-changed:<teamId>:<toolListEtag>` — "DeepCRM added or
   changed tools that need a grant" — opening `/admin/apps/deep-crm?tab=agents`.
   Exactly once per etag transition (`capability-health-alerts.md`).

The projection never talks to DeepCRM; its callers do
(`probeDeepCrmTeam`, identity-and-forwarding.md → "The one caller"), so a
probe that fails leaves the previous projection in place.

## When Nessie picks up a change

| Moment | Who signs the `tools/list` | What runs |
|---|---|---|
| The team's CRM is saved as DeepCRM in Clients | the saving admin or owner, live session | probe + projection in the authority save's transaction (team-enablement.md) |
| Refresh tools on `/admin/apps/deep-crm` | the presser, live session (`viewerCanConfigure`) | `POST /api/integrations/products/deep-crm/sync` |
| Sync as me (repair) | the presser, and their identity becomes the sync identity | same route with `{ adoptIdentity: true }` |
| Every 6 h, `deep-crm-tools-sweep` (worker) | the captured sync identity | `tools/list` + `prompts/list` + the help resources; projection only when the etag moved |
| A run starts | nobody | the toolset is built from registry rows; no network |
| A tool is dispatched | nobody | the existing fresh re-read of the row and fingerprint (`mcp-toolset.ts`) |

The sweep (`worker/src/control/deepcrm-tools-sweep.ts`) follows
`registry-sync-sweep.ts`: `withSweepLock`, self-gated by
`ProductTeamEnablement.metadata.sync.lastAttemptAt` (skip a team attempted in
the last 6 h), at most 50 teams per tick, each team its own short transaction.
Outcomes:

- etag unchanged → `lastAttemptAt` and `lastSyncedAt` move; nothing else.
- etag changed → probe, projection, audit, alert as above.
- DeepCRM unreachable, 5xx, 408, 429 → `health: 'unavailable'` with the
  reason, `lastAttemptAt` moves, the projection stays; no alert (the app page
  says "DeepCRM could not be reached at <time>"); the next tick retries.
- UOA refuses the sync identity (`classifyUoaExchangeFailure` → `identity`:
  the person left the team, signed in again, was deactivated) →
  `health: 'needs_reauthorization'`, one alert to same-Team registered organisation owners/admins keyed
  `deep-crm-sync:<teamId>:<healthRevision>`, projection stays, the sweep skips
  the team until a person presses Sync as me. Agents keep working: their
  calls sign as their own person.
- A deployment fault (UOA 400/401 for Nessie's client, a bare 403) → logged,
  `health: 'unavailable'` with `reason: 'deployment_fault'`, no alert (an
  operator problem the Overview counts, not a person's remedy).

## What an agent sees while its tool set changes

- **Before a run:** `buildMcpToolset` reads the rows as they are. A tool added
  since the last run is in the next run's `tool_catalog`; a retired one is not
  offered.
- **During a run — a tool retired or changed mid-run:** the dispatch's fresh
  re-read (`mcp-toolset.ts`, the fingerprint check) refuses with DeepCRM's own
  words rather than the generic sentence: *"DeepCRM changed `crm_record_get`
  since this run started. Open the DeepCRM guide in `tool_catalog` again to
  load its current form."* — the same path, one message table entry
  (`deepCrmDispatchRefusal`, identity-and-forwarding.md).
- **During a run — a tool reclassified to explicit:** the fresh re-read finds
  no grant → the same refusal, ending *"…it now needs a grant from an owner."*
- **A run started while the projection was mid-transaction:** impossible to
  observe half a list — the projection is one transaction under the product
  lock, and the toolset reads committed rows.
- **A parked run (approval) whose tool changed meanwhile:** the continuation
  re-checks the row; a removed or reclassified tool answers the model
  *"DeepCRM no longer offers this tool as it was; the approval could not be
  used."* and the approval is resolved `expired` with that note
  (approvals.md).

## Names the model calls

`createMcpToolNameAllocator` allocates `mcp_<name>` → `mcp_crm_record_get`
(the DeepCRM name already carries `crm_`). `MANAGED_DEEP_CRM_TOOL_NAMES` is
not a constant: the toolset builder collects the original names of the run's
managed DeepCRM rows and hands the union of that set and
`MANAGED_DEEP_WATER_TOOL_NAMES` to the allocator, so a private connector that
also names `crm_record_get` is suffixed `_2`, never the managed one. A tool
name longer than 60 characters after the prefix is refused at projection
(`DEEP_CRM_TOOL_NAME_TOO_LONG`) rather than truncated into a collision;
DeepCRM's longest name today is 30 characters.

## The manifest (wave 0)

`packages/mcp-manage/src/integration-plugin-manifests/deep-crm.ts`:

```ts
export const deepCrmIntegrationPluginManifest = {
  apiVersion: 'integrations.nessie.io/v1',
  kind: 'NessieIntegrationPlugin',
  manifestRef: 'first-party/deep-crm',
  productSlug: 'deep-crm',
  name: 'DeepCRM',
  version: '1.0.0',
  vendor: 'UnlikeOtherAI',
  install: [{
    mode: 'hosted_preinstall', availability: 'hosted', label: 'Team CRM',
    requiredForAgentUse: true,
    setup: 'Choose DeepCRM as the team\'s CRM in Clients › CRM settings; agents then use it as the person they act for.',
  }],
  mcp: {
    catalogTemplate: {
      name: 'deep-crm', label: 'DeepCRM', protocol: 'http', authMethod: 'bearer',
      transport: { transport: 'http', urlEnv: 'NESSIE_DEEPCRM_MCP_URL' },
      auth: { method: 'bearer' },
    },
    toolBundleRef: null,
    tools: [],                               // D1: the tool set is tools/list, never a manifest list
  },
  ui: { pages: [], cards: [{ kind: 'integration', label: 'Setup status', status: 'available' }], controls: [] },
  surfaces: [],
  artifacts: [],
  privacy: {
    dataBoundary: 'Customer records DeepCRM returns enter the run that asked, redacted by DeepCRM for the person it acted for.',
    defaultImportPolicy: 'Nothing is imported; every read is live.',
    prohibitedByDefault: ['raw credential values', 'webhook secrets'],
  },
  usage: { ledger: 'connector_usage_events', connectorType: 'mcp', costFields: [] },
} satisfies IntegrationPluginManifest
```

`seedPublicConnectors` (`api/src/db/seed-connectors.ts`) changes the
`deep-crm` entry's `authMethod` from `oauth2` to `bearer` with
`authConfig: { method: 'bearer' }`: the generic OAuth path it described is
dead since #959, and a managed entry refuses Connect anyway
(`assertCatalogLifecycleIsUserManaged`). `MANAGED_PRODUCT_SLUGS` gains
`'deep-crm'`, so every generic instance, secret and catalog mutation answers
`MCP_INSTANCE_MANAGED_BY_INTEGRATION`. The product row is one migration
(waves-and-verification.md → wave 0).
