import { parseExactReferences, type EntitySearchGenerator, type GeneratorOutcome, type SearchHit } from '@nessie/retrieval'
import { buildEntityPath, encodeCompositeEntityId, type AuthorizedActionContext,
  type SearchSourceCoverage } from '@nessie/schemas'

import type { createCrmRecordService } from './service.js'

/**
 * CRM records through DeepCRM in the shared search
 * (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, decision D6).
 *
 * The only call is DeepCRM's `crm_records_query` with a name filter, signed as
 * the reader, one per surface (people and businesses). Whether DeepCRM admits
 * that filter inside its own query, before its order and limit, is eval case
 * CL-B3, and it is DeepCRM's code that decides it, not Nessie's. Until CL-B3
 * is confirmed the kind stays outside the search (`outside_search`), never a
 * "partial pending" result; flipping this is the whole change once it is.
 */
export const DEEPCRM_SEARCH_ADMISSION_CONFIRMED: boolean = false

export type CrmSearchSurface = 'contacts' | 'businesses'
const SURFACES: readonly CrmSearchSurface[] = ['contacts', 'businesses']
const PATH_SURFACE = { contacts: 'customers', businesses: 'businesses' } as const
const TEXT_MAX = 300
const QUERY_MAX = 200

export type CrmSearchRecord = { id: string; displayName: string; teamId: string; objectType: string }

/**
 * One surface's records whose name contains the query, in DeepCRM's own
 * order, read as the viewer; null when the team has no CRM for it.
 */
export type CrmRecordSearch = (
  surface: CrmSearchSurface,
  input: { query: string; limit: number },
) => Promise<CrmSearchRecord[] | null>

const recordHit = (surface: CrmSearchSurface, record: CrmSearchRecord): SearchHit<'crm_record'> => ({
  card: {
    ref: { kind: 'crm_record', id: encodeCompositeEntityId('crm_record', ['deepcrm', record.objectType, record.id]) },
    title: record.displayName.slice(0, TEXT_MAX),
    context: null,
    state: null,
    updatedAt: null,
    destination: buildEntityPath('crm_record', {
      provider: 'deepcrm', teamId: record.teamId, recordId: record.id, surface: PATH_SURFACE[surface],
    }),
    visual: null,
  },
  passage: { text: record.displayName.slice(0, TEXT_MAX), field: 'name', label: null },
  exact: false,
  basis: { provider: 'deepcrm', teamId: record.teamId },
})

/** The DeepCRM generator: a remote authority, each surface a source that reports instead of throwing. */
export const createDeepCrmSearchGenerator = (search: CrmRecordSearch): EntitySearchGenerator<'crm_record'> => ({
  kind: 'crm_record',
  authority: 'remote',
  usesQueryVector: false,
  search: async ({ query, take, signal }): Promise<GeneratorOutcome<'crm_record'>> => {
    const text = parseExactReferences(query.text).remainder.slice(0, QUERY_MAX).trim()
    type Answer = { surface: CrmSearchSurface; state: SearchSourceCoverage['state']; records: CrmSearchRecord[] }
    const answers = await Promise.all(SURFACES.map(async (surface): Promise<Answer | null> => {
      try {
        const records = text ? await search(surface, { query: text, limit: take }) : []
        return records === null ? null : { surface, state: 'searched', records }
      } catch {
        return { surface, state: signal.aborted ? 'timed_out' : 'unavailable', records: [] }
      }
    }))
    const present = answers.filter((answer): answer is Answer => answer !== null)
    if (present.length === 0) return { state: 'not_connected' }
    const hits: SearchHit<'crm_record'>[] = []
    for (let rank = 0; hits.length < take; rank += 1) {
      const atRank = present.flatMap((answer) => {
        const record = answer.records[rank]
        return record ? [recordHit(answer.surface, record)] : []
      })
      if (atRank.length === 0) break
      hits.push(...atRank)
    }
    const sources = present.map((answer): SearchSourceCoverage => ({ label: answer.surface, state: answer.state }))
    return present.every((answer) => answer.state === 'searched')
      ? { state: 'searched', hits: hits.slice(0, take), sources }
      : { state: 'partial', reason: 'some_sources', hits: hits.slice(0, take), sources }
  },
})

/**
 * The person's DeepCRM search through the Clients CRM service: the selected
 * team's authority, its people or business object, and the record list that
 * puts the name filter into `crm_records_query`.
 */
export const deepCrmRecordSearch = (
  service: Pick<ReturnType<typeof createCrmRecordService>, 'list' | 'revisions'>,
  actor: AuthorizedActionContext,
  teamId: string,
): CrmRecordSearch => async (surface, input) => {
  const page = await service.list(actor, surface, { teamId, query: input.query, limit: input.limit })
  const scope = page.scopes[0]
  if (!scope) return null
  if (scope.status !== 'ready') throw new Error(`CRM search unavailable: ${scope.status}`)
  const { objectType } = await service.revisions(actor, { kind: surface, provider: 'deepcrm', teamId })
  return page.records.filter((record) => record.provider === 'deepcrm').map((record) => ({
    id: record.id, displayName: record.displayName, teamId: record.teamId, objectType,
  }))
}
