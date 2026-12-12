import { z } from 'zod'
import { AuthorizedActionContextSchema } from '@nessie/executor-protocol/access-context'

/**
 * DeepCRM as a source of agent tools (docs/plans/2026-09-28-deepcrm-agent-tools).
 *
 * The tool set is DeepCRM's own `tools/list`, projected; these are the shapes
 * the API, the worker and the admin exchange about it: the group and access
 * class DeepCRM puts on each tool, the team's sync state, the member-safe
 * agent-tools read, the products-list readiness block, and the approval
 * continuation that re-issues a call as the person who decided.
 */

/** The `IntegratedProduct` slug and the catalog entry's name (D12). */
export const DEEP_CRM_PRODUCT_SLUG = 'deep-crm'

/**
 * A DeepCRM tool group, from `_meta["live.deepcrm/group"]`. The id is stable
 * across label changes; the picker orders groups by `order`, labels them by
 * `label`, and Nessie never holds a group table of its own.
 */
export const DeepCrmToolGroupSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
  label: z.string().min(1).max(60),
  order: z.number().int().min(0).max(999),
}).strict()
export type DeepCrmToolGroup = z.infer<typeof DeepCrmToolGroupSchema>

/**
 * `_meta["live.deepcrm/access"]`: `standard` is on by default (deny-mode),
 * `explicit` is off until an owner grants it (allow-mode).
 */
export const DeepCrmToolAccessSchema = z.enum(['standard', 'explicit'])
export type DeepCrmToolAccess = z.infer<typeof DeepCrmToolAccessSchema>

/**
 * The class a projected DeepCRM registry row carries at `metadata.deepCrm`.
 * `group: null` means DeepCRM named none (drawn as "Other"); a tool with no
 * or an unreadable access class is `explicit`, never on by default.
 */
export const DeepCrmToolClassSchema = z.object({
  group: DeepCrmToolGroupSchema.nullable(),
  access: DeepCrmToolAccessSchema,
}).strict()
export type DeepCrmToolClass = z.infer<typeof DeepCrmToolClassSchema>

/** Where a projected registry row keeps its DeepCRM class, beside the descriptor annotations. */
export const DEEP_CRM_TOOL_CLASS_METADATA_KEY = 'deepCrm'

/**
 * The class a projected row was stored with. A row written before classes
 * were stored reads as its explicit-grant marker says, with no group. Here so
 * every reader of a registry row — the grant writer, the Access tab's read,
 * the Designer's catalogue — reads it one way.
 */
export const deepCrmToolClassFromMetadata = (metadata: unknown): DeepCrmToolClass => {
  const record = metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? metadata as Record<string, unknown>
    : {}
  const stored = DeepCrmToolClassSchema.safeParse(record[DEEP_CRM_TOOL_CLASS_METADATA_KEY])
  if (stored.success) return stored.data
  return { group: null, access: record.requiresExplicitGrant === true ? 'explicit' : 'standard' }
}

/** Stored guide text is capped at 32 KiB of UTF-8; longer is truncated with a marker. */
export const DEEP_CRM_GUIDE_TEXT_MAX_BYTES = 32 * 1024

const utf8Bytes = (value: string): number => new TextEncoder().encode(value).length

/**
 * One guide a sync read from DeepCRM — `crm://help/*`, `crm://templates` or a
 * prompt with `crm_` rewritten to `mcp_crm_` — as `tool_catalog` pages it.
 */
export const DeepCrmGuideTextSchema = z.object({
  /** `filtering`, `limits`, `templates`, `playbook-qualify-lead`, … */
  id: z.string().regex(/^[a-z][a-z0-9-]{0,79}$/),
  title: z.string().min(1).max(200),
  text: z.string().refine(
    (value) => utf8Bytes(value) <= DEEP_CRM_GUIDE_TEXT_MAX_BYTES,
    { message: `Guide text is limited to ${DEEP_CRM_GUIDE_TEXT_MAX_BYTES} bytes.` },
  ),
  etag: z.string().nullable(),
}).strict()
export type DeepCrmGuideText = z.infer<typeof DeepCrmGuideTextSchema>

export const DeepCrmSyncHealthSchema = z.enum(['ok', 'needs_reauthorization', 'unavailable'])
export type DeepCrmSyncHealth = z.infer<typeof DeepCrmSyncHealthSchema>

/**
 * The reasons a sync records today. The stored field stays a string so a new
 * reason is a writer's change, not a contract change; readers must still
 * draw an unknown one.
 */
