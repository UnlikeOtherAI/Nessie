import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useIsOrganizationAdmin, useIsSuperAdmin } from '../../../facades/auth/hooks'
import { useUoaBillingCapability } from '../../../facades/billing/hooks'
import type { AdminItem, AdminPublisher, AdminScreen, AdminSheet } from '../../../lib/native-admin-presentation'
import { older, RULES, useCreditBudgets } from '../../../components/features/usage/useCreditBudgets'
import { gbOf, useStorageQuotas } from '../../../components/features/usage/useStorageQuotas'
import { formatBytes } from '../../../components/features/usage/usage-format'
import { AdminContent, useAdminList } from './AdminContent'
import { LocalUsage } from './LocalUsage'

type Frame = AdminScreen & AdminPublisher & { scopeKey: string }

export default function Usage({ publish }: AdminPublisher) {
  const { t: operations } = useTranslation('operations')
  const { t: billing } = useTranslation('billing')
  const capability = useUoaBillingCapability()
  const { state } = useAdminList()
  const frame = { title: operations('rootPages.usageTitle'), publish }
  const scope = capability.data?.scope
  const scopeKey = scope ? JSON.stringify(scope) : 'pending'
  if (capability.isSuccess && scope?.userId) {
    const manager = capability.data.canManageBilling
    return <Budgets {...frame} items={[]} key={scopeKey + manager} scopeKey={scopeKey} canManageBilling={manager} />
  }
  const message = billing('cycles.managerOnly')
  const items: AdminItem[] = state(capability, message, 'billing-')
    ?? [{ id: 'unavailable', kind: 'notice', label: message, tone: 'warning' }]
  return <Limits {...frame} items={items} key={scopeKey} scopeKey={scopeKey} />
}

function Budgets({ scopeKey, canManageBilling, ...frame }: Frame & { canManageBilling: boolean }) {
  const { state } = useAdminList()
  const { t, commonT, projects, budgets, autosave, refusal, chosen, choose, pendingDelete,
    setPendingDelete, confirmDelete } = useCreditBudgets({ scopeKey, canManageBilling })
  const items: AdminItem[] = [{ id: 'budgets', kind: 'row', label: t('budgets.title'), detail: t('budgets.intro') }]
  const progress = state(budgets, t('budgets.loadError'), 'budgets-')
  const saving = autosave.state === 'saving'
  if (progress) items.push(...progress)
  else {
    if (!budgets.data?.budgets.length) items.push({ id: 'empty', kind: 'empty', label: t('budgets.empty') })
    budgets.data?.budgets.forEach((budget, index) => {
      const id = 'budget-' + index
      const name = t(`budgets.scope.${budget.scope_type}`) + ' · ' + t(`budgets.period.${budget.period}`)
      const mode = chosen[budget.policy_id] ?? budget.mode
      const subject = budget.scope_type === 'project'
        ? projects.data?.find(project => project.id === budget.scope_id)?.name ?? budget.scope_id
        : budget.scope_type === 'run' ? budget.scope_id : null
      const label = [name, subject].filter(Boolean).join(' · ')
      const status = [t(`budgets.mode.${mode}`),
        budget.limit_credits !== null && t('budgets.limit', { amount: budget.limit_credits })]
      const amount = t('budgets.spentHeld', { spent: budget.spent_credits, held: budget.held_credits })
      const remaining = budget.limit_credits === null ? null : budget.remaining_credits === null
        ? t('budgets.unknownRemaining') : t('budgets.remaining', { amount: budget.remaining_credits })
      items.push({ id, kind: 'row', label,
        detail: [status.filter(Boolean).join(' · '), amount, remaining, canManageBilling && older(mode)
          && t('budgets.olderHint')].filter(Boolean).join('\n'),
        choices: canManageBilling && !saving ? [{ id: 'delete', label: t('budgets.delete'), danger: true,
          run: () => setPendingDelete(budget) }] : undefined })
      if (canManageBilling && !saving) items.push({
        id: id + '-mode', kind: 'select', label: t('budgets.modeFor', { budget: label }), selected: mode,
        choices: [...(older(mode) ? [{ id: mode, label: t(`budgets.mode.${mode}`), run: () => undefined }] : []),
          ...RULES.map(rule => ({ id: rule, label: t(`budgets.mode.${rule}`), run: () => choose(budget, rule) }))],
      })
    })
  }
  if (autosave.state === 'failed') {
    items.push({ id: 'budget-failed', kind: 'notice', tone: 'danger',
      label: refusal === 'conflict' ? commonT('autosave.conflict') : t('budgets.saveError') })
    if (refusal !== 'conflict') items.push({ id: 'budget-retry', kind: 'button',
      label: commonT('autosave.retry'), run: autosave.retry })
  } else if (saving || autosave.state === 'saved') {
    items.push({ id: 'budget-status', kind: 'notice', label: commonT(`autosave.${autosave.state}`) })
  }
  const close = () => setPendingDelete(null)
  const sheet: AdminSheet | undefined = pendingDelete && canManageBilling ? {
    title: t('budgets.deleteTitle'), close, items: [
      { id: 'warning', kind: 'notice', tone: 'warning', label: t('budgets.deleteBody') },
      { id: 'confirm', kind: 'button', label: t('budgets.delete'), danger: true, run: confirmDelete },
      { id: 'cancel', kind: 'button', label: commonT('cancel'), run: close },
    ],
  } : undefined
  return <Limits {...frame} scopeKey={scopeKey} items={items} sheet={sheet} />
}

