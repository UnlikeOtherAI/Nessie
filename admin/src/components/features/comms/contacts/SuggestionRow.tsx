import type {
  CommsContactSuggestion,
  CommsContactSummary,
  CommsCustomerSummary,
} from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { Icon } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { Pill } from '../../../primitives/Pill'
import { useAgentIdentityLookup } from '../../../../providers/AgentIdentityProvider'
import { CommsProviderMark } from '../../../shared/CommsProviderMark'
import { customerRecordSeed } from '../customer-avatar'
import { CustomerIdentityTile } from '../CustomerIdentityTile'
import { channelKey, contactHomePath, evidenceChips, standingEndpoint } from './contact-presentation'

type SuggestionRowProps = {
  /** Busy while this row's own answer is on its way. */
  busy?: boolean
  /**
   * The contact whose page or panel holds the suggestion. Given, the row is
   * the one-line notice form and names only the other side.
   */
  from?: string
  /** Whether the reader manages an account, for the standing a disabled control names. */
  manages: (endpointId: string) => boolean
  onDismiss?: (suggestion: CommsContactSuggestion) => void
  onReopen?: (suggestion: CommsContactSuggestion) => void
  /** Merge or Link: the review that decides it. */
  onReview: (suggestion: CommsContactSuggestion) => void
  suggestion: CommsContactSuggestion
}

const recordMatch = (record: CommsCustomerSummary, contact: CommsContactSummary): string | null => {
  const keys = new Set(contact.channels.map((channel) => channel.senderKey))
  return [...record.phones, ...record.emails].find((value) => keys.has(value))
    ?? record.emails[0] ?? record.phones[0] ?? null
}