export const DEEP_CRM_SYNC_HEALTH_REASONS = [
  'uoa_refused',
  'deepcrm_unreachable',
  'deployment_fault',
  'malformed_list',
  /** This Nessie holds no DeepCRM app key or UOA signer: said by the `crm` block, never stored. */
  'not_configured',
] as const
export type DeepCrmSyncHealthReason = (typeof DEEP_CRM_SYNC_HEALTH_REASONS)[number]

/**
 * `ProductTeamEnablement.metadata` for `productSlug: 'deep-crm'`: the one
 * switch is the team's CRM authority, and `sync` is who keeps the tool list
 * current and how that went.
 */
export const DeepCrmSyncStateSchema = z.object({
  authority: z.literal('comms_crm_authority'),
  sync: z.object({
    /** The sync identity: who the six-hourly sweep signs as. */
    identity: z.object({
      userId: z.string().uuid(),
      subject: z.string().min(1),
      tokenVersion: z.number().int().nonnegative(),
      /** UOA ids; equal to the enablement's external ids. */
      organizationId: z.string().min(1),
      teamId: z.string().min(1),
      capturedAt: z.string().datetime(),
      /** Exact original setup/sync source; old rows require explicit Sync as me. */
      authorizerOrigin: AuthorizedActionContextSchema.optional(),
    }).strict(),
    toolListEtag: z.string().nullable(),
    lastSyncedAt: z.string().datetime().nullable(),
    lastAttemptAt: z.string().datetime().nullable(),
    health: DeepCrmSyncHealthSchema,
    healthReason: z.string().nullable(),
    /** Bumps on every health transition; the owners' alert is keyed on it. */
    healthRevision: z.number().int().nonnegative(),
    counts: z.object({
      tools: z.number().int().nonnegative(),
      explicit: z.number().int().nonnegative(),
      groups: z.number().int().nonnegative(),
    }).strict(),
    guides: z.array(DeepCrmGuideTextSchema),
  }).strict(),
}).strict()
export type DeepCrmSyncState = z.infer<typeof DeepCrmSyncStateSchema>

/**
 * `GET /api/v1/integrations/products/deep-crm/agent-tools?agentId=` — member-safe,
 * assembled field by field: no endpoint, credential reference or transport
 * config can appear in it. `enabled` is the worker's verdict for this agent.
 */
export const DeepCrmAgentToolsResponseSchema = z.object({
  agentId: z.string().uuid(),
  agentKind: z.enum(['personal_assistant', 'shared']),
  /** The caller is an organisation owner or admin: explicit rows may be written. */
  viewerCanGrant: z.boolean(),
  /** The caller may edit the agent: standard rows may be switched. */
  viewerCanEdit: z.boolean(),
  teams: z.array(z.object({
    teamId: z.string().uuid(),
    teamName: z.string().nullable(),
    instanceId: z.string().uuid(),
    lastSyncedAt: z.string().datetime().nullable(),
    counts: z.object({
      tools: z.number().int().nonnegative(),
      enabled: z.number().int().nonnegative(),
      explicit: z.number().int().nonnegative(),
    }).strict(),
    groups: z.array(z.object({
      id: z.string(),
      label: z.string(),
      order: z.number().int(),
      counts: z.object({
        tools: z.number().int().nonnegative(),
        enabled: z.number().int().nonnegative(),
      }).strict(),
      tools: z.array(z.object({
        registryEntryId: z.string().uuid(),
        /** DeepCRM's name, e.g. `crm_record_get`. */
        name: z.string(),
        /** What the model calls, e.g. `mcp_crm_record_get`. */
        exposedName: z.string(),
        /** DeepCRM's description, summarised to 240 characters. */
        description: z.string(),
        access: DeepCrmToolAccessSchema,
        enabled: z.boolean(),
        /** Provider-declared, pinned descriptor annotation; missing annotations never establish readback. */
        readOnly: z.boolean().optional(),
        /** Explicit only: a grant exists but its fingerprint is stale. Drawn as off, with why. */
        stale: z.boolean(),
      }).strict()),
    }).strict()),
  }).strict()),
}).strict()
export type DeepCrmAgentToolsResponse = z.infer<typeof DeepCrmAgentToolsResponseSchema>

/**
 * `GET /api/v1/integrations/products/deep-crm/tool-groups` — what the session
 * team's DeepCRM offers agents, group by group, for the app page's About tab.
 * The Access tab's rows and grouping, with no agent: counts and DeepCRM's own
 * group labels, nothing else. `team` is null when the team's tools have not
 * been read, or outside a team the caller can see.
 */
