# Team enablement — one switch, the Clients CRM choice

Requirement 6. Decisions D3 (the sync identity), D9 of the [overview](overview.md).

## The switch

A team's customer CRM is chosen in Clients › CRM settings
(`/comms/crm-settings`, `CommsCrmSettingsPage`, `PUT /api/comms/crm-authorities/:teamId`,
by a UOA team owner or admin — `canConfigure`). Choosing **DeepCRM** is the
one act that lets the team's agents use DeepCRM; choosing HubSpot, or a team
that never chose, means no DeepCRM tools for its agents. There is no second
switch: `PATCH /api/integrations/products/deep-crm/team-enablement` answers
409 `DEEP_CRM_ENABLED_THROUGH_CRM_SETTINGS` — *"DeepCRM is chosen as a team's
CRM in Clients › CRM settings; that choice is what turns it on for agents."*
— and the app page never draws a toggle.

Why: the DeepCRM tenant *is* the team's CRM; a team on HubSpot has no records
in DeepCRM for an agent to read, and a team on DeepCRM has no reason to keep
agents out of the store its people use in Clients. Which tools an agent may
use is the per-agent decision ([grants-and-picker.md](grants-and-picker.md)),
not a team-level one.

## What the authority save does (`customer-authorities.ts`)

`PUT /api/comms/crm-authorities/:teamId` with `provider: 'deepcrm'`, after its
existing checks (visible team, UOA-linked team, `canConfigure`, no populated
links, the mapping probe as the saving person — which is DeepCRM's first-call
tenant provisioning), does inside `withCustomerAuthorityLock`:

1. upsert `CommsCrmAuthority` as today;
2. `enableDeepCrmForTeam(tx, { organizationId, teamId, externalOrgId,
   externalTeamId, actor })` (`api/src/services/deepcrm-activation.ts`):
   under `runWithProductTransitionLock('deep-crm')`, find or create the
   team-scoped `McpServerInstance` on the published `deep-crm` catalog entry
   (`createInstance` with `managedProvision: true`, `credentialRef:
   'DEEPCRM_MCP_APP_KEY'`, `transportConfig: { transport: 'http', url:
   NESSIE_DEEPCRM_MCP_URL }`, `requiresExplicitToolGrant: false` — the
   per-row class decides), probe `tools/list`, `prompts/*` and the help
   resources as the saving person (`probeDeepCrmTeam`, the list-call headers),
   `projectDeepCrmTeamTools`, and upsert `ProductTeamEnablement { productSlug:
   'deep-crm', enabled: true, externalOrgId, externalTeamId,
   configuredByUserId, metadata }` with the sync state below and the saving
   person as the sync identity;
3. audit `integration.deepcrm.enabled` (team, tool counts, who).

The authority write and the enablement commit together or not at all. A probe
failure fails the save with the existing `sendCustomerProviderError` shapes
(`UNAVAILABLE` → 503 `CRM_CONNECTOR_UNAVAILABLE`, `UNAUTHORIZED` → 401): the
team is not put on DeepCRM with a dead projection.

`provider: 'hubspot'` on a team currently on DeepCRM (possible only while no
customer links exist, `CRM_AUTHORITY_POPULATED` otherwise) runs
`disableDeepCrmForTeam` in the same lock: delete the instance and its rows
(grants cascade; `pruneAgentToolPolicyKeys` sweeps the keys), resolve every
pending `deepcrm.tool.continue` approval of the team `expired` with note
`team_off` and resume their runs ([approvals.md](approvals.md)),
`ProductTeamEnablement.enabled = false`, audit `integration.deepcrm.disabled`.
DeepCRM's tenant data stays (spec §2.4): choosing DeepCRM again reconnects to
the same tenant.

### The sync state

