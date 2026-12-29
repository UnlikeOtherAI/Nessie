import type { ApprovalRequestRecord, DeepCrmApprovalContext, DeepCrmReadiness, TeamDirectoryRecord } from '@nessie/schemas'

import { DEEP_CRM_GROUPS } from './fixture-tools'

/**
 * Who and what the DeepCRM fixture is about: one organisation with two teams
 * (Sales and Support), four people, three agents and the DeepCRM verdicts each
 * scenario starts from. The server half (`fixture-server.ts`) answers from
 * these; nothing here talks to a network.
 */

export const ORG = '70000000-0000-4000-8000-000000000001'
export const PROJECT = '70000000-0000-4000-8000-000000000004'
export const SALES = '70000000-0000-4000-8000-000000000002'
export const SUPPORT = '70000000-0000-4000-8000-000000000003'
export const SALES_INSTANCE = '70000000-0000-4000-8000-000000000030'
export const SUPPORT_INSTANCE = '70000000-0000-4000-8000-000000000031'
export const AGENT = '70000000-0000-4000-8000-000000000020'
export const OUTREACH_AGENT = '70000000-0000-4000-8000-000000000021'
export const PA = '70000000-0000-4000-8000-000000000022'

export type Person = { id: string; name: string; email: string }
export const PETRA: Person = { email: 'petra@example.test', id: '70000000-0000-4000-8000-000000000010', name: 'Petra' }
export const JANA: Person = { email: 'jana@example.test', id: '70000000-0000-4000-8000-000000000012', name: 'Jana' }
export const ONDREJ: Person = { email: 'ondrej@example.test', id: '70000000-0000-4000-8000-000000000011', name: 'Ondrej' }
export const MIRA: Person = { email: 'mira@example.test', id: '70000000-0000-4000-8000-000000000013', name: 'Mira' }
export const PEOPLE = [PETRA, JANA, ONDREJ, MIRA]

/**
 * `?viewer=`: who is signed in, their organisation role, their live UOA team
 * role and whether their session carries a UOA sign-in for Sales. `signed-out`
 * is Jana on a session without one.
 */
export type Viewer = 'owner' | 'admin' | 'member' | 'requester' | 'signed-out'
export const VIEWERS: Record<Viewer, { person: Person; orgRole: 'owner' | 'admin' | 'member';
  teamRole: 'owner' | 'admin' | 'member'; signedIn: boolean }> = {
  owner: { orgRole: 'owner', person: PETRA, signedIn: true, teamRole: 'owner' },
  admin: { orgRole: 'admin', person: JANA, signedIn: true, teamRole: 'admin' },
  member: { orgRole: 'member', person: MIRA, signedIn: true, teamRole: 'member' },
  requester: { orgRole: 'member', person: ONDREJ, signedIn: true, teamRole: 'member' },
  'signed-out': { orgRole: 'admin', person: JANA, signedIn: false, teamRole: 'admin' },
}

export const NOW = Date.now()
export const ago = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString()

/** The session's team directory is independent of how many teams have DeepCRM set up. */
export const TEAM_DIRECTORY: TeamDirectoryRecord[] = [
  { id: SALES, name: 'Sales', projectId: PROJECT },
  { id: SUPPORT, name: 'Support', projectId: '70000000-0000-4000-8000-000000000005' },
].map(team => ({
  ...team, createdAt: ago(1440), externallyManaged: true, memberCount: null, callProvider: 'jitsi' as const,
  callProviderAvailability: { google_meet: false, jitsi: false, microsoft_teams: false },
}))

/** A fixture uuid with a readable tail: `rowId(1, 7)` is Sales' seventh tool. */
export const rowId = (team: number, index: number): string =>
  `7100000${team}-0000-4000-8000-${String(index).padStart(12, '0')}`

export type Holdings = { granted: Set<string>; stale: Set<string>; standardOn: Set<string> }

