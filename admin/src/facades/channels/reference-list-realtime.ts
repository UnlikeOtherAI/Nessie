import type { QueryClient } from '@tanstack/react-query'
import type { ReferenceListMarker, ReferenceListRow } from '@nessie/schemas'
import type { WsServerMessage } from '../agents/realtime-snapshot'

const root = 'chat-reference-list'
export const referenceListKey = (generation: string, kind: ReferenceListMarker['kind'], messageId: string) =>
  [root, generation, kind, messageId] as const

// A page-share deletion emits knowledge-page for the shared page. Space
// membership and agent stewardship have their own scoped directory events.
type Hint = { kind: 'page' | 'space' | 'agent'; id: string } | { kind: 'crm' | 'reconnect' }
const hintFor = (message?: WsServerMessage): Hint | null => {
  if (!message) return { kind: 'reconnect' }
  if (message.type !== 'event') return null
  if (message.event === 'agent.updated') return { kind: 'agent', id: message.data.agentId }
  if (message.event === 'comms.contacts.updated') return { kind: 'crm' }
  if (message.event !== 'directory.updated') return null
  const event = message.data
  if (event.kind === 'knowledge-page') return { kind: 'page', id: event.id }
  if (event.kind === 'knowledge-space') return { kind: 'space', id: event.id }
  if (event.kind === 'agent') return { kind: 'agent', id: event.id }
  return null
}

export const refreshReferenceLists = async (cache: QueryClient, generation: string, message?: WsServerMessage) => {
  const hint = hintFor(message)
  if (!hint) return
  const active = cache.getQueryCache().findAll({ queryKey: [root, generation], type: 'active' })
  // CRM notifications omit record IDs. Recheck only messages with an open CRM detail.
  const openCrmMessages = new Set(hint.kind === 'crm'
    ? active.filter(q => q.queryKey[2] === 'crm' && typeof q.queryKey[4] === 'string').map(q => q.queryKey[3])
    : [])
  const refreshes: Promise<void>[] = []
  for (const query of active) {
    const key = query.queryKey
    const kind = key[2]
    const item = key[4]
    const listKey = key.slice(0, 4)
    const rows = cache.getQueryData<ReferenceListRow[]>(listKey) ?? []
    const matches = (row: ReferenceListRow) => {
      if (hint.kind === 'page') return kind === 'documents' && row.id === hint.id
      if (hint.kind === 'space') return kind === 'documents' && row.spaceId === hint.id
      return hint.kind === 'agent' && kind === 'email' && row.agentId === hint.id
    }
    const affected = hint.kind === 'reconnect' || (kind === 'crm' && openCrmMessages.has(key[3]))
      || rows.some(row => (item === undefined || row.id === item) && matches(row))
      || (kind === 'documents' && hint.kind === 'page' && item === hint.id)
    if (!affected) continue
    const exact = { queryKey: key, exact: true }
    // Discard the detail immediately and cancel an older in-flight response.
    // The list retains its pagination and scroll anchor while it reconciles.
    refreshes.push(typeof item === 'string' ? cache.resetQueries(exact) : cache.invalidateQueries(exact))
  }
  await Promise.all(refreshes)
}