```ts
// @nessie/schemas deepcrm.ts — ProductTeamEnablement.metadata for productSlug 'deep-crm'
export const DeepCrmSyncStateSchema = z.object({
  authority: z.literal('comms_crm_authority'),
  sync: z.object({
    identity: z.object({                       // the sync identity: who the sweep signs as
      userId: z.string().uuid(),
      subject: z.string(), tokenVersion: z.number().int(),
      organizationId: z.string(), teamId: z.string(),   // UOA ids, must equal the enablement's external ids
      capturedAt: z.string().datetime(),
    }),
    toolListEtag: z.string().nullable(),
    lastSyncedAt: z.string().datetime().nullable(),
    lastAttemptAt: z.string().datetime().nullable(),
    health: z.enum(['ok', 'needs_reauthorization', 'unavailable']),
    healthReason: z.string().nullable(),       // 'uoa_refused' | 'deepcrm_unreachable' | 'deployment_fault' | 'malformed_list'
    healthRevision: z.number().int(),          // bumps on every health transition; the alert key
    counts: z.object({ tools: z.number().int(), explicit: z.number().int(), groups: z.number().int() }),
    guides: z.array(DeepCrmGuideTextSchema),   // identity-and-forwarding.md
  }),
}).strict()
```

Captured exactly as `captureScheduledLaunchOrigin` captures a schedule's
author: from the request's `uoaIdentity`, refused with `no_uoa_identity` when
the deployment signs and the session has none (the save then fails 401
`DEEPCRM_SIGN_IN_REQUIRED` — a team cannot be put on DeepCRM by a session that
cannot reach it).

## Sync and repair

`POST /api/integrations/products/deep-crm/sync` — body
`{ adoptIdentity?: boolean }`, team context required, caller must satisfy
`canConfigure` for the team (UOA team owner/admin or org admin):

| Outcome | Status | Body |
|---|---|---|
| synced (etag moved or not) | 200 | the `deep-crm` `IntegratedProductResponse` |
| the team's CRM is not DeepCRM | 409 `DEEP_CRM_NOT_TEAM_CRM` | — |
| caller not signed in with UOA for this team | 401 `DEEPCRM_SIGN_IN_REQUIRED` | — |
| caller may not configure the team | 403 `DEEP_CRM_SYNC_FORBIDDEN` | — |
| no app key or UOA signer on this instance | 503 `DEEP_CRM_UNAVAILABLE` | `details.reason: 'not_configured'` |
| DeepCRM unreachable / malformed list | 503 `DEEP_CRM_UNAVAILABLE` | `details.reason`; the projection is untouched |

`adoptIdentity: true` (Sync as me) replaces the sync identity with the
caller's before probing; the plain Refresh probes as the caller but leaves the
sync identity alone. Both are synchronous (one `tools/list`, well under the
10 s the Clients read uses; 20 s here).

The worker sweep and its outcomes are in [tool-sync.md](tool-sync.md) → "When
Nessie picks up a change". Health transitions follow
`capability-health-alerts.md`: classify into a state that names its remedy,
persist the reason, alert once per `healthRevision`. The alert
(`deep-crm-sync:<teamId>:<healthRevision>`, to organisation owners, generic
push body *"DeepCRM needs attention for <team>."*) opens
`/admin/apps/deep-crm`. Admin › Overview counts teams whose sync is
`needs_reauthorization` as it counts schedules in that state, opening the app
page; it is absent when nothing needs deciding.

## The products entry

`GET /api/integrations/products` — the `deep-crm` entry gains `crm` (present
only inside a team context, like `research` on `deep-water`):

```ts
crm: {
  state: 'ready' | 'not_selected' | 'not_synced' | 'needs_reauthorization' | 'unavailable',
  toolCount: number, explicitCount: number, groupCount: number,
  lastSyncedAt: string | null,
  health: { state: 'ok' | 'needs_reauthorization' | 'unavailable', reason: string | null, at: string | null },
  viewer: {
    canConfigure: boolean,              // the crm-authorities `canConfigure` rule for this team
    role: 'owner' | 'admin' | 'member' | null,   // the viewer's UOA team role (resolveRole's rule), for the approval card
    signedIn: boolean,                  // uoaIdentity with tokenVersion for this team
  },
  crmSettingsPath: '/comms/crm-settings',
}
```

| `state` | Meaning |
|---|---|
| `ready` | the team's CRM is DeepCRM, the projection exists, health `ok` |
| `not_selected` | the team's CRM is HubSpot or unset |
| `not_synced` | the team's CRM is DeepCRM but no projection exists — the team chose DeepCRM before this feature, or the row predates a migration; Sync as me repairs it |
| `needs_reauthorization` | projection exists; the sweep's identity no longer verifies |
| `unavailable` | this Nessie has no app key or UOA signer (`deps.deepCrmMcpIdentity` null), or DeepCRM could not be reached at the last attempt (the reason says which) |