/**
 * What the Sales Assistant holds in Sales at rest: DeepCRM's standard tools
 * are on unless its policy says `false`, and an explicit tool is on only with
 * a current grant. Twelve of the 75 — one Schema read, most of Records, two
 * activities and one granted pipeline tool — with one explicit grant DeepCRM's
 * change made stale.
 */
export const salesHoldings = (): Holdings => ({
  granted: new Set(['crm_pipeline_define']),
  stale: new Set(['crm_attribute_archive']),
  standardOn: new Set([
    'crm_schema_get',
    'crm_record_create', 'crm_record_update', 'crm_record_assert', 'crm_record_get', 'crm_records_query',
    'crm_records_count', 'crm_records_get_many', 'crm_record_history',
    'crm_activity_log', 'crm_note_add',
  ]),
})

/** Support has the whole standard set on and no explicit grant: 47 of 75. */
export const supportHoldings = (): Holdings => ({
  granted: new Set<string>(),
  stale: new Set<string>(),
  standardOn: new Set(DEEP_CRM_GROUPS.flatMap((group) =>
    group.tools.filter(([, access]) => access === 'standard').map(([name]) => name))),
})

/** The Personal Assistant holds every tool: the projection grants it each explicit row. */
export const everythingHoldings = (): Holdings => ({
  granted: new Set(DEEP_CRM_GROUPS.flatMap((group) => group.tools.map(([name]) => name))),
  stale: new Set<string>(),
  standardOn: new Set(DEEP_CRM_GROUPS.flatMap((group) => group.tools.map(([name]) => name))),
})

/** `?state=`: the products list's `crm` verdict for the session's team. */
export const readinessFor = (state: string, viewer: Viewer): DeepCrmReadiness => {
  const standing = VIEWERS[viewer]
  const base: DeepCrmReadiness = {
    crmSettingsPath: '/comms/crm-settings',
    explicitCount: 28,
    groupCount: 8,
    health: { at: ago(5), reason: null, state: 'ok' },
    lastSyncedAt: ago(5),
    state: 'ready',
    toolCount: 75,
    viewer: {
      canConfigure: standing.teamRole !== 'member',
      role: standing.teamRole,
      signedIn: standing.signedIn,
    },
  }
  switch (state) {
    case 'not_selected':
      return { ...base, explicitCount: 0, groupCount: 0, lastSyncedAt: null, state: 'not_selected', toolCount: 0 }
    case 'not_synced':
      return { ...base, explicitCount: 0, groupCount: 0, lastSyncedAt: null, state: 'not_synced', toolCount: 0 }
    case 'needs_reauthorization':
      return {
        ...base,
        health: { at: ago(60), reason: 'uoa_refused', state: 'needs_reauthorization' },
        lastSyncedAt: ago(60 * 26),
        state: 'needs_reauthorization',
      }
    case 'unavailable_config':
      return {
        ...base,
        health: { at: null, reason: 'not_configured', state: 'unavailable' },
        lastSyncedAt: null,
        state: 'unavailable',
      }
    case 'unavailable_down':
      return { ...base, health: { at: ago(12), reason: 'deepcrm_unreachable', state: 'unavailable' },
        state: 'unavailable' }
    default:
      return base
  }
}

// ─── Approval cards ─────────────────────────────────────────────────────────

const merge = (overrides: Partial<DeepCrmApprovalContext> = {}): DeepCrmApprovalContext => ({
  agentName: 'Sales Assistant',
  argumentsSummary: 'survivor_id: rec_8f2c, merged_ids: [rec_1a7d]',
  exposedName: 'mcp_crm_merge_records',
  kind: 'approval',
  message: "Approve merging 'Anna Novak' (B) into 'Anna Nováková' (A)?",
  requesterName: ONDREJ.name,
  requesterUserId: ONDREJ.id,
  requiredRole: 'admin',
  teamId: SALES,
  teamName: 'Sales',
  tool: 'crm_merge_records',
  ...overrides,
})