function Limits({ scopeKey, ...frame }: Frame) {
  const organizationAdmin = useIsOrganizationAdmin()
  if (organizationAdmin) return <Quotas {...frame} key={scopeKey} scopeKey={scopeKey} />
  return <UsageBreakdown {...frame} />
}

function Quotas({ scopeKey, ...frame }: Frame) {
  const { state } = useAdminList()
  const { t: common } = useTranslation('common')
  const { t, quotas, invalid, setInvalid, leave, autosave } = useStorageQuotas({ scopeKey })
  const [editing, edit] = useState<string>()
  const items: AdminItem[] = [...frame.items,
    { id: 'storage', kind: 'row', label: t('storage.title'), detail: t('storage.intro') }]
  const progress = state(quotas, t('storage.loadError'), 'storage-')
  const saving = autosave.state === 'saving'
  if (progress) items.push(...progress)
  else quotas.data?.quotas.forEach((row, index) => {
    items.push({ id: 'storage-' + index, kind: 'row', label: row.name,
      detail: t('storage.used', { used: formatBytes(Number(row.usedBytes)),
        limit: row.limitBytes === null ? t('storage.unlimited') : formatBytes(Number(row.limitBytes)) }),
      run: saving ? undefined : () => edit(row.scopeId) })
  })
  if (autosave.state === 'failed') items.push(
    { id: 'storage-failed', kind: 'notice', tone: 'danger', label: t('storage.saveError') },
    { id: 'storage-retry', kind: 'button', label: common('autosave.retry'), run: autosave.retry })
  else if (saving || autosave.state === 'saved') items.push({
    id: 'storage-status', kind: 'notice', label: common(`autosave.${autosave.state}`),
  })
  let sheet = frame.sheet
  const quota = quotas.data?.quotas.find(row => row.scopeId === editing)
  if (quota && !progress) {
    const close = () => { setInvalid(null); edit(undefined) }
    const form = 'quota'
    sheet = { title: quota.name, close, items: [
      { id: 'gb', form, kind: 'field', label: t('storage.limitFor', { scope: quota.name }),
        value: gbOf(quota), placeholder: 'GB', detail: t('storage.limitLabel'),
        error: invalid === quota.scopeId ? t('storage.limitInvalid') : undefined },
      { id: 'save', form, kind: 'submit', label: common('save'), primary: true,
        run: values => { if (leave(quota, values.gb)) close() } },
      { id: 'cancel', kind: 'button', label: common('cancel'), run: close },
    ] }
  }
  return <UsageBreakdown {...frame} items={items} sheet={sheet} />
}

function UsageBreakdown(frame: AdminScreen & AdminPublisher) {
  const operator = useIsSuperAdmin()
  return operator ? <LocalUsage {...frame} /> : <AdminContent {...frame} />
}
