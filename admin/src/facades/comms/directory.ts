import type { QueryClient, QueryFilters } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { CommsContactListSchema, CommsEndpointSchema, CommsMailDirectoryEntrySchema,
  CommsStageDirectoryEntrySchema, type DirectoryUpdatedEvent, type CommsContactList,
  type CommsEndpointListResponse, type ConnectedMailAccountRecord, type CommsOverviewStages,
  type CommsOverviewLifecycle, type CommsCustomerAuthorities } from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'
import { readTeamContentContext, isCurrentTeamContent } from '../../lib/team-content-context'
import { commsContactListKeys } from '../comms-contact-lists/keys'
import { connectedMailKeys } from '../mail/keys'
import { commsCrmKeys } from '../comms-crm/keys'
import { customerCommsKeys } from './keys'
import { cacheClientsStageLabels } from './stage-directory'
import { settleDirectoryReads } from '../realtime/settle-reads'

type ClientsEvent = Extract<DirectoryUpdatedEvent, { kind: 'contact-list' | 'comms-endpoint' |
  'connected-mail-account' | 'crm-stages' }>
const clientsKinds = new Set(['contact-list', 'comms-endpoint', 'connected-mail-account', 'crm-stages'])
const pending = new WeakMap<QueryClient, Map<string, { event: object; dirty: boolean; promise: Promise<void> }>>()
const replace = <T extends { id: string }>(rows: T[], id: string, row: T | null): T[] =>
  !row ? rows.filter((item) => item.id !== id) : rows.some((item) => item.id === id)
    ? rows.map((item) => item.id === id ? row : item) : [...rows, row]

