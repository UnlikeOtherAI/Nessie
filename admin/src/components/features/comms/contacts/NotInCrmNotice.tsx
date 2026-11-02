import { useTranslation } from 'react-i18next'

import { useCustomerAuthorities } from '../../../../facades/comms-crm/hooks'
import { Notice } from '../../../primitives/Notice'
import type { ReviewContact } from './merge-review'

const PROVIDER_KEYS = { deepcrm: 'settings.deepCrm', hubspot: 'settings.hubSpot' } as const

/**
 * The decision a contact's page exists for until it is made
 * (docs/plans/2026-10-16-clients-people-list.md §3): this person is not in
 * the CRM yet, so link them to a person who is, or create one. A contact
 * already linked whose person the reader cannot open says why instead. A
 * team with no CRM has nothing to decide here.
 */
export const NotInCrmNotice = ({ contact, linkStanding, onCreate, onLink, onRetry }: {
  contact: ReviewContact
  /** Why the reader may not link this contact's addresses, when they may not. */
  linkStanding: string | undefined
  onCreate: () => void
  onLink: () => void
  onRetry: () => void
}) => {
  const { t } = useTranslation('commsCrm')
  const authorities = useCustomerAuthorities()
  const link = contact.recordLink
  if (link?.status === 'restricted') return <Notice tone="neutral">{t('contact.restricted')}</Notice>
  if (link?.status === 'unavailable') {
    return (
      <Notice tone="warning">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="min-w-0 flex-1">{t('contact.unavailable', { provider: t(PROVIDER_KEYS[link.key.provider]) })}</span>
          <button className="admin-button admin-button-secondary admin-button-compact" onClick={onRetry} type="button">
            {t('contact.retry')}
          </button>
        </div>
      </Notice>
    )
  }
  if (link || !authorities.data?.authorities.some((row) => row.teamId === contact.teamId)) return null
  const action = 'admin-button admin-button-secondary admin-button-compact'
  return (
    <Notice tone="info">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="min-w-0 flex-1 font-medium">{t('person.notInCrm')}</span>
        <span className="flex flex-wrap gap-1.5">
          <button className={action} disabled={Boolean(linkStanding)} onClick={onLink} title={linkStanding}
            type="button">
            {t('person.linkToPerson')}
          </button>
          <button className={action} disabled={Boolean(linkStanding)} onClick={onCreate} title={linkStanding}
            type="button">
            {t('person.createPerson')}
          </button>
        </span>
      </div>
    </Notice>
  )
}
