import { Skeleton } from '../../../primitives/Skeleton'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useManagesEndpoint } from '../../../../facades/comms-contacts/hooks'
import type { PersonContact, RecordPerson } from '../../../../facades/comms-contacts/record-person'
import { formatRelativeTime } from '../../../../i18n/formatters'
import { Notice } from '../../../primitives/Notice'
import { EmptyState } from '../../../shared/EmptyState'
import { Section } from '../../../shared/PageBody'
import { QueryState } from '../../../shared/QueryState'
import { RowList } from '../../../shared/RowList'
import { ContactLanguagePolicySection } from '../contacts/ContactLanguagePolicySection'
import { personReach, standingEndpoint } from '../contacts/contact-presentation'
import { IdentityRow } from '../contacts/IdentityRow'

/** The addresses linked to the person, each beside the contact that holds it. */
const linkedRows = (person: RecordPerson) => person.contacts.flatMap((contact) => contact.identities
  .filter((identity) => person.linkedIdentityIds.has(identity.id))
  .map((identity) => ({ contact, identity })))

/** Why the reader may not change a contact's links or its languages, when they may not. */
const useStanding = () => {
  const { t } = useTranslation('commsCrm')
  const manages = useManagesEndpoint()
  return (contact: PersonContact) => {
    if (contact.canAct) return { link: undefined, languages: undefined }
    const endpoint = standingEndpoint([contact], manages)
    return endpoint
      ? { link: t('contact.linkStanding', { endpoint }), languages: t('contact.standing', { endpoint }) }
      : { link: t('contact.linkStandingAny'), languages: t('contact.standingAny') }
  }
}

/**
 * The line under the person's name and what may be wrong about them
 * (docs/plans/2026-10-16-clients-people-list.md §2): how far they have reached
 * us, or that they have not yet, and a second contact linked to the same
 * person, which is most often the same person reached twice.
 */
export const PersonIntro = ({ onReview, person }: {
  onReview: (contactId: string) => void
  person: RecordPerson
}) => {
  const { t, i18n } = useTranslation('commsCrm')
  const { t: commsT } = useTranslation('comms')
  if (person.isPending) return null
  if (person.isError) return (
    <QueryState className="py-2" query={{ ...person, isLoading: false }}
      errorLabel={t('assignment.recordAddressesFailed')} loadingLabel={t('assignment.loadingAddresses')}>
      {() => null}
    </QueryState>
  )
  const reach = personReach(linkedRows(person).map((row) => row.identity))
  const time = reach.lastSeenAt ? formatRelativeTime(reach.lastSeenAt, i18n.language) : ''
  const line = !reach.lastSeenAt ? t('person.notReached')
    : reach.channels ? `${t('contact.reached', { count: reach.channels })} · ${t('person.lastActive', { time })}`
      : commsT('reader.lastActive', { time })
  const [first, ...others] = person.contacts
  return (
    <div className="grid gap-2">
      <p className="text-sm text-[color:var(--tx2)]" data-testid="person-reach">{line}</p>
      {first ? others.map((other) => (
        <Notice key={other.id} tone="info">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="min-w-0 flex-1">{t('person.duplicate', { name: other.label })}</span>
            <button className="admin-button admin-button-secondary admin-button-compact"
              disabled={!first.canAct || !other.canAct} onClick={() => onReview(other.id)} type="button">
              {t('suggestions.review')}
            </button>
          </div>
        </Notice>
      )) : null}
    </div>
  )
}

/**
 * Who the person is in Clients, under their CRM fields: every email and number
 * linked to them, with Change and Unlink as on a contact's page, and the
 * languages of the contact that holds them.
 */
export const PersonChannels = ({ onAssign, person }: {
  onAssign: (identityId: string) => void
  person: RecordPerson
}) => {
  const { t } = useTranslation('commsCrm')
  const { t: commsT } = useTranslation('comms')
  const standing = useStanding()
  // The recovery action above the tabs also works when a linked tab is unavailable.
  if (person.isError) return null
  const rows = linkedRows(person)
  const first = person.contacts[0]
  return (
    <>
      <Section title={t('contact.identities')}>
        {person.isPending ? (
          <Skeleton label={t('assignment.loadingAddresses')} variant="list" />
        ) : rows.length ? (
          <RowList label={t('contact.identities')}>
            {rows.map(({ contact, identity }) => (
              <IdentityRow
                contactId={contact.id}
                identity={identity}
                key={identity.id}
                linkStanding={standing(contact).link}
                onAssign={() => onAssign(identity.id)}
                revision={contact.revision}
                showLink={false}
                standing={undefined}
                teamId={contact.teamId}
              />
            ))}
          </RowList>
        ) : (
          <EmptyState action={(
            <Link className="admin-button admin-button-secondary admin-button-compact"
              to="/comms/customers?view=unlinked">{t('person.unlinkedDoorway')}</Link>
          )}
          >
            {t('person.noIdentities')}
          </EmptyState>
        )}
      </Section>
      {first ? (
        <Section title={commsT('translation.clientCommunication')}>
          <ContactLanguagePolicySection key={first.id} contact={first} standing={standing(first).languages} />
        </Section>
      ) : null}
    </>
  )
}
