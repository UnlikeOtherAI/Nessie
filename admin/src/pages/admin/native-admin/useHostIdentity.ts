import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useConfigureSiteAgentHostIdentity, useSiteAgentHostIdentity } from '../../../facades/site-agents/host-identity'
import { validateHostIdentityInput } from '../../../components/features/site-agents/validation'
import { useAdminList } from './AdminContent'
import type { AdminItem, FormValues } from '../../../lib/native-admin-presentation'

export function useHostIdentity(id: string) {
  const { t } = useTranslation('siteAgents')
  const { state } = useAdminList()
  const query = useSiteAgentHostIdentity(id)
  const action = useConfigureSiteAgentHostIdentity(id)
  const busy = action.isPending
  const [errors, setErrors] = useState<{ tenant?: string; key?: string }>({})
  const current = query.data
  const items: AdminItem[] = [{ kind: 'row', id: 'host', label: t('hostIdentityTitle'), detail: t('hostIdentityHelp') }]
  const pending = state(query, t('loadError'))
  if (pending) return { items: [...items, ...pending], busy }
  if (current?.health === 'reauthorization_required' || current?.health === 'unavailable') items.push({
    kind: 'notice', id: 'health', tone: 'warning',
    label: t(current.health === 'reauthorization_required' ? 'hostReauthorize' : 'hostUnavailable'),
  })
  const submit = (enabled: boolean) => (values: FormValues) => {
    const result = validateHostIdentityInput(values.tenant ?? '', values.key ?? '')
    action.reset()
    if (!result.ok) {
      setErrors({ tenant: result.tenantErrorKey && t(result.tenantErrorKey),
        key: result.keyErrorKey && t(result.keyErrorKey) })
      return
    }
    setErrors({})
    action.mutate({ enabled, publicKey: result.publicKey, externalTenantRef: result.externalTenantRef })
  }
  const form = 'host'
  items.push(
    { kind: 'field', form, id: 'tenant', label: t('hostTenant'), required: true,
      value: current?.externalTenantRef ?? '', limit: 128, error: errors.tenant, disabled: busy },
    { kind: 'area', form, id: 'key', label: t('hostKey'), required: true,
      value: current ? JSON.stringify(current.publicKey, null, 2) : '', error: errors.key, disabled: busy },
  )
  if (action.isError) items.push({ kind: 'notice', id: 'host-error', tone: 'danger', label: t('saveError') })
  if (action.isSuccess) items.push({ kind: 'notice', id: 'host-saved', tone: 'success', label: t('saved') })
  items.push({ kind: 'submit', id: 'authorize', form, primary: true,
    label: t(busy ? 'saving' : 'hostAuthorize'), run: submit(true), disabled: busy })
  if (current?.enabled) items.push({ kind: 'submit', id: 'disable', form, danger: true,
    label: t('hostDisable'), run: submit(false), disabled: busy })
  return { items, busy }
}
