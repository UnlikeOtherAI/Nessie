import { BILLING_REGIONS } from '../../../facades/billing/region'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useOrganisationRegion } from '../../../components/features/billing/BillingRegionChoice'
import { useAdminList } from './AdminContent'

export function useRegionItems(onSet?: () => void): AdminItem[] {
  const { t, capability, region, state, save, detected, error } = useOrganisationRegion()
  const { state: pending } = useAdminList()
  if (state.kind === 'none' || (state.kind === 'view' && state.view.region)) return []
  const query = pending({ isPending: state.kind === 'loading', isError: state.kind === 'error',
    refetch: () => state.kind === 'error' && state.failed === 'capability' ? capability.refetch() : region.refetch(),
  }, t('region.loadFailed'), 'region-')
  if (query || state.kind !== 'view') return query ?? []
  if (!state.view.can_set) return [{ id: 'manager', kind: 'notice', label: t('region.managerChooses') }]
  const items: AdminItem[] = [{ id: 'region', kind: 'notice', label: t('region.explanation') },
    { id: 'permanent', kind: 'notice', tone: 'warning', label: t('region.permanent') }]
  for (const { region } of BILLING_REGIONS) items.push({ id: 'region-' + region, kind: 'button',
    label: t('region.billIn.' + region), primary: region === detected, disabled: save.isPending,
    run: () => { save.reset(); save.mutate(region, { onSuccess: () => onSet?.() }) } })
  if (error) items.push({ id: 'region-error', kind: 'notice', tone: 'danger', label: error })
  return items
}
