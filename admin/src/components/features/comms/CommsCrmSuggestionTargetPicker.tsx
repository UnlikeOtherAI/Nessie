import { Skeleton } from '../../primitives/Skeleton'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ClientRecordReferenceSchema, type CommsContactSummary, type CommsCrmSuggestion } from '@nessie/schemas'
import { useCustomerAuthorities } from '../../../facades/comms-crm/hooks'
import { useCrmCatalog } from '../../../facades/comms-crm/profiles'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Dialog } from '../../shared/Dialog'
import { CrmReferenceInput } from './crm-records/CrmReferenceInput'

export type CrmSuggestionTarget = {
  kind: 'person' | 'business'
  provider: 'deepcrm' | 'hubspot'
  objectId: string
  recordId: string
  displayName: string
}

const chip = 'admin-button admin-button-secondary admin-button-compact max-w-full'

/**
 * Whose a found number or email is, when the message does not say. The likely
 * owners are offered as chips — the person this conversation is linked to and
 * the business the message named — beside Someone else…, which opens the
 * shared record picker over the selected team's person and business records.
 * Choosing any of them is the decision: the detail is added to it at once.
 */
export const CommsCrmSuggestionTargetPicker = ({ contact, disabled, onChoose, pickerTitle, suggestion }: {
  contact: CommsContactSummary | null
  disabled: boolean
  onChoose: (target: CrmSuggestionTarget) => void
  /** The question the picker answers, naming the number or email. */
  pickerTitle: string
  suggestion: CommsCrmSuggestion
}) => {
  const { t } = useTranslation('comms')
  const { me } = useAuthSession()
  const teamId = me?.context.teamId ?? ''
  const authorities = useCustomerAuthorities()
  const authority = authorities.data?.authorities.find((item) => item.teamId === teamId)
  const catalog = useCrmCatalog(authority ? { provider: authority.provider, teamId } : null)
  const [picking, setPicking] = useState(false)
  const personObjectId = catalog.data?.mapping?.objects.person
  const businessObjectId = catalog.data?.mapping?.objects.business
  if (authorities.isPending || (authority && catalog.isPending)) {
    return <Skeleton label={t('crmSuggestions.targetLoading')} variant="list" />
  }
  if (authorities.isError || catalog.isError) {
    return (
      <span className="flex flex-wrap items-center gap-1.5 text-xs text-[color:var(--tx3)]" role="alert">
        {t('crmSuggestions.targetFailed')}
        <button className="admin-button admin-button-secondary admin-button-compact" disabled={disabled}
          onClick={() => void (authorities.isError ? authorities.refetch() : catalog.refetch())} type="button">
          {t('crmSuggestions.retry')}
        </button>
      </span>
    )
  }
  const targets = [personObjectId, businessObjectId].filter((id): id is string => Boolean(id))
  if (!authority || !targets.length) {
    return <span className="text-xs text-[color:var(--tx3)]">{t('crmSuggestions.targetUnavailable')}</span>
  }
  const link = contact?.recordLink
  const likely: CrmSuggestionTarget[] = [
    ...(link?.status === 'ready' && link.key.provider === authority.provider && personObjectId ? [{
      kind: 'person' as const, provider: authority.provider, objectId: personObjectId,
      recordId: link.key.recordId, displayName: link.record.displayName,
    }] : []),
    ...(suggestion.companyName && suggestion.businessRecordId && businessObjectId ? [{
      kind: 'business' as const, provider: authority.provider, objectId: businessObjectId,
      recordId: suggestion.businessRecordId, displayName: suggestion.companyName,
    }] : []),
  ]
  return (
    <>
      {likely.map((target) => (
        <button aria-label={t('crmSuggestions.addTo', { name: target.displayName })} className={chip}
          disabled={disabled} key={`${target.kind}:${target.recordId}`} onClick={() => onChoose(target)}
          type="button">
          <span className="truncate">{target.displayName}</span>
        </button>
      ))}
      <button aria-haspopup="dialog" className={chip} disabled={disabled} onClick={() => setPicking(true)}
        type="button">
        {t('crmSuggestions.someoneElse')}
      </button>
      {picking ? (
        <Dialog onClose={() => setPicking(false)} open size="lg" title={pickerTitle}>
          <div className="pt-3">
            <CrmReferenceInput
              disabled={disabled}
              onChange={(next) => {
                const reference = ClientRecordReferenceSchema.safeParse(next)
                if (!reference.success) return
                const kind = reference.data.objectId === personObjectId ? 'person'
                  : reference.data.objectId === businessObjectId ? 'business' : null
                if (!kind) return
                setPicking(false)
                onChoose({ kind, provider: authority.provider, objectId: reference.data.objectId,
                  recordId: reference.data.recordId, displayName: reference.data.displayName ?? '' })
              }}
              onOpen={(id) => { if (id === null) setPicking(false) }}
              open
              pickerId={suggestion.id}
              scope={{ kind: 'objects', provider: authority.provider, teamId }}
              targets={targets}
              toggle={false}
              value={null}
            />
          </div>
        </Dialog>
      ) : null}
    </>
  )
}
