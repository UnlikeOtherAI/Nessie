import type { AgentListingAppNeed, AppDetailRecord, AuthorizedActionContext } from '@nessie/schemas'

import type { AgentStoreDeps } from '../authority.js'

/**
 * The App Store's one-app read, as the store needs it. It lives in
 * `@nessie/mcp-manage`, which depends on this package, so each process passes
 * its `getStoreApp` in rather than this package importing it.
 */
export type AgentStoreAppReader = (
  actor: AuthorizedActionContext,
  catalogueKey: string,
) => Promise<Pick<AppDetailRecord, 'connections' | 'displayName' | 'slug'> | null>

/**
 * Declared apps resolved for the actor's selected team through the App
 * Store's own read: the route's install plan and the hire tool's plan read
 * the same states from one mapping.
 */
export const createAgentStoreAppNeedsResolver = (
  readApp: AgentStoreAppReader,
): AgentStoreDeps['resolveAppNeeds'] => (actor, apps) => Promise.all(apps.map(async (app) => {
  const record = await readApp(actor, app.catalogueKey)
  if (!record) {
    return { appSlug: null, catalogueKey: app.catalogueKey, name: app.name, state: 'unavailable' as const }
  }
  return {
    appSlug: record.slug,
    catalogueKey: app.catalogueKey,
    name: record.displayName,
    state: record.connections.some((connection) => connection.status === 'connected')
      ? 'connected' as const
      : 'connectable' as const,
  } satisfies AgentListingAppNeed
}))
