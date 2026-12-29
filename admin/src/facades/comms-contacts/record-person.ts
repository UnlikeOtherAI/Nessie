import { useQueries } from '@tanstack/react-query'
import type { CommsContactDetail } from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useRecordAssignments, type AssignmentTarget } from './assignment'
import { contactDetailQuery } from './hooks'

export type PersonContact = Extract<CommsContactDetail, { status: 'ready' }>['contact']

export type RecordPerson = {
  /** The contacts holding an address linked to the record, in the order the addresses were linked. */
  contacts: PersonContact[]
  /** The addresses linked to the record; a linked contact may hold others that are not. */
  linkedIdentityIds: ReadonlySet<string>
  isPending: boolean
  isError: boolean
  refetch: () => void
}

const NO_KEY = { kind: 'person', provider: 'hubspot', objectId: '', recordId: '', teamId: '' } as const

/**
 * Who a CRM person is in Clients (docs/plans/2026-10-16-clients-people-list.md
 * §2): the addresses linked to the record, read from the reverse assignment
 * list, and the contact each belongs to, read in full. Usually that is one
 * contact; two mean the same person was reached as two contacts.
 */
export const useRecordPerson = (key: (AssignmentTarget & { teamId: string }) | null): RecordPerson => {
  const api = useApiClient()
  const assignments = useRecordAssignments(key ?? NO_KEY, Boolean(key))
  const identities = key && assignments.isSuccess ? assignments.data.identities : []
  const links = new Map<string, string[]>()
  for (const { contactId, id } of identities) {
    const existing = links.get(contactId)
    if (existing) existing.push(id)
    else links.set(contactId, [id])
  }
  const contactIds = [...links.keys()]
  const details = useQueries({ queries: contactIds.map((id) => contactDetailQuery(api, id)) })
  // The first contact owns Conversations, History and the language editor. Omitting a
  // slow or failed read here would silently give those controls to the next contact.
  const contacts: PersonContact[] = []
  let incomplete = false
  details.forEach((query, index) => {
    if (query.isPending) return
    const contact = query.isSuccess && query.data.status === 'ready' ? query.data.contact : null
    if (contact && contact.id === contactIds[index] && contact.teamId === key?.teamId
      && links.get(contact.id)?.every((id) => contact.identities.some((row) => row.id === id))) contacts.push(contact)
    else incomplete = true
  })
  const isError = Boolean(key) && (assignments.isError || incomplete)
  const isPending = Boolean(key) && !isError && (assignments.isPending || details.some((query) => query.isPending))
  return {
    contacts: isPending || isError ? [] : contacts,
    linkedIdentityIds: new Set(identities.map((row) => row.id)),
    isPending,
    isError,
    refetch: async () => {
      if (!key) return
      // A merge can move addresses to an already loaded survivor. Refresh that
      // contact too, without fetching the removed contact again.
      const refreshed = await assignments.refetch()
      if (!refreshed.isSuccess) return
      const current = new Set(refreshed.data.identities.map((row) => row.contactId))
      contactIds.forEach((id, index) => {
        if (current.has(id)) void details[index]?.refetch()
      })
    },
  }
}
