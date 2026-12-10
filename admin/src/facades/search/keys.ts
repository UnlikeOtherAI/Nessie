import type { EntitySearchMode, SearchKind } from '@nessie/schemas'

export const searchKeys = {
  all: ['search'] as const,
  results: (query: string, mode: EntitySearchMode, kinds?: readonly SearchKind[]) =>
    [...searchKeys.all, 'results', { query, mode, kinds }] as const,
}