## The existing production tenant

One production team is on DeepCRM today (its authority row exists; the tenant
was provisioned by the Clients save). No migration can probe on its behalf —
a probe needs a person. It lands in `not_synced`; the first owner or admin who
opens `/admin/apps/deep-crm` for that team is shown Sync as me, and the
authority save path handles every team from then on. The Clients CRM settings
page also shows the `not_synced` line with the same button for that team, so
nobody has to know the app page exists.

## The app page — `/admin/apps/deep-crm`

`AppDetailHero` branches on `app.slug === 'deep-crm'` to `DeepCrmTeamControls`
(`admin/src/components/features/deep-crm/DeepCrmTeamControls.tsx`), replacing
Connect as `DeepWaterTeamControls` does, reading `crm` from the products list
(`useDeepCrmReadiness`, `DeepCrmReadinessSchema` — the admin never re-derives
the verdict). To the row:

| `state` | Line | Controls (only when `viewer.canConfigure`) |
|---|---|---|
| `ready` | **On for <team>** · 75 tools in 8 groups · synced <relative time> | **Refresh tools** · link *Choose which tools each agent holds* → `?tab=agents` |
| `not_selected` | **Not this team's CRM.** <team> uses HubSpot / has not chosen a CRM. | link **Choose DeepCRM in Clients › CRM settings** → `/comms/crm-settings`; others read *"Ask a team owner or admin to choose DeepCRM as the team's CRM."* |
| `not_synced` | **DeepCRM is <team>'s CRM, but its tools have not been read yet.** | **Sync as me** (Sync becomes the standing sync identity; the button says so beneath: *"The list will be kept up to date as you."*) |
| `needs_reauthorization` | **Needs attention.** The list has not been refreshed since <time>: the sign-in it was kept up to date with no longer works. Agents keep the tools they have. | **Sync as me** |
| `unavailable` (not configured) | **Not set up on this Nessie.** DeepCRM needs an app key and UnlikeOtherAI sign-in on the server. | none (an operator's job; the deployment guide is linked) |
| `unavailable` (unreachable) | **DeepCRM could not be reached** at <time>. Agents keep the tools they have. | **Refresh tools** |

A pressed Refresh or Sync shows *"Reading DeepCRM's tools…"* on the button,
then the fresh line; a refusal shows its sentence under the button (`FormError`).
No confirmation dialog: neither action removes anything an agent holds except
what DeepCRM itself retired. The hero is one column at 390 px with the button
full width below the line.

Tabs: About (hero, capabilities: the eight groups with counts, links),
Agents (`AppAgentsWithAccess` → `AppAgentAccessList`, one partial-aware switch
per agent over the team instance's explicit rows + **Choose tools** per agent,
grants-and-picker.md), Manage (organisation administrators; Review new
capabilities is hidden for a managed product — the projection activates rows —
and Lock is offered as for any managed entry, which refuses). No Connect and
no Accounts tab: DeepCRM has no accounts.

Back: the app page is pushed from `/admin/apps`; Refresh and Sync are in-place
mutations; the Clients link pushes `/comms/crm-settings`, whose Back returns
here.

## The Clients CRM settings page

`CommsCrmSettingsPage` gains, under the DeepCRM radio when it is the saved
provider, one line from the products entry:

- `ready`: *"Agents use DeepCRM for this team as the person they act for.
  Choose which tools on each agent's Access tab."* with a link to
  `/admin/agents`.
- `not_synced`: *"Agents can use DeepCRM once its tools are read."* with
  **Sync as me** (same route, same button copy).
- `needs_reauthorization`: the app page's sentence with **Sync as me**.
- `unavailable`: the existing `settings.errors.deepCrmNotInstalled` copy.

The success line after a save that provisioned agent access:
*"DeepCRM is <team>'s CRM. Agents use it as the person they act for — choose
which tools on each agent's Access tab."* (`commsCrm:settings.deepCrmReadyAgents`).
