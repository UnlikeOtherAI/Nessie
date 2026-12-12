import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'

import { useRecordPerson } from '../../../../facades/comms-contacts/record-person'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'
import { ContactDialogs } from '../contacts/ContactDialogs'
import { ContactConversations, ContactHistory } from '../contacts/ContactSections'
import { reviewPairValue } from '../contacts/merge-review'
import { customerRecordSeed } from '../customer-avatar'
import { CustomerIdentityTile } from '../CustomerIdentityTile'
import { PersonChannels, PersonIntro } from './PersonSections'

export type PersonRecordView = {
  /** The person's face in the title row: their contact's, so it matches the Inbox. */
  leading: ReactNode
  /** Under the rule, above the tabs: how far they have reached us, and a possible duplicate. */
  intro: ReactNode
  /** Under the record's fields on Details: their emails and numbers, and their languages. */
  channels: ReactNode
  /** The contact's own tabs, present once someone has reached us. */
  sections: { conversations: ReactNode; history: ReactNode } | null
  /** The link and merge dialogs, opened over this page through the URL. */
  dialogs: ReactNode
}

/**
 * What makes a CRM person's record the one page about that person
 * (docs/plans/2026-10-16-clients-people-list.md §2): the contacts linked to it
 * are read here and drawn with the contact page's own parts. The first
 * contact supplies the face, the languages and the conversations; a second is
 * named as a possible duplicate with the merge review behind it.
 */
export const usePersonRecord = ({ authority, record }: {
  authority: { provider: 'deepcrm' | 'hubspot'; teamId: string; externalTeamId: string | null } | null
  record: { displayName: string; id: string; objectId: string } | null
}): PersonRecordView | null => {
  const [params, setParams] = useSearchParams()
  const single = useNavigationLayout() === 'single'
  const key = authority && record ? {
    kind: 'person' as const, provider: authority.provider, objectId: record.objectId,
    recordId: record.id, teamId: authority.teamId,
  } : null
  const person = useRecordPerson(key)
  if (!authority || !record) return null
  const first = person.contacts[0] ?? null
  const assigning = params.get('assign')
  const dialogContact = person.contacts.find((contact) =>
    contact.identities.some((identity) => identity.id === assigning)) ?? first
  const open = (values: Record<string, string>) => setParams((previous) => {
    const next = new URLSearchParams(previous)
    for (const [name, value] of Object.entries(values)) next.set(name, value)
    return next
  }, { replace: true })
  const seed = first?.seed ?? customerRecordSeed({
    provider: authority.provider, teamId: authority.externalTeamId ?? authority.teamId, recordId: record.id,
  })
  return {
    // A phone's title row is the name's, as on a contact's page.
    leading: single || person.isPending ? undefined : (
      <CustomerIdentityTile name={first?.label ?? record.displayName} pictureUrl={first?.pictureUrl ?? null}
        seed={seed} size={36} />
    ),
    intro: <PersonIntro onReview={(contactId) => open({ review: reviewPairValue(contactId) })} person={person} />,
    channels: <PersonChannels onAssign={(identityId) => open({ assign: identityId })} person={person} />,
    sections: first ? {
      conversations: <ContactConversations contactId={first.id} />,
      history: <ContactHistory contact={first} />,
    } : null,
    dialogs: (
      <ContactDialogs contact={dialogContact} onAssigned={() => undefined} onMerged={() => undefined} />
    ),
  }
}
