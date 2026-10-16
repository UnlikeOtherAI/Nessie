/**
 * Contacts (docs/plans/2026-09-28-comms/contact-identities/api.md §5): the
 * list, its counts, one contact, the Merge into… search and the suggestions
 * all sit under one root, so a merge, a link or a dismissal refreshes every
 * one of them at once.
 */
export const commsContactKeys = {
  all: ['comms-contacts'] as const,
  /**
   * One list view — `people`, `unlinked` or `list` (one of the team's lists);
   * `usePagedList` appends the resolved page to this.
   */
  list: (view: 'people' | 'unlinked' | 'list') => ['comms-contacts', 'list', view] as const,
  /** The few newest contacts not in the CRM yet that People shows above its table. */
  unlinkedPreview: (teamId: string, q: string, endpointId: string) =>
    ['comms-contacts', 'list', 'unlinked', 'preview', teamId, q, endpointId] as const,
  counts: (teamId: string) => ['comms-contacts', 'counts', teamId] as const,
  detail: (contactId: string) => ['comms-contacts', 'detail', contactId] as const,
  search: (teamId: string, query: string) => ['comms-contacts', 'search', teamId, query] as const,
  suggestions: (teamId: string, status: string, page: number, limit: number) =>
    ['comms-contacts', 'suggestions', teamId, status, page, limit] as const,
  recordAssignments: (identity: string | undefined, key: unknown) =>
    ['comms-contacts', 'record-assignments', identity, key] as const,
}
