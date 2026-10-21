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
  const identities = assignments.data?.identities ?? []
  const contactIds = [...new Set(identities.map((row) => row.contactId))]
  const details = useQueries({ queries: contactIds.map((id) => contactDetailQuery(api, id)) })
  const contacts = details.flatMap((query) => query.data?.status === 'ready' ? [query.data.contact] : [])
  return {
    contacts,
    linkedIdentityIds: new Set(identities.map((row) => row.id)),
    isPending: Boolean(key) && (assignments.isPending || details.some((query) => query.isPending)),
    isError: assignments.isError,
    refetch: () => void assignments.refetch(),
  }
}
