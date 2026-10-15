import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ClientRecordReferenceSchema } from '@nessie/schemas'
import { useCustomerAuthorities } from '../../../facades/comms-crm/hooks'
import { useCrmCatalog } from '../../../facades/comms-crm/profiles'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { CrmReferenceInput } from './crm-records/CrmReferenceInput'

export type CrmSuggestionTarget = {
  kind: 'person' | 'business'
  provider: 'deepcrm' | 'hubspot'
  objectId: string
  recordId: string
  displayName: string
}

/** Reuse the CRM record picker, scoped to the selected team's person and business objects. */
export const CommsCrmSuggestionTargetPicker = ({ disabled, onChange, suggestionId, value }: {
  disabled: boolean
  onChange: (value: CrmSuggestionTarget | null) => void
  suggestionId: string
  value: CrmSuggestionTarget | null
}) => {
  const { t } = useTranslation('comms')
  const { me } = useAuthSession()
  const teamId = me?.context.teamId ?? ''
  const authorities = useCustomerAuthorities()
  const authority = authorities.data?.authorities.find((item) => item.teamId === teamId)
  const catalog = useCrmCatalog(authority ? { provider: authority.provider, teamId } : null)
  const personObjectId = catalog.data?.mapping?.objects.person
  const businessObjectId = catalog.data?.mapping?.objects.business
  const targets = [personObjectId, businessObjectId].filter((id): id is string => Boolean(id))
  const [open, setOpen] = useState<string | null>(null)
  if (authorities.isPending) return <p>{t('crmSuggestions.targetLoading')}</p>
  if (authorities.isError) return <div className="grid gap-2" role="alert">
    <p>{t('crmSuggestions.targetFailed')}</p>
    <button className="admin-button admin-button-secondary justify-self-start" disabled={disabled}
      onClick={() => void authorities.refetch()} type="button">{t('crmSuggestions.retry')}</button>
  </div>
  if (!authority) return <p>{t('crmSuggestions.targetUnavailable')}</p>
  if (catalog.isPending) return <p>{t('crmSuggestions.targetLoading')}</p>
  if (catalog.isError) return <div className="grid gap-2" role="alert">
    <p>{t('crmSuggestions.targetFailed')}</p>
    <button className="admin-button admin-button-secondary justify-self-start" disabled={disabled}
      onClick={() => void catalog.refetch()} type="button">{t('crmSuggestions.retry')}</button>
  </div>
  if (!targets.length) return <p>{t('crmSuggestions.targetUnavailable')}</p>
  return (
    <div className="grid gap-2">
      <p>{t('crmSuggestions.targetPrompt')}</p>
      <CrmReferenceInput disabled={disabled} onChange={(next) => {
        const reference = ClientRecordReferenceSchema.safeParse(next)
        if (!reference.success) return onChange(null)
        const kind = reference.data.objectId === personObjectId ? 'person'
          : reference.data.objectId === businessObjectId ? 'business' : null
        if (!kind) return onChange(null)
        onChange({ kind, provider: authority.provider, objectId: reference.data.objectId,
          recordId: reference.data.recordId, displayName: reference.data.displayName ?? '' })
      }} onOpen={setOpen} open={open === suggestionId} pickerId={suggestionId}
      scope={{ kind: 'objects', provider: authority.provider, teamId }}
      targets={targets} value={value ? { objectId: value.objectId, recordId: value.recordId,
        displayName: value.displayName } : null} />
    </div>
  )
}
