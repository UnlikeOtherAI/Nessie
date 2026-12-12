# Grants and the picker — one by one, and as groups

Requirement 2. Decisions D4, D5 (storage side) of the [overview](overview.md).
The rule this chapter keeps: `Agent.toolPolicy` and a row's install scope are
the only things that decide what an agent may call (`isMcpRegistryRowExposed`),
and for an explicit row the fingerprinted `ToolGrant` is the grant. Nothing
here invents a third grant model.

## What a grant is

| Access class | Row | Policy key | How it is on | How it is off |
|---|---|---|---|---|
| standard | `metadata.requiresExplicitGrant: false` (deny-mode) | registry uuid | absent from `toolPolicy` (on by default in every run the team instance reaches) | `toolPolicy[uuid] = false` through the generic agent PUT — anyone who may edit the agent |
| explicit | `metadata.requiresExplicitGrant: true` (allow-mode) | registry uuid | `toolPolicy[uuid] = true` **and** a `ToolGrant { agentId, state: 'allowed', config.descriptorFingerprint }` written by `setAgentToolPolicyForRegistryEntry` — owners only | the key removed and a denied tombstone grant, by the same writer |

The Personal Assistant: `projectMcpToolDescriptors` auto-grants the
organisation's PA every new explicit row with a fingerprint (existing
behaviour, kept), so the PA holds every DeepCRM tool the moment a team is set
up, as it holds every builtin. In a PA *presence* run the explicit rows are
withheld unless granted (`isWithheldFromPersonalAssistantPresence`, unchanged);
DeepCRM calls there refuse on person mismatch anyway
([identity-and-forwarding.md](identity-and-forwarding.md)).

A group is not a key. "Grant the Records group" is a fan-out over the group's
rows in one locked transaction; "the Records group is on" is a derived
reading — all on, all off, or mixed — and the picker draws the mixed state
rather than rounding it (the `agent-access-view.ts` rule).

### What happens when DeepCRM adds a tool to a group an agent already has

- A **standard** tool joins on: deny-mode, no key, on in every run — the group
  reads "13/13 enabled" the next time the page loads.
- An **explicit** tool joins off: the group reads "12/13 enabled", its switch is
  mixed, and the owners were alerted once by the projection
  ([tool-sync.md](tool-sync.md) → step 7). Nothing grants it silently; the
  brief's question is answered "no, and the owner is told".
- A tool **reclassified** `standard → explicit` goes off the same way; one
  `explicit → standard` comes on for every agent whose policy does not say
  `false`.

## Reads and writes

### `GET /api/integrations/products/deep-crm/agent-tools?agentId=<uuid>`

Member-safe. `/api/mcp/tools` is owner-only and carries transport config, so
the picker cannot read connector rows for a non-owner today
(`useDesignerToolCatalog(includeConnectors = isOwner)`). DeepCRM's rows must be
readable by anyone who may open the agent's page, because a member who edits a
team-owned agent switches standard tools. The read is the
`loadAgentToolCatalog` discipline: assembled field by field from a narrow
select, no shape in which an endpoint, credential reference or transport
config can be emitted. Any user actor; `agentId` must be an agent the caller
may see (`buildVisibleAgentWhere`, else 404 `AGENT_NOT_FOUND`).

```ts
// @nessie/schemas deepcrm.ts
export const DeepCrmAgentToolsResponseSchema = z.object({
  agentId: z.string().uuid(),
  agentKind: z.enum(['personal_assistant', 'shared']),
  /** True when the caller is an organisation owner: explicit rows may be written. */
  viewerCanGrant: z.boolean(),
  /** True when the caller may edit the agent (standard rows may be switched). */
  viewerCanEdit: z.boolean(),
  teams: z.array(z.object({
    teamId: z.string().uuid(),
    teamName: z.string(),
    instanceId: z.string().uuid(),
    lastSyncedAt: z.string().datetime().nullable(),
    counts: z.object({ tools: z.number().int(), enabled: z.number().int(), explicit: z.number().int() }),
    groups: z.array(z.object({
      id: z.string(), label: z.string(), order: z.number().int(),
      counts: z.object({ tools: z.number().int(), enabled: z.number().int() }),
      tools: z.array(z.object({
        registryEntryId: z.string().uuid(),
        name: z.string(),                 // crm_record_get
        exposedName: z.string(),          // mcp_crm_record_get
        description: z.string(),          // DeepCRM's, summarised to 240 chars as loadAgentToolCatalog does
        access: z.enum(['standard', 'explicit']),
        enabled: z.boolean(),             // the effective verdict for this agent, exactly as the worker decides it
        /** Explicit only: a grant exists but its fingerprint is stale (a re-pin missed it). Drawn as off, with why. */
        stale: z.boolean(),
      })),
    })),
  })),
}).strict()
```

