import { useTranslation } from 'react-i18next'
import { useLocalUsage } from '../../../facades/usage/hooks'
import type { AdminItem, AdminPublisher, AdminScreen } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTabParam } from '../../../navigation/useTabParam'
import { ROW_HREF, USAGE_BY, USAGE_PERIODS } from '../../../components/features/usage/local-usage'
import { cacheReadShare, formatCacheShare, formatEstimate, formatTokens, formatUsd } from '../../../components/features/usage/usage-format'
import { AdminContent, useAdminList } from './AdminContent'

/** Mounted only after the session has confirmed operator access. */
export function LocalUsage(frame: AdminScreen & AdminPublisher) {
  const open = useOpenRoute()
  const { t } = useTranslation('operations')
  const { t: billing } = useTranslation('billing')
  const { t: pricing } = useTranslation('opsBudget')
  const { state } = useAdminList()
  const [by, setBy] = useTabParam('by', USAGE_BY, 'team')
  const [period, setPeriod] = useTabParam('period', USAGE_PERIODS, 'month')
  const usage = useLocalUsage(by, period, true)
  const items: AdminItem[] = [...frame.items,
    { id: 'usage', kind: 'row', label: t('telemetry.localUsage.title'),
      detail: t('telemetry.localUsage.description').replace(/<\/?(?:billing|modelPricing)>/g, '') },
    { id: 'pricing', kind: 'row', label: pricing('pricing.title'), run: () => void open('/admin/advanced/pricing') },
    { id: 'billing', kind: 'row', label: billing('title'), run: () => void open('/admin/billing') },
    { id: 'by', kind: 'tabs', label: t('telemetry.localUsage.breakdownBy'), selected: by,
      choices: USAGE_BY.map(id => ({ id, label: t(`telemetry.localUsage.by.${id}`), run: () => setBy(id) })) },
    { id: 'period', kind: 'chips', label: t('telemetry.localUsage.periodLabel'), selected: period,
      choices: USAGE_PERIODS.map(id => ({ id, label: t(`telemetry.localUsage.period.${id}`),
        run: () => setPeriod(id) })) },
  ]
  const pending = state(usage, t('telemetry.localUsage.loadFailed'), 'usage-')
  const data = usage.data
  if (pending) items.push(...pending)
  else if (usage.isPlaceholderData || !data) items.push({ id: 'usage-loading', kind: 'loading' })
  else {
    const phrase = t(`telemetry.localUsage.periodPhrase.${data.period}`)
    items.push({ id: 'total', kind: 'row',
      label: t('telemetry.localUsage.totalDescription', {
        tokens: formatTokens(data.totalTokens), amount: formatUsd(data.estimatedCost), period: phrase,
      }),
      detail: cacheReadShare(data) === null ? undefined : t('telemetry.localUsage.cacheDescription', {
        share: formatCacheShare(data), tokens: formatTokens(data.cacheReadTokens),
      }) })
    if (data.unpricedTokens > 0) items.push({ id: 'unpriced', kind: 'notice', tone: 'warning',
      label: t('telemetry.localUsage.unpricedNotice', { count: formatTokens(data.unpricedTokens) }) },
    { id: 'set-price', kind: 'button', label: t('telemetry.localUsage.setPrice'),
      run: () => void open('/admin/advanced/pricing') })
    if (!data.rows.length) items.push({ id: 'usage-empty', kind: 'empty',
      label: t('telemetry.localUsage.empty', { period: phrase }) })
    data.rows.forEach((row, index) => {
      const named = row.kind === 'named' && row.id && row.name
      const href = named && row.id ? ROW_HREF[by]?.(row.id) : null
      const grouped = row.kind === 'private_agents'
      const name = row.kind === 'named' ? named || t('telemetry.localUsage.unnamed')
        : t(`telemetry.localUsage.rows.${by}.${row.kind}`)
      const count = grouped && row.count ? t('telemetry.localUsage.privateAgentsCount', {
        count: formatTokens(row.count),
      }) : ''
      const detail = [grouped && t('telemetry.localUsage.privateNames'),
        t('telemetry.localUsage.tokensCount', { count: formatTokens(row.totalTokens) }),
        t('telemetry.localUsage.fromCache') + ' · ' + formatCacheShare(row),
        t('telemetry.estimatedCost') + ' · ' + formatEstimate(row)]
      items.push({ id: 'usage-' + index, kind: 'row', label: name + count, detail: detail.filter(Boolean).join('\n'),
        run: href ? () => void open(href) : undefined })
    })
  }
  return <AdminContent {...frame} items={items} />
}