/** One content-free hint results in one entitled row read per tab, including concurrent subscribers. */
export const refreshClientsDirectory = (
  cache: QueryClient, api: ApiClient, event: DirectoryUpdatedEvent,
): Promise<void> => {
  if (!clientsKinds.has(event.kind)) return Promise.resolve()
  const change = event as ClientsEvent
  const content = readTeamContentContext()
  if (!content.key) return Promise.resolve()
  let reads = pending.get(cache)
  if (!reads) { reads = new Map(); pending.set(cache, reads) }
  const source = change.kind === 'connected-mail-account' ? change.source : ''
  const key = `${content.generation}:${change.kind}:${source}:${change.id}`
  const existing = reads.get(key)
  if (existing) {
    if (existing.event !== event) { existing.event = event; existing.dirty = true }
    return existing.promise
  }
  const filters: QueryFilters[] = change.kind === 'crm-stages' ? [
    { queryKey: customerCommsKeys.overview,
      predicate: (query) => (query.queryKey[2] === 'stages' || query.queryKey[2] === 'lifecycle')
        && (!query.queryKey[3] || query.queryKey[3] === change.id) },
    { queryKey: commsCrmKeys.all,
      predicate: (query) => ['authorities', 'fields', 'record'].includes(String(query.queryKey[1])) },
    { queryKey: customerCommsKeys.conversationLists },
    { queryKey: customerCommsKeys.all,
      predicate: (query) => query.queryKey[1] === 'conversation' && query.queryKey.length === 3 },
  ] : [{ queryKey: change.kind === 'contact-list' ? commsContactListKeys.lists()
    : change.kind === 'comms-endpoint' ? customerCommsKeys.endpoints() : connectedMailKeys.accounts(), exact: true },
  ...(change.kind === 'connected-mail-account' && change.source === 'mailbox'
    ? [{ queryKey: customerCommsKeys.endpoints(), exact: true }] : [])]
  const forget = () => {
    if (change.kind === 'contact-list') cache.setQueryData<CommsContactList[]>(commsContactListKeys.lists(),
      (rows) => rows && replace(rows, change.id, null))
    if (change.kind === 'comms-endpoint') cache.setQueryData<CommsEndpointListResponse>(customerCommsKeys.endpoints(),
      (value) => value && { ...value, endpoints: replace(value.endpoints, change.id, null) })
    if (change.kind === 'connected-mail-account') cache.setQueryData<ConnectedMailAccountRecord[]>(
      connectedMailKeys.accounts(),
      (rows) => rows?.filter((row) => row.id !== change.id || row.source !== change.source))
    if (change.kind === 'connected-mail-account' && change.source === 'mailbox') {
      cache.setQueryData<CommsEndpointListResponse>(customerCommsKeys.endpoints(), (value) => value && {
        ...value, availableMailboxes: replace(value.availableMailboxes, change.id, null),
      })
    }
    if (change.kind === 'crm-stages') {
      cacheClientsStageLabels(cache, { state: 'not_configured' }, change.id)
      cache.setQueriesData<CommsOverviewStages>({ queryKey: customerCommsKeys.overview,
        predicate: (query) => query.queryKey[2] === 'stages'
          && (!query.queryKey[3] || query.queryKey[3] === change.id) }, { state: 'not_configured' })
      cache.setQueriesData<CommsOverviewLifecycle>({ queryKey: customerCommsKeys.overview,
        predicate: (query) => query.queryKey[2] === 'lifecycle'
          && (!query.queryKey[3] || query.queryKey[3] === change.id) }, { state: 'not_configured' })
      cache.setQueriesData<CommsCustomerAuthorities>({ queryKey: commsCrmKeys.authorities },
        (value) => value && { ...value, authorities: [] })
    }
  }
  const entry = { event, dirty: false, promise: Promise.resolve() }
  entry.promise = (async () => {
    do {
      entry.dirty = false
      try {
        await settleDirectoryReads(cache, filters)
        if (!isCurrentTeamContent(content)) return
        if (change.kind === 'contact-list') {
          const row = await api.get(`/api/v1/comms/contact-lists/${change.id}`, CommsContactListSchema)
          if (!isCurrentTeamContent(content)) return
          cache.setQueryData<CommsContactList[]>(commsContactListKeys.lists(),
            (rows) => rows && replace(rows, change.id, row))
        } else if (change.kind === 'comms-endpoint') {
          const row = await api.get(`/api/v1/comms/endpoints/${change.id}`, CommsEndpointSchema)
          if (!isCurrentTeamContent(content)) return
          cache.setQueryData<CommsEndpointListResponse>(customerCommsKeys.endpoints(),
            (value) => value && { ...value, endpoints: replace(value.endpoints, change.id, row) })
        } else if (change.kind === 'connected-mail-account') {
          const row = await api.get(`/api/v1/comms/mail/accounts/${change.source}/${change.id}`, CommsMailDirectoryEntrySchema)
          if (!isCurrentTeamContent(content)) return
          cache.setQueryData<ConnectedMailAccountRecord[]>(connectedMailKeys.accounts(), (rows) => rows &&
            [...rows.filter((item) => item.id !== change.id || item.source !== change.source),
              ...(row.account ? [row.account] : [])])
          if (change.source === 'mailbox') {
            cache.setQueryData<CommsEndpointListResponse>(customerCommsKeys.endpoints(), (value) => value && {
              ...value, availableMailboxes: replace(value.availableMailboxes, change.id, row.availableMailbox),
            })
          }
        } else {
          const row = await api.get(`/api/v1/comms/overview/stages/${change.id}`, CommsStageDirectoryEntrySchema)
          if (!isCurrentTeamContent(content)) return
          if (row.stages.state === 'unavailable') return // Preserve valid labels during provider outages.
          cacheClientsStageLabels(cache, row.stages, change.id)
          cache.setQueriesData<CommsOverviewStages>({ queryKey: customerCommsKeys.overview,
            predicate: (query) => query.queryKey[2] === 'stages'
          && (!query.queryKey[3] || query.queryKey[3] === change.id) }, row.stages)
          cache.setQueriesData<CommsOverviewLifecycle>({ queryKey: customerCommsKeys.overview,
            predicate: (query) => query.queryKey[2] === 'lifecycle'
          && (!query.queryKey[3] || query.queryKey[3] === change.id) }, (value) => value?.state === 'ready'
              && row.stages.state === 'ready' ? { ...value, stages: row.stages.stages.map((stage) => ({ ...stage,
                count: value.stages.find((item) => item.key === stage.key)?.count ?? 0 })) }
                : row.stages.state === 'not_configured' ? { state: 'not_configured' } : value)
          cache.setQueriesData<CommsCustomerAuthorities>({ queryKey: commsCrmKeys.authorities },
            (value) => value && { ...value, authorities: row.authority ? [row.authority] : [] })
        }
      } catch (error) {
        if (!isCurrentTeamContent(content)) return
        if (error instanceof ApiClientError && [403, 404].includes(error.status)) forget()
        else throw error
      }
    } while (entry.dirty && isCurrentTeamContent(content))
  })().finally(() => { reads.delete(key) })
  reads.set(key, entry)
  return entry.promise
}
