import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOpsHealth, useRefreshOpsHealth } from '../../../facades/ops-health/hooks'
import { usePlatformPortraitRedrawPlan, useStartPlatformPortraitRedraw } from '../../../facades/ops-health/portrait-redraw'
import type { AdminItem, AdminPublisher, AdminSheet } from '../../../lib/native-admin-presentation'
import { AdminContent, useAdminList } from './AdminContent'

export default function OpsHealth({ publish }: AdminPublisher) {
  const { t, i18n } = useTranslation('operations')
  const { t: common } = useTranslation('common')
  const { state } = useAdminList()
  const query = useOpsHealth()
  const refresh = useRefreshOpsHealth()
  const plan = usePlatformPortraitRedrawPlan()
  const start = useStartPlatformPortraitRedraw()
  const [confirming, setConfirming] = useState(false)
  const date = (value: string) => new Date(value).toLocaleString(i18n.language)
  const items: AdminItem[] = [
    { kind: 'row', id: 'description', label: t('health.description') },
    { kind: 'button', id: 'refresh', label: t('health.refresh'), disabled: refresh.isPending,
      run: () => refresh.mutate() },
  ]
  const pending = state(query, t('health.loadFailed'))
  const data = query.data
  if (pending || !data || query.isPlaceholderData) {
    return <AdminContent title={t('health.title')} publish={publish} items={[...items, ...pending ?? []]} />
  }
  const row = (id: string, label: string, detail?: string) => items.push({ id, kind: 'row', label, detail })
  const { worker, queue, deadJobs, deadLetters, rateLimit } = data
  row('worker', t('health.worker'), t(`health.workerStatus.${worker.status}`))
  row('runners', t('health.activeRunners'), String(worker.activeRunners))
  row('heartbeat', t('health.lastHeartbeat'), worker.heartbeatAgeSeconds == null ? '—'
    : t('health.seconds', { count: worker.heartbeatAgeSeconds }))
  row('queue', t('health.queue'))
  for (const key of ['pending', 'processing', 'done', 'dead'] as const) row(key, t(`health.${key}`), String(queue[key]))

  row('portraits', t('health.portraits.title'), t('health.portraits.description'))
  const counts = !plan.isError && !plan.isPlaceholderData ? plan.data : undefined
  const disabled = !counts || counts.agents + counts.listingPortraits === 0 || start.isPending
  if (counts) {
    row('agents', t('health.portraits.agents'), String(counts.agents))
    row('listings', t('health.portraits.listings'), String(counts.listingPortraits))
    row('kept', t('health.portraits.kept'), String(counts.kept))
  } else items.push(...state(plan, t('health.loadFailed')) ?? [])
  if (start.isSuccess) items.push({ id: 'started', kind: 'notice', tone: 'success', label: t('health.portraits.started') })
  if (start.isError) items.push({ id: 'failed', kind: 'notice', tone: 'danger', label: t('health.portraits.failed') })
  items.push({ id: 'redraw', kind: 'button', label: t('health.portraits.redraw'), disabled,
    run: () => setConfirming(true) })
  let sheet: AdminSheet | undefined
  if (confirming && counts) {
    const close = () => setConfirming(false)
    sheet = { title: t('health.portraits.confirmTitle'), close, items: [
      { id: 'charge', kind: 'notice', tone: 'warning', label: t('health.portraits.confirmBody', {
        agents: counts.agents, listings: counts.listingPortraits,
      }) },
      { id: 'confirm', kind: 'button', label: t('health.portraits.redraw'), primary: true, disabled,
        run: () => { close(); start.mutate() } },
      { id: 'cancel', kind: 'button', label: common('cancel'), run: close },
    ] }
  }

  row('jobs', t('health.deadJobs', { count: deadJobs.length }))
  if (!deadJobs.length) row('no-jobs', t('health.noDeadJobs'))
  for (const job of deadJobs) row('job-' + job.id, job.topic, [
    t('health.attempt', { attempt: job.attempt, max: job.maxAttempts }), date(job.enqueuedAt), job.errorMessage,
  ].filter(Boolean).join('\n'))
  row('letters', t('health.deadMessages', { count: deadLetters.count }))
  if (!deadLetters.recent.length) row('no-letters', t('health.noDeadMessages'))
  for (const message of deadLetters.recent) row('letter-' + message.id, message.subject ?? t('health.noSubject'),
    t('health.attempts', { count: message.attempts }) + ' · ' + date(message.createdAt))
  row('deployment', t('health.rateLimitDeployment'), t('health.rateLimitDeploymentDescription'))
  const deployment = rateLimit?.deploymentWide
  if (!deployment?.available) row('unavailable', t('health.rateLimitUnavailable'))
  else if (!deployment.buckets.length) row('none', t('health.noLimiter'))
  else for (const bucket of deployment.buckets) row('bucket-' + bucket.bucket, bucket.bucket, [
    t('health.limiterWindow', { identities: bucket.identities, busiest: bucket.maxCount, limit: bucket.limit }),
    bucket.limitedIdentities ? t('health.lockedOut', { count: bucket.limitedIdentities }) : undefined,
  ].filter(Boolean).join('\n'))
  row('instance', t('health.rateLimitInstance'), t('health.rateLimitInstanceDescription'))
  for (const key of ['checks', 'limited', 'storeErrors'] as const) {
    row(key, t(`health.${key}`), String(rateLimit?.thisInstance[key] ?? 0))
  }
  return <AdminContent title={t('health.title')} publish={publish} items={items} sheet={sheet} />
}