`teams` lists every team whose managed DeepCRM instance the caller may see
(`visibleCommsTeamIds`, the Clients rule) — one entry per enabled team, none
when no team the viewer can see has DeepCRM (the picker then draws nothing and
the Access tab's doorway row says why). `enabled` is computed with
`isMcpRegistryRowExposed` over a synthetic in-scope context, so the page and
the worker never disagree.

### `PATCH /api/mcp/tools/policy-targets/:agentId` (batch)

Owner-only, the group switch's write; one agent lock, all or nothing.

```ts
// request
{ entries: Array<{ toolRegistryEntryId: string; enabled: boolean }> }   // 1..100, ids distinct
// response: AgentToolPolicyTargetSchema (unchanged shape: id, agentKind, name, role, toolPolicy)
```

| Status | Code | When |
|---|---|---|
| 400 | `TOOL_EXPLICIT_POLICY_NOT_SUPPORTED` + `details.toolRegistryEntryId` | an entry is not an explicit row |
| 404 | `TOOL_REGISTRY_ENTRY_NOT_FOUND` + `details.toolRegistryEntryId` | a row outside the organisation, or gone (a sweep removed it) |
| 404 | `AGENT_TOOL_POLICY_TARGET_NOT_FOUND` | the agent |
| 409 | `TOOL_POLICY_EXECUTOR_MANAGED` | an executor row (the single route's existing refusal) |
| 409 | `TOOL_POLICY_ACTIVE_DEEP_WATER_RUNS` / `TOOL_POLICY_DEPENDENCY_REQUIRED` | a DeepWater row in the batch (the batch is generic; DeepWater's guards still apply) |

Implementation: `setAgentToolPoliciesForRegistryEntries` beside
`setAgentToolPolicyForRegistryEntry` in
`packages/mcp-manage/src/agent-tool-policy-registry.ts`, taking the product
transition lock of every managed product in the batch (by instance) in slug
order, then the agent lock, then every entry through the existing single-row
core. Audited once, `agent.tool_policy.batch_set`, with the ids and the
verdict. The single-row route stays; the picker uses it for one tool.

### Standard rows

Switching a standard DeepCRM tool off writes `toolPolicy[uuid] = false` through
`PUT /api/agents/:id` exactly as a connector row is switched today
(`buildToolPolicy`: deny-mode writes `false` only). Turning it back on removes
the key. The generic PUT's protected-key gate is unchanged: it refuses explicit
keys, so a group switch that spans both classes sends two requests — the
generic PUT for its standard rows and the batch PATCH for its explicit rows —
and the editor reports each ("2 of 18 could not be saved" names the explicit
ones when the PATCH failed).

## The picker — `ToolPicker`, one section per DeepCRM team

`ToolPicker` (`admin/src/components/features/agents/designer/ToolPicker.tsx`)
draws builtin categories, then Connected apps, then Other. DeepCRM rows leave
the Connected apps section (they are filtered out of `designerConnectorOptions`
by `managedProductSlug === 'deep-crm'`) and appear as their own section
between the last builtin category and Connected apps, one per enabled team:

- title **DeepCRM** when one team is listed, **DeepCRM · <Team name>** when
  several (product name, never translated; the team name as stored);
- description *"Customer records in DeepCRM, as the person this agent acts
  for. Switch a group or a single tool; each tool is DeepCRM's own."*
  (translated, `agents:deepCrm.sectionDescription`);
- count on the right: **12/75 enabled** (`designer.tools.enabledCount`, the
  existing string, so it reads like every other section);
- **closed at rest**, like every section (the categories standard: an index,
  not a page of switches); search expands the groups whose tools match without
  disturbing the ones a person opened.

`DesignerToolGroup` gains `subgroups?: DesignerToolGroup[]` and
`switchable?: boolean`; `ToolGroupSection` gains `level: 1 | 2` and draws a
subgroup with the same header markup indented one step. No second component.

### Anatomy of a group row (level 2)

```
▸ Records                                    3/12 enabled   [ ◐ ]
   Create, read, update, assert and delete records; history and bulk upserts.
```

- Chevron button: `<button aria-expanded aria-controls="deep-crm-<team>-<group>">`,
  label = the group label, then the count `t('designer.tools.enabledCount')`.
- Description: DeepCRM has no group description on the wire; Nessie shows the
  first tool's name list? No — it shows nothing but the label and count
  (a description Nessie wrote would be a hand-copy that drifts). The line
  under the header is omitted.
- Group switch (`Switch`, `role="switch"`): `aria-checked` is `true` (all on),
  `false` (all off) or `"mixed"` (some). Label: *"Enable all Records tools"* /
  *"Disable all Records tools"* (`agents:deepCrm.enableGroup` /
  `disableGroup`, `{{group}}`). Pressing a mixed switch turns the group **on**
  (the same rule an indeterminate checkbox follows); pressing an on switch
  turns it off. For a non-owner the switch moves only the standard rows and
  the header says so: *"Owners grant the 6 tools marked explicit."*
  (`agents:deepCrm.groupOwnerOnly`, `{{count}}`).
- The switch is 44×24 as every `Switch`; on a phone the header wraps: chevron +
  label on the first line, count + switch right-aligned on the second; no
  horizontal scroll (the e2e asserts `assertNoSidewaysScroll`).

### Anatomy of a tool row

```
   crm_record_get   mcp_crm_record_get
   Fetch one visible record by id or a unique attribute. include_links groups …
                                                                        [ ● ]
```

- Label: the DeepCRM name; beside it in `<code>` the projected name the model
  calls (`mcp_crm_record_get`) — what a person sees in a run's tool log,
  the way builtin rows show `<code>{tool.key}</code>`.
- Description: DeepCRM's, `line-clamp-2`, verbatim (it is the spec the agent
  reads; a person choosing the tool reads the same words).
- Explicit rows carry one muted caption under the description:
  *"Off until an owner grants it."* (`agents:deepCrm.explicitCaption`) —
  drawn only while the row is off. A row that is on says nothing extra.
- `stale: true` rows (explicit, grant present but fingerprint stale) are drawn
  off with *"DeepCRM changed this tool; grant it again."*
  (`agents:deepCrm.staleGrant`) and the switch on, so pressing it re-grants.
- Switch label: the existing `designer.tools.enable` / `disable` /
  `enabled` / `disabled` strings with the DeepCRM name.
- Row id `agent-tool-<registryEntryId>` so `revealDesignerControl` can scroll
  to it from a link (`#agent-tool-<id>`), which is how the app page's "Choose
  tools" and the Designer's links land on a row.

### States

| State | What the section shows |
|---|---|
| Owner editing | every row switchable; group switches move both classes |
| Member who may edit the agent | standard rows switchable; explicit rows drawn with `Switch disabled` and the existing `tools.protectedAccessOwnerOnly` note once above the section, not per row |
| Viewer (`readOnly`) | every row `Switch disabled` with the `enabled`/`disabled` labels; the section description becomes `access.readDescription` (existing) |
| Personal Assistant page | the section is drawn read-only with every row on and the existing `tools.personalAssistantAllTools` copy, extended: *"…and every DeepCRM tool of the teams it is set up for."* |
| Team enabled, agent holds none | "0/75 enabled", every group closed; the Access tab's summary row says *"DeepCRM: no tools yet"* |
| DeepCRM changed tools since the page loaded | the realtime `integration.product.updated` refetch redraws; an in-flight save that names a removed row gets the 404 above and the editor says *"DeepCRM removed <name>; the rest were saved."* |
| Not set up for any visible team | no section; the doorway row below |
| Loading / error | `QueryState` as today (the DeepCRM read is one more query the picker's `query` prop combines) |

### Keyboard and aria

Tab order: section header → group header → group switch → tool switches in
DeepCRM's order. Enter and Space on headers toggle; on switches toggle. No
roving focus and no arrow keys, matching the rest of the picker. Each group's
panel has `role="region"` and `aria-labelledby` its header; the mixed switch
exposes `aria-checked="mixed"`. The explicit caption is `aria-describedby` on
its switch, so a screen reader hears why a switch is off before pressing it.

### Save path (`AgentToolsEditor`)

There is no Save: each press saves (`useToolAccessAutosave`, over
`tool-access-save.ts`), and a section's or group's switch saves every row it
moved together. A save splits generic keys (agent PUT) from protected explicit
keys (`useSetAgentToolPolicyEntry`) and the batch
(`useSetAgentToolPolicyEntries`), and sends, per team instance: one batch
PATCH for the explicit rows that changed (when more than one), the single
PATCH for exactly one, and the generic PUT for the standard rows folded into
the ordinary `toolPolicy` save. Order: PATCH first, then PUT; a failed PATCH
leaves the PUT unsent, the switches drawn back to what the server holds, and
the error naming the tools. One save is in flight at a time; presses made
meanwhile go in the next one. The read-only mirror and viewer states never
save, and the page's assistant only proposes switches, which the person
applies.

## Doorways (Rule zero)

| Where a person stands | What they see | Control | Back |
|---|---|---|---|
| Agent page, Access tab (`/admin/agents/:id?tab=access`) — the home | the DeepCRM section in Tools and apps | every switch above | the tab is a query parameter; Back leaves the page as today |
| Same tab, team not set up | a row in "Computers, apps and research": *"DeepCRM is not on for <team>. Choose it as the team's CRM in Clients › CRM settings."* — owners and admins get the link (`/comms/crm-settings`); others read *"Ask a team owner or admin to choose DeepCRM as the team's CRM."* | link | pushes the settings page; Back returns to the tab |
| `/admin/apps/deep-crm?tab=agents` | `AppAgentAccessList` as today — one switch per agent covering every explicit row of the team instance, partial-aware — plus a **Choose tools** link per agent | link to `/admin/agents/:id?tab=access#agent-tool-deep-crm` | pushes the agent page; Back returns to the app tab |
| Clients › CRM settings, after saving DeepCRM | success line *"DeepCRM is <team>'s CRM. Agents use it as the person they act for — choose which tools on each agent's Access tab."* with a link to `/admin/agents` | link | as any page push |
| Admin › Tools (`/admin/advanced/tools`) | DeepCRM rows listed like other connector rows, the tool page's `ExplicitToolAgentAccessPanel` for explicit ones (existing) | existing | existing |
| The Agent Designer | the verbs below | — | — |
| A DeepCRM refusal in chat ("needs a grant from an owner") | the agent names the Access tab as a link (`nessie_link` to `/agents/<id>?tab=access`, agent-voice.md) | link | — |

## The Designer's verbs

- `agent_tool_access_inspect({ agentId })` lists DeepCRM rows under a heading
  per team and group: `DeepCRM · Records — crm_record_delete |
  registryId=… | explicit | not granted`, standard rows as `standard | on`.
- `agent_tool_access_set` accepts `toolRegistryEntryIds: uuid[]` (1..100)
  beside the existing single `toolRegistryEntryId` (exactly one of the two),
  and calls the batch writer, so *"give it the whole Records group"* is one
  call. Standard rows are refused with `TOOL_NOT_EXPLICIT` as today — the
  Designer switches those through the generic agent update it already holds.
- `agent_tool_access_set` keeps refusing a DeepCRM row for a team the
  requesting member is not in (`This connection is outside your accessible
  scope.`), as it does for every instance.
- The proposal card's tool/app fold (`agent-proposal-card` fixture) lists
  DeepCRM by group: *"DeepCRM · Records (12 tools), Activities, tasks and
  pipelines (14 tools)"*, never 75 names. The catalogue block the Designer
  reads (`buildGlobalAgentCatalogueBlock`) renders DeepCRM groups with counts
  and the access class, so it can propose *"Records and Activities on;
  Compliance off"* and explain why merge needs a grant.

## What is deliberately not here

- No Check access step for DeepCRM in v1: Check access composes the accounts
  read model, and DeepCRM has no account row (identity is the session). The
  Access tab's summary row names the person the agent would act for instead
  (identity-and-forwarding.md). Recorded as an open question.
- No per-project or per-channel DeepCRM scope: the instance is the team's,
  as DeepCRM's tenant is. A project that wants a narrower CRM gets it from
  record visibility inside DeepCRM.
