import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useOverview } from '../../../components/features/overview/useOverview'
import { AdminContent, useAdminList } from './AdminContent'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'

export default function Overview({ publish }: AdminPublisher) {
  const { text, t, billingText, allowed, administration, overview, unchecked, billingUnchecked, attention,
    billingPending, rows } = useOverview()
  const open = useOpenRoute()
  const { state } = useAdminList()
  const items: AdminItem[] = []
  const pending = state(overview, t('overview.loadFailed'))
  if (!allowed) {
    items.push({ id: 'access', kind: administration === undefined ? 'loading' : 'empty',
      label: t(administration === undefined ? 'overview.checkingAccess' : 'overview.accessDenied') })
  } else if (pending) items.push(...pending)
  else {
    if (unchecked) items.push({ id: 'unchecked', kind: 'notice', tone: 'warning', label: text(unchecked) })
    if (billingUnchecked) items.push(
      { id: 'unavailable', kind: 'notice', tone: 'warning', label: attention && attention.state !== 'confirmed'
        ? attention.message : billingText('overview.attentionUnavailable') },
      { id: 'billing', kind: 'row', label: billingText('page.creditsAndBillingTitle'),
        run: () => void open('/admin/billing') },
    )
    if (billingPending) items.push({ id: 'billing-status', kind: 'loading', label: t('overview.loading') })
    if (!rows.length && !billingPending && !billingUnchecked) items.push({
      id: 'empty', kind: 'empty', label: t('overview.emptyTitle'), detail: t('overview.emptyDetail'),
    })
    for (const tone of ['stopped', 'attention']) {
      for (const row of rows.filter(candidate => candidate.tone === tone)) items.push({
        kind: 'row', id: row.id, label: text(row.title), detail: text(row.detail),
        danger: tone === 'stopped', run: () => void open(row.href),
      })
    }
  }
  return <AdminContent title={t('overview.title')} items={items} publish={publish} />
}