const ContactSide = ({ contact, mirrored = false }: { contact: CommsContactSummary; mirrored?: boolean }) => {
  const { t } = useTranslation('commsCrm')
  const newest = contact.channels[0]
  return (
    <div className={`flex min-w-0 items-center gap-2.5 ${mirrored ? 'flex-row-reverse text-right' : ''}`}>
      <CustomerIdentityTile name={contact.label} pictureUrl={contact.pictureUrl} seed={contact.seed} size={36} />
      <div className="min-w-0">
        <Link
          className="block truncate text-sm font-semibold text-[color:var(--tx)] hover:underline"
          to={contactHomePath(contact)}
        >
          {contact.label}
        </Link>
        {newest ? (
          <div className={`flex min-w-0 items-center gap-1 text-xs text-[color:var(--tx3)] ${mirrored
            ? 'flex-row-reverse' : ''}`}>
            <CommsProviderMark provider={newest.provider} size={12} />
            <span className="min-w-0 truncate">
              {newest.endpoints[0]
                ? t('suggestions.via', { key: channelKey(newest), endpoint: newest.endpoints[0].label })
                : channelKey(newest)}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  )
}

const RecordSide = ({ contact, record }: { contact: CommsContactSummary; record: CommsCustomerSummary }) => {
  const { t } = useTranslation('commsCrm')
  const matched = recordMatch(record, contact)
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <CustomerIdentityTile name={record.displayName} seed={customerRecordSeed(record.key)} size={36} />
      <div className="min-w-0">
        <div className="truncate text-sm font-semibold text-[color:var(--tx)]">{record.displayName}</div>
        <div className="truncate text-xs text-[color:var(--tx3)]">
          {[t(`suggestions.record.${record.key.provider}`), matched].filter(Boolean).join(' · ')}
        </div>
      </div>
    </div>
  )
}

/**
 * One claim that two contacts are one person, or that a contact is a CRM
 * record (surfaces.md §4): both sides, the evidence in ranking order, and the
 * answer — review it, or say it is wrong. The Dashboard card, the Suggestions
 * view and the notices on a contact and in a conversation all draw this one.
 */
export const SuggestionRow = ({
  busy = false, from, manages, onDismiss, onReopen, onReview, suggestion,
}: SuggestionRowProps) => {
  const { t } = useTranslation('commsCrm')
  const lookupAgent = useAgentIdentityLookup()
  const { contact, other, record } = suggestion
  const merge = suggestion.kind === 'merge'
  const left = merge && other && from === other.id ? other : contact
  const right = merge ? (left.id === contact.id ? other : contact) : null
  const names = { a: left.label, b: right?.label ?? record?.displayName ?? '' }
  const endpoint = standingEndpoint(right ? [left, right] : [left], manages)
  const standing = suggestion.canAct ? undefined
    : endpoint ? t('contact.standing', { endpoint }) : t('contact.standingAny')
  const chips = evidenceChips(suggestion.evidence).map((chip) => (
    <Pill
      height="control"
      key={chip.kind}
      size="sm"
      title={chip.reason}
      tone={chip.kind === 'model_judgement' || chip.kind === 'agent' ? 'info' : 'muted'}
      uppercase={false}
    >
      {t(`suggestions.evidence.${chip.kind}`, {
        agent: chip.agentId ? lookupAgent(chip.agentId)?.name ?? t('suggestions.anAgent') : '',
      })}
    </Pill>
  ))
  const reviewLabel = merge ? t(from ? 'suggestions.review' : 'suggestions.merge') : t('suggestions.link')
  const review = (
    <button
      className={`admin-button ${from ? 'admin-button-secondary' : 'admin-button-primary'} admin-button-compact`}
      disabled={!suggestion.canAct || busy}
      onClick={() => onReview(suggestion)}
      title={standing}
      type="button"
    >
      {reviewLabel}
    </button>
  )

  if (from) {
    const sentence = merge
      ? t('suggestions.samePerson', { name: right?.label ?? '' })
      : t('suggestions.sameRecord', {
        name: record?.displayName ?? '',
        provider: t(`settings.${record?.key.provider === 'hubspot' ? 'hubSpot' : 'deepCrm'}`),
      })
    return (
      <Notice tone="info">
        <div
          aria-label={t(merge ? 'suggestions.group' : 'suggestions.groupLink', names)}
          className="flex flex-wrap items-center gap-x-2 gap-y-1.5"
          role="group"
        >
          <span className="min-w-0">{sentence}</span>
          <span className="flex flex-wrap gap-1">{chips}</span>
          <span className="ml-auto flex items-center gap-1.5">
            {review}
            {onDismiss ? (
              <button
                className="admin-button admin-button-secondary admin-button-compact"
                disabled={!suggestion.canAct || busy}
                onClick={() => onDismiss(suggestion)}
                title={standing}
                type="button"
              >
                {t(merge ? 'suggestions.notSame' : 'suggestions.notThem')}
              </button>
            ) : null}
          </span>
        </div>
      </Notice>
    )
  }

  // Keep the comparison on one line, mirrored around the arrows. In a
  // narrow container, the evidence and answer move below the comparison.
  return (
    <div
      aria-label={t(merge ? 'suggestions.group' : 'suggestions.groupLink', names)}
      className="@container px-4 py-3"
      role="group"
    >
      <div className="grid gap-2.5 @min-[720px]:flex @min-[720px]:items-center @min-[720px]:gap-4">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-6 @min-[480px]:gap-8 @min-[720px]:flex-1">
          <ContactSide contact={left} mirrored />
          <Icon className="shrink-0 text-[color:var(--tx3)]" name="arrowLeftRight" size="sm" />
          <div className="min-w-0">
            {right ? <ContactSide contact={right} />
              : record ? <RecordSide contact={left} record={record} /> : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 @min-[720px]:justify-end">
          <div className="flex flex-wrap gap-1">{chips}</div>
          <div className="flex items-center gap-1">
            {suggestion.status === 'dismissed' ? (
              onReopen ? (
                <button
                  className="admin-button admin-button-secondary admin-button-compact"
                  disabled={!suggestion.canAct || busy}
                  onClick={() => onReopen(suggestion)}
                  title={standing}
                  type="button"
                >
                  {t('suggestions.reopen')}
                </button>
              ) : null
            ) : (
              <>
                {review}
                {onDismiss ? (
                  <button
                    aria-label={t('suggestions.dismiss', names)}
                    className="comms-icon-button"
                    disabled={!suggestion.canAct || busy}
                    onClick={() => onDismiss(suggestion)}
                    title={standing ?? t('suggestions.dismiss', names)}
                    type="button"
                  >
                    <Icon name="x" size="md" />
                  </button>
                ) : null}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
