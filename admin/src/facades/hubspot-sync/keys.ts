/** Viewer identity includes organization and human; team is always an explicit child scope. */
export const hubSpotSyncKeys = {
  all: ['hubspot-sync'] as const,
  viewer: (viewer: string) => ['hubspot-sync', viewer] as const,
  settings: (viewer: string) => ['hubspot-sync', viewer, 'settings'] as const,
  schema: (viewer: string, team: string, group: string) =>
    ['hubspot-sync', viewer, team, 'schema', group] as const,
  items: (viewer: string, team: string, run: string, cursor: string) =>
    ['hubspot-sync', viewer, team, run, 'items', cursor] as const,
}
