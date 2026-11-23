import type { CommsContactSummary, CommsCustomerSummary } from '@nessie/schemas'
import type { ReactNode } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { Row, RowList } from '../../../shared/RowList'
import { Section } from '../../../shared/PageBody'
import { CommsProviderMark } from '../../../shared/CommsProviderMark'
import { CustomerIdentityTile } from '../CustomerIdentityTile'
import { channelKey, contactPath } from './contact-presentation'

/**
 * "May be Casey Morgan in HubSpot": the person an open link suggestion names,
 * under a contact that is not in the CRM yet. Its Link is the row's own.
 */
export const LinkSuggestionNote = ({ record }: { record: CommsCustomerSummary | undefined }) => {
  const { t } = useTranslation('commsCrm')
  if (!record) return null
  return (
    <span className="mt-0.5 block truncate text-xs text-[color:var(--tx2)]">
      <Trans
        components={{ strong: <strong className="font-semibold text-[color:var(--tx)]" /> }}
        i18nKey="unlinked.maybe"
        ns="commsCrm"
        values={{
          name: record.displayName,
          provider: t(record.key.provider === 'hubspot' ? 'settings.hubSpot' : 'settings.deepCrm'),
        }}
      />
    </span>
  )
}

/** Link and Create person: the two answers to a contact that is not in the CRM yet. */
const Answers = ({ contact, onCreate }: { contact: CommsContactSummary; onCreate: () => void }) => {
  const { t } = useTranslation('commsCrm')
  const named = (action: string) => t('lists.rowAction', { action, name: contact.label })
  return (
    <>
      <Link aria-label={named(t('unlinked.link'))}
        className="admin-button admin-button-secondary admin-button-compact" to={contactPath(contact.id, true)}>
        {t('unlinked.link')}
      </Link>
      <button aria-label={named(t('unlinked.create'))}
        className="admin-button admin-button-secondary admin-button-compact" onClick={onCreate} type="button">
        {t('unlinked.create')}
      </button>
    </>
  )
}

/**
 * People's "Not in your CRM yet" (docs/plans/2026-10-16-clients-people-list.md
 * §1): the newest few contacts with no person record, each answered by Link or
 * Create person, and the way to the rest of them. The page leaves it out when
 * there is nobody in it, and where there is no CRM to put anyone in.
 */
export const UnlinkedContactsSection = ({ contacts, moreHref, onCreate, suggested, total }: {
  contacts: CommsContactSummary[]
  /** The whole list, offered when there are more than are shown. */
  moreHref: string
  onCreate: (contact: CommsContactSummary) => void
  suggested: ReadonlyMap<string, CommsCustomerSummary>
  total: number
}) => {
  const { t } = useTranslation('commsCrm')
  const answers = (contact: CommsContactSummary, className: string): ReactNode => (
    <span className={className}><Answers contact={contact} onCreate={() => onCreate(contact)} /></span>
  )
  return (
    <Section
      actions={total > contacts.length ? (
        <Link className="text-sm text-[color:var(--lnk)] hover:underline" to={moreHref}>
          {t('unlinked.showAll', { count: total })}
        </Link>
      ) : undefined}
      description={t('unlinked.description')}
      title={t('unlinked.title')}
    >
      <RowList label={t('unlinked.title')}>
        {contacts.map((contact) => {
          const newest = contact.channels[0]
          return (
            <Row
              key={contact.id}
              leading={(
                <CustomerIdentityTile name={contact.label} pictureUrl={contact.pictureUrl} seed={contact.seed}
                  size={30} />
              )}
              subtitle={newest ? (
                <span className="inline-flex min-w-0 max-w-full items-center gap-1">
                  <CommsProviderMark provider={newest.provider} size={12} />
                  <span className="min-w-0 truncate">
                    {newest.endpoints[0]
                      ? t('suggestions.via', { key: channelKey(newest), endpoint: newest.endpoints[0].label })
                      : channelKey(newest)}
                  </span>
                </span>
              ) : undefined}
              title={(
                <Link className="font-medium hover:underline" to={contactPath(contact.id)}>{contact.label}</Link>
              )}
              // A phone has no room beside the name, so the answers go under it there.
              trailing={answers(contact, 'hidden items-center gap-1.5 sm:flex')}
            >
              <LinkSuggestionNote record={suggested.get(contact.id)} />
              {answers(contact, 'mt-2 flex flex-wrap gap-1.5 sm:hidden')}
            </Row>
          )
        })}
      </RowList>
    </Section>
  )
}
