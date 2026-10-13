/**
 * Where an import can read people from besides a file
 * (docs/standards/comms-contact-lists.md → "Import sources"). `scope` is the
 * person, organisation and team, so a switched account never sees another's.
 */
export const commsImportSourceKeys = {
  all: ['comms-import-sources'] as const,
  options: (scope: string) => ['comms-import-sources', 'options', scope] as const,
  session: (scope: string, id: string) => ['comms-import-sources', 'session', scope, id] as const,
  audiences: (scope: string, id: string) => ['comms-import-sources', 'audiences', scope, id] as const,
  hubspotLists: (scope: string) => ['comms-import-sources', 'hubspot-lists', scope] as const,
}
