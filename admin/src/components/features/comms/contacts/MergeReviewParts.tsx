import { useTranslation } from 'react-i18next'

import { CommsProviderMark } from '../../../shared/CommsProviderMark'
import { customerRecordSeed } from '../customer-avatar'
import { CustomerIdentityTile } from '../CustomerIdentityTile'
import { channelKey } from './contact-presentation'
import type { ReviewContact } from './merge-review'

const PROVIDER_KEYS = { deepcrm: 'settings.deepCrm', hubspot: 'settings.hubSpot' } as const

/** The contact's CRM line: its record's name, or why there is none to show. */
const RecordLine = ({ contact }: { contact: ReviewContact }) => {
  const { t } = useTranslation('commsCrm')
  const link = contact.recordLink
  if (!link) return <>{t('merge.notLinked')}</>
  if (link.status === 'ready') {
    return <>{`${link.record.displayName} · ${t(`suggestions.record.${link.key.provider}`)}`}</>
  }
  return <>{link.status === 'restricted' ? t('contact.restricted')
    : t('contact.unavailable', { provider: t(PROVIDER_KEYS[link.key.provider]) })}</>
}

/**
 * One side of a merge: the choice to keep it, and what it holds — each
 * identity with the name its channel reported beside the key, which is the
 * evidence a name match rests on, its open conversations and its record.
 */
export const ReviewColumn = ({ contact, keep, onKeep }: {
  contact: ReviewContact
  keep: boolean
  onKeep: () => void
}) => {
  const { t } = useTranslation('commsCrm')
  return (
    <section
      aria-label={contact.label}
      className={`grid content-start gap-3 rounded-xl p-3 ${keep
        ? 'bg-[color:var(--accent-soft)]' : 'bg-[color:var(--overlay-weak)]'}`}
    >
      <label className="flex items-center gap-2 text-sm font-medium text-[color:var(--tx)]">
        <input checked={keep} name="merge-survivor" onChange={onKeep} type="radio" />
        {t('merge.keepContact')}
      </label>
      <div className="flex min-w-0 items-center gap-2.5">
        <CustomerIdentityTile name={contact.label} pictureUrl={contact.pictureUrl} seed={contact.seed} size={36} />
        <span className="min-w-0 truncate text-sm font-semibold text-[color:var(--tx)]">{contact.label}</span>
      </div>
      <ul className="grid gap-1.5" aria-label={t('contact.identities')}>
        {contact.identities.map((identity) => (
          <li className="flex min-w-0 items-center gap-2 text-xs" key={identity.id}>
            <CommsProviderMark provider={identity.provider} size={12} />
            {identity.senderLabel ? (
              <span className="min-w-0 truncate">
                <span className="text-[color:var(--tx)]">{identity.senderLabel}</span>
                <span className="ml-1.5 text-[color:var(--tx3)]">{channelKey(identity)}</span>
              </span>
            ) : <span className="min-w-0 truncate text-[color:var(--tx2)]">{channelKey(identity)}</span>}
          </li>
        ))}
      </ul>
      <div className="grid gap-0.5 text-xs text-[color:var(--tx3)]">
        <span>
          {contact.openConversations > 0
            ? t('merge.openConversations', { count: contact.openConversations })
            : t('merge.noOpenConversations')}
        </span>
        <span><RecordLine contact={contact} /></span>
      </div>
    </section>
  )
}

/** One of the two records a merge must choose between, read live. */
export const RecordChoice = ({ checked, contact, onChoose }: {
  checked: boolean
  contact: ReviewContact
  onChoose: () => void
}) => {
  const { t } = useTranslation('commsCrm')
  const link = contact.recordLink
  if (!link) return null
  const record = link.status === 'ready' ? link.record : null
  return (
    <label className={`flex items-start gap-2.5 rounded-xl p-3 ${checked
      ? 'bg-[color:var(--accent-soft)]' : 'bg-[color:var(--overlay-weak)]'}`}
    >
      <input checked={checked} className="mt-1" name="merge-record" onChange={onChoose} type="radio" />
      <span className="grid min-w-0 gap-1">
        <span className="text-xs font-medium text-[color:var(--tx2)]">{t('merge.keepRecord')}</span>
        <span className="flex min-w-0 items-center gap-2">
          <CustomerIdentityTile
            name={record?.displayName ?? contact.label}
            seed={customerRecordSeed(link.key)}
            size={28}
          />
          <span className="min-w-0 truncate text-sm font-semibold text-[color:var(--tx)]">
            {record?.displayName ?? t('contact.restricted')}
          </span>
        </span>
        {record ? (
          <span className="truncate text-xs text-[color:var(--tx3)]">
            {[record.companyLabel, record.lifecycle, record.emails[0] ?? record.phones[0]].filter(Boolean).join(' · ')}
          </span>
        ) : null}
      </span>
    </label>
  )
}