export const DeepCrmToolGroupsResponseSchema = z.object({
  team: z.object({
    teamId: z.string().uuid(),
    teamName: z.string().nullable(),
    lastSyncedAt: z.string().datetime().nullable(),
    counts: z.object({
      tools: z.number().int().nonnegative(),
      explicit: z.number().int().nonnegative(),
    }).strict(),
    groups: z.array(z.object({
      id: z.string(),
      label: z.string(),
      order: z.number().int(),
      counts: z.object({
        tools: z.number().int().nonnegative(),
        explicit: z.number().int().nonnegative(),
      }).strict(),
    }).strict()),
  }).strict().nullable(),
}).strict()
export type DeepCrmToolGroupsResponse = z.infer<typeof DeepCrmToolGroupsResponseSchema>

export const DeepCrmReadinessStateSchema = z.enum([
  'ready',
  'not_selected',
  'not_synced',
  'needs_reauthorization',
  'unavailable',
])
export type DeepCrmReadinessState = z.infer<typeof DeepCrmReadinessStateSchema>

/**
 * The `crm` block on the `deep-crm` products entry, present only inside a team
 * context. Every DeepCRM surface reads the verdict here and never re-derives it.
 */
export const DeepCrmReadinessSchema = z.object({
  state: DeepCrmReadinessStateSchema,
  toolCount: z.number().int().nonnegative(),
  explicitCount: z.number().int().nonnegative(),
  groupCount: z.number().int().nonnegative(),
  lastSyncedAt: z.string().datetime().nullable(),
  health: z.object({
    state: DeepCrmSyncHealthSchema,
    reason: z.string().nullable(),
    at: z.string().datetime().nullable(),
  }).strict(),
  viewer: z.object({
    /** The crm-authorities `canConfigure` rule for this team. */
    canConfigure: z.boolean(),
    /** The viewer's live UOA team role, for the approval card. */
    role: z.enum(['owner', 'admin', 'member']).nullable(),
    /** A UOA identity with a token version for this team. */
    signedIn: z.boolean(),
  }).strict(),
  crmSettingsPath: z.literal('/comms/crm-settings'),
}).strict()
export type DeepCrmReadiness = z.infer<typeof DeepCrmReadinessSchema>

/** Which of DeepCRM's two elicitations a request answers. */
export const DeepCrmApprovalKindSchema = z.enum(['confirm', 'approval'])
export type DeepCrmApprovalKind = z.infer<typeof DeepCrmApprovalKindSchema>

/**
 * `ApprovalRequest.context.deepCrm` — what the card shows a person. DeepCRM's
 * words verbatim. Person and team names are response-only live projections;
 * persisted requests retain their stable references and null labels.
 */
export const DeepCrmApprovalContextSchema = z.object({
  kind: DeepCrmApprovalKindSchema,
  /** DeepCRM's elicitation message. */
  message: z.string(),
  tool: z.string().min(1),
  exposedName: z.string().min(1),
  requiredRole: z.enum(['admin', 'owner']).nullable(),
  requesterUserId: z.string().uuid(),
  requesterName: z.string().nullable(),
  agentName: z.string(),
  teamId: z.string().uuid(),
  teamName: z.string().nullable(),
  /** The run log's own summary of the arguments. */
  argumentsSummary: z.string(),
}).strict()
export type DeepCrmApprovalContext = z.infer<typeof DeepCrmApprovalContextSchema>

/**
 * `ApprovalRequest.resumeState.deepCrm` — server-only: the frozen call and the
 * opaque state DeepCRM must see echoed on the continuation.
 */
export const DeepCrmApprovalResumeStateSchema = z.object({
  instanceId: z.string().uuid(),
  registryEntryId: z.string().uuid(),
  descriptorFingerprint: z.string().min(1),
  tool: z.string().min(1),
  exposedName: z.string().min(1),
  /** The frozen arguments the continuation re-sends. */
  args: z.record(z.unknown()),
  /** The `inputRequests` key DeepCRM asked under. */
  requestKey: DeepCrmApprovalKindSchema,
  /** The elicitation's `requestedSchema`. */
  requestedSchema: z.record(z.unknown()),
  /** DeepCRM's AEAD blob, echoed verbatim. */
  requestState: z.string().min(1),
  externalOrgId: z.string().min(1),
  externalTeamId: z.string().min(1),
}).strict()
export type DeepCrmApprovalResumeState = z.infer<typeof DeepCrmApprovalResumeStateSchema>

/**
 * `RunExecuteJobPayload.deepCrmContinuation`: the decision a resumed run
 * re-issues its parked DeepCRM call with, once, before any model turn.
 */
export const DeepCrmContinuationSchema = z.object({
  approvalId: z.string().uuid(),
  decision: z.enum(['approved', 'rejected']),
  note: z.string().max(2000).optional(),
}).strict()
export type DeepCrmContinuation = z.infer<typeof DeepCrmContinuationSchema>