const archive = (overrides: Partial<DeepCrmApprovalContext> = {}): DeepCrmApprovalContext => merge({
  argumentsSummary: 'object_type: person, attribute: fax_number',
  exposedName: 'mcp_crm_attribute_archive',
  kind: 'confirm',
  message: 'Archiving fax_number hides its values on 214 records. Continue?',
  requiredRole: null,
  tool: 'crm_attribute_archive',
  ...overrides,
})

export type ApprovalCase = {
  /** The card's name in the runner (`data-case`). */
  name: string
  id: string
  deepCrm: DeepCrmApprovalContext
  status: 'pending' | 'approved' | 'rejected' | 'expired'
  resolverId?: string
  note?: string | null
  /** How long the request may wait: DeepCRM's own TTLs less a margin (23 h, 14 min). */
  ttlMinutes?: number
}

export const APPROVAL_CASES: ApprovalCase[] = [
  { deepCrm: merge(), id: '72000000-0000-4000-8000-000000000001', name: 'merge-pending', status: 'pending' },
  {
    deepCrm: merge({
      argumentsSummary: 'record_id: rec_22b1', exposedName: 'mcp_crm_record_erase',
      message: 'Erase Anna Novak and every change to her record? This cannot be undone.',
      requiredRole: 'owner', tool: 'crm_record_erase',
    }),
    id: '72000000-0000-4000-8000-000000000002', name: 'erase-pending', status: 'pending',
  },
  { deepCrm: archive(), id: '72000000-0000-4000-8000-000000000003', name: 'confirm-pending', status: 'pending',
    ttlMinutes: 14 },
  { deepCrm: merge(), id: '72000000-0000-4000-8000-000000000004', name: 'approved', resolverId: JANA.id,
    status: 'approved' },
  { deepCrm: merge(), id: '72000000-0000-4000-8000-000000000005', name: 'rejected',
    note: 'These are two different people — check the birth dates.', resolverId: JANA.id, status: 'rejected' },
  { deepCrm: merge(), id: '72000000-0000-4000-8000-000000000006', name: 'expired', status: 'expired' },
  { deepCrm: merge(), id: '72000000-0000-4000-8000-000000000007', name: 'tool-changed', note: 'tool_changed',
    status: 'expired' },
  { deepCrm: merge(), id: '72000000-0000-4000-8000-000000000008', name: 'team-off', note: 'team_off',
    status: 'expired' },
  { deepCrm: archive(), id: '72000000-0000-4000-8000-000000000009', name: 'confirmed', resolverId: ONDREJ.id,
    status: 'approved', ttlMinutes: 14 },
  { deepCrm: archive(), id: '72000000-0000-4000-8000-000000000010', name: 'declined', resolverId: ONDREJ.id,
    status: 'rejected', ttlMinutes: 14 },
]

/** One request as `GET /api/v1/workflows/approvals/:id` returns it; created 90 minutes ago, decided 40 minutes ago. */
export const approvalRecord = (entry: ApprovalCase): ApprovalRequestRecord => {
  const created = NOW - 90 * 60_000
  const decided = entry.status !== 'pending'
  return {
    action: 'deepcrm.tool.continue',
    agentAccessCredentialId: null,
    agentId: AGENT,
    channelId: '70000000-0000-4000-8000-000000000040',
    context: { deepCrm: entry.deepCrm },
    createdAt: new Date(created).toISOString(),
    expiresAt: new Date(created + (entry.ttlMinutes ?? 23 * 60) * 60_000).toISOString(),
    id: entry.id,
    organizationId: ORG,
    projectId: PROJECT,
    reason: entry.deepCrm.message,
    requesterId: AGENT,
    requiredApproverRole: null,
    resolution: decided ? entry.status : null,
    resolutionNote: entry.note ?? null,
    resolvedAt: decided ? ago(40) : null,
    resolverId: entry.resolverId ?? null,
    runId: '70000000-0000-4000-8000-000000000050',
    status: entry.status,
    taskId: null,
    teamId: SALES,
    toolName: entry.deepCrm.tool,
    updatedAt: decided ? ago(40) : ago(90),
  }
}
