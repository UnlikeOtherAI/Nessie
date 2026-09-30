import type { Prisma } from '@prisma/client'
import { requireAdmittedTeamScope, TeamScopeError } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'

/** Product catalogues belong to the original Team; code descriptors have a fixed public kind. */
export const catalogTenancyWhere = (
  actorContext: Pick<AuthorizedActionContext, 'actor' | 'tenant'>,
): Prisma.McpCatalogEntryWhereInput => {
  const scope = requireAdmittedTeamScope()
  if (scope.organizationId !== actorContext.tenant.organizationId
    || scope.principalKind !== 'user' || scope.principalId !== actorContext.actor.actorId) throw new TeamScopeError()
  return { isolationState: 'active', OR: [
    { organizationId: scope.organizationId, teamId: scope.teamId, dataKind: 'TEAM_CATALOG_ENTRY' },
    { teamId: null, dataKind: 'PLATFORM_DESCRIPTOR', controlProvenanceDigest: { not: null },
      OR: [{ organizationId: null }, { organizationId: scope.organizationId }] },
  ] }
}

export const REDACTED = '[redacted]'

/**
 * Key names whose string values are secrets. `*Url` / `*Uri` / `*Id` suffixes
 * are excluded so `tokenUrl`, `authorizationUrl` and `clientId` survive — they
 * are the fields a reader legitimately needs to understand the connector.
 *
 * Exported because this is the instance's one definition of "secret-shaped
 * key". The audit trail asks the same question of its metadata and used to
 * answer it from a hand-listed set of exact names, which let `clientSecret`,
 * `webhookSecret` and `apiToken` through the guard that most directly targets
 * audit output.
 */
export const isSecretKey = (key: string): boolean => {
  const normalized = key.toLowerCase()
  if (
    normalized.endsWith('url')
    || normalized.endsWith('uri')
    || normalized.endsWith('id')
  ) {
    return false
  }
  return /secret|password|token|apikey|api[-_]?key|^authorization$|credential|private[-_]?key/
    .test(normalized)
}

/**
 * Replace secret-valued strings anywhere in a config object. Applied to catalog
 * rows on the way out of the API: a published store entry is readable by every
 * member of the instance, so an API key sitting in `defaultTransportConfig`
 * headers would otherwise be handed to all of them.
 */
export const redactConfigSecrets = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(redactConfigSecrets)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entryValue]) =>
        isSecretKey(key) && typeof entryValue === 'string'
          ? [key, REDACTED]
          : [key, redactConfigSecrets(entryValue)],
      ),
    )
  }
  return value
}
