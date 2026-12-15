import type { PrismaClient } from '@prisma/client'
import { recordOrganizationWideRead, type ConsumedSourceSink } from './execute/disclosure-basis.js'
import type { McpToolEntry } from './mcp-toolset.js'

/** The room a run answers in: whose organisation a shared connector reaches. */
type RunRoom = { id: string; organizationId: string }

/**
 * Record connector metadata or output before it enters a run.
 *
 * A connection installed for the whole organisation (`organization`, or the
 * org-bound `system` scope), or on one of its public rooms, is readable by
 * everyone in it, so it restricts no reply inside it; it is recorded as
 * organisation-wide (`recordOrganizationWideRead`) because an email recipient
 * is outside it. One on the run's own public room is exempt, like the room's
 * own history.
 */
export const recordMcpSourceScope = async (
  prisma: PrismaClient,
  sink: ConsumedSourceSink | undefined,
  scope: { scopeType: string; scopeId: string },
  room: RunRoom,
): Promise<void> => {
  if (!sink) return
  if (scope.scopeType === 'system' || scope.scopeType === 'organization') {
    recordOrganizationWideRead(sink, room)
    return
  }
  if (scope.scopeType === 'channel') {
    const channel = await prisma.channel.findUnique({ where: { id: scope.scopeId },
      select: { type: true, visibility: true } })
    if (channel?.type === 'standard' && channel.visibility === 'public') {
      recordOrganizationWideRead(sink, room, scope.scopeId)
      return
    }
  }
  sink.add(scope)
}

/** Where DeepCRM's answers carry records (identity-and-forwarding.md → "Disclosure (D11)"). */
const DEEP_CRM_RECORD_KEYS = [
  'record', 'records', 'hits', 'related', 'links', 'entries', 'items', 'candidates', 'duplicates',
] as const
const DEEP_CRM_PERSON_VISIBILITIES = new Set(['users', 'private'])
const DEEP_CRM_WALK_DEPTH = 6

const carriesPersonVisibleRecord = (value: unknown, depth: number): boolean => {
  if (depth > DEEP_CRM_WALK_DEPTH || !value || typeof value !== 'object') return false
  if (Array.isArray(value)) return value.some((item) => carriesPersonVisibleRecord(item, depth + 1))
  const entry = value as Record<string, unknown>
  if (typeof entry.visibility === 'string' && DEEP_CRM_PERSON_VISIBILITIES.has(entry.visibility)) return true
  return DEEP_CRM_RECORD_KEYS.some((key) => carriesPersonVisibleRecord(entry[key], depth + 1))
}

/**
 * The audience a DeepCRM answer adds beyond the connector's team scope.
 * DeepCRM redacts per person, so a record it shows only to named people
 * (`visibility` `users` or `private`) is the acting person's source: the
 * reply is theirs until a disclosure widens it. A team-visible answer adds
 * nothing — stamping the person on every answer would withhold every CRM
 * answer in a team room from everyone but the asker.
 */
export const deepCrmResultAudienceScopes = (
  structured: unknown,
  personUserId: string,
): Array<{ scopeType: 'user'; scopeId: string }> =>
  carriesPersonVisibleRecord(structured, 0) ? [{ scopeType: 'user', scopeId: personUserId }] : []

/**
 * The `tool_catalog` capabilities whose pages show connector-held material:
 * connected apps, and DeepCRM, whose pages carry the team's guides and
 * template registry beside its operations.
 */
export const isConnectorGuidePage = (capabilityId: unknown): boolean =>
  capabilityId === 'connected-apps' || capabilityId === 'deep-crm'

/** A paged service index exposes only the labels and operations on that page. */
export const recordMcpGuidePageSources = async (
  prisma: PrismaClient,
  sink: ConsumedSourceSink | undefined,
  entries: readonly McpToolEntry[],
  output: string,
  room: RunRoom,
): Promise<void> => {
  if (!sink) return
  type Metadata = { id?: string; capabilityId?: string }
  const page = JSON.parse(output) as { capabilityId?: string; operations?: Metadata[];
    matches?: Metadata[]; availableChildren?: Metadata[] }
  const metadata = [...(page.operations ?? []), ...(page.matches ?? []), ...(page.availableChildren ?? [])]
  const exposed = new Set(metadata.map((item) => item.id))
  // Every DeepCRM page is the team's: its groups and guides as much as its operations.
  const deepCrmPage = page.capabilityId === 'deep-crm'
    || metadata.some((item) => item.capabilityId === 'deep-crm')
  const scopes = new Map<string, { scopeType: string; scopeId: string }>()
  for (const entry of entries) {
    if (!(deepCrmPage && entry.deepCrm)
      && !exposed.has(entry.exposedName) && !exposed.has(`group:${entry.instanceId}`)) continue
    scopes.set(`${entry.scopeType}:${entry.scopeId}`, { scopeType: entry.scopeType,
      scopeId: entry.scopeId })
  }
  for (const scope of scopes.values()) await recordMcpSourceScope(prisma, sink, scope, room)
}

/** Loading exact schemas also discloses descriptions to the provider context. */
export const recordMcpLoadedSources = async (
  prisma: PrismaClient,
  sink: ConsumedSourceSink | undefined,
  entries: readonly McpToolEntry[],
  operationIds: unknown,
  room: RunRoom,
): Promise<void> => {
  if (!sink || !Array.isArray(operationIds)) return
  const ids = new Set(operationIds.filter((id): id is string => typeof id === 'string'))
  const scopes = new Map<string, { scopeType: string; scopeId: string }>()
  for (const entry of entries) {
    if (!ids.has(entry.exposedName)) continue
    scopes.set(`${entry.scopeType}:${entry.scopeId}`, { scopeType: entry.scopeType,
      scopeId: entry.scopeId })
  }
  for (const scope of scopes.values()) await recordMcpSourceScope(prisma, sink, scope, room)
}
