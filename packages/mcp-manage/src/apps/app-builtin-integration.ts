import type { CommsProvider, Prisma, PrismaClient } from '@prisma/client'
import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { approvedGoogleCapabilities, listOwnedCommsConnectionStates } from '@nessie/team-admin'
import {
  integrationPath,
  McpBuiltinTransportConfigSchema,
  type AppConnectionStatus,
  type AuthorizedActionContext,
  type GoogleCapabilityId,
  type IntegrationSlug,
} from '@nessie/schemas'

/**
 * Built-in apps: catalogue rows that list one of Nessie's own connectors
 * (`McpBuiltinTransportConfig`, docs/standards/app-store.md → "Built-in
 * apps"). The row is how a person finds the connector on Apps and how an
 * agent offers it; the connector's Integrations page still does the
 * connecting, and its account is the only record of the connection.
 */

/** The Integrations page a catalogue row's default transport names, or null for any other app. */
export const builtinIntegrationOf = (defaultTransportConfig: unknown): IntegrationSlug | null => {
  const parsed = McpBuiltinTransportConfigSchema.safeParse(defaultTransportConfig)
  return parsed.success ? parsed.data.integration : null
}

const googleCapabilitiesOf = (defaultTransportConfig: unknown): readonly GoogleCapabilityId[] => {
  const parsed = McpBuiltinTransportConfigSchema.safeParse(defaultTransportConfig)
  return parsed.success ? parsed.data.googleCapabilities ?? [] : []
}

/**
 * Which connected-accounts store holds an integration's account. Only the
 * stores a built-in row reads are named; an integration absent here never
 * reads as connected.
 */
const COMMS_PROVIDER_OF: Partial<Record<IntegrationSlug, CommsProvider>> = {
  'google-workspace': 'google',
  'microsoft-365': 'microsoft',
  slack: 'slack',
}

/**
 * A comms account's status in the store's vocabulary. A disconnected account
 * is kept as a row but reads nothing, so it is not a connection.
 */
const COMMS_CONNECTION_STATUS: Record<string, AppConnectionStatus | null> = {
  active: 'connected',
  needs_reauthorization: 'expired',
  error: 'error',
  disconnected: null,
}

export type BuiltinApp = {
  id: string
  integration: IntegrationSlug
  /** A Google product's capabilities, from its manifest file via its transport; absent or empty for any other app. */
  googleCapabilities?: readonly GoogleCapabilityId[]
}

/**
 * The built-in rows inside `where`. Only an instance-wide row may name an
 * integration: an organisation cannot author the arm, and this read does not
 * trust one that somehow carries it.
 */
export const loadBuiltinApps = async (
  prisma: Pick<PrismaClient, 'mcpCatalogEntry'>,
  where: Prisma.McpCatalogEntryWhereInput,
): Promise<BuiltinApp[]> => {
  const rows = await prisma.mcpCatalogEntry.findMany({
    where: { AND: [where, { distribution: 'builtin', organizationId: null }] },
    select: { id: true, defaultTransportConfig: true },
  })
  return rows.flatMap((row) => {
    const integration = builtinIntegrationOf(row.defaultTransportConfig)
    return integration
      ? [{ id: row.id, integration, googleCapabilities: googleCapabilitiesOf(row.defaultTransportConfig) }]
      : []
  })
}

/**
 * The caller's own accounts behind each built-in app, read through the same
 * ownership predicate as Connected accounts (`GET /api/v1/identity/accounts`): the
 * caller's own, in the selected team only. Nothing is copied; with no team
 * selected nothing is connected.
 */
export const loadBuiltinConnectionStatuses = async (
  prisma: Pick<PrismaClient, 'commsConnection'>,
  actorContext: AuthorizedActionContext,
  apps: readonly BuiltinApp[],
): Promise<Map<string, AppConnectionStatus[]>> => {
  const byApp = new Map<string, AppConnectionStatus[]>()
  const teamId = selectedTeamIdOf(actorContext.tenant)
  if (apps.length === 0 || actorContext.actor.actorType !== 'user' || !isSelectedTeam(teamId)) return byApp
  const accounts = await listOwnedCommsConnectionStates(prisma, {
    organizationId: actorContext.tenant.organizationId,
    teamId,
    userId: actorContext.actor.actorId,
  })
  for (const app of apps) {
    const provider = COMMS_PROVIDER_OF[app.integration]
    const statuses = accounts.flatMap((account) => {
      const status = account.provider === provider ? COMMS_CONNECTION_STATUS[account.status] : null
      return status ? [status] : []
    })
    if (statuses.length > 0) byApp.set(app.id, statuses)
  }
  return byApp
}

/** The page a built-in app's Connect opens, Nessie-relative. */
export const builtinIntegrationPaths = (apps: readonly BuiltinApp[]): Map<string, string> =>
  new Map(apps.map((app) => [app.id, integrationPath(app.integration)]))

/**
 * The built-in Google products none of whose capabilities the operator has
 * approved for this installation's Google sign-in
 * (`approvedGoogleCapabilities`): their rows say not available yet instead of
 * offering Connect, because every permission they would ask for is refused.
 */
export const builtinAppsNotEnabled = (
  apps: readonly BuiltinApp[],
  approved: ReadonlySet<GoogleCapabilityId> = approvedGoogleCapabilities(),
): Set<string> => new Set(apps
  .filter((app) => (app.googleCapabilities?.length ?? 0) > 0
    && !app.googleCapabilities?.some((id) => approved.has(id)))
  .map((app) => app.id))
