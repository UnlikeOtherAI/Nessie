import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import {
  useSetAgentToolPolicyEntry, useSetToolRegistryStatus,
} from '../../../facades/tool-grants/hooks'
import type { AdminItem, AdminPublisher, AdminSheet } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { explicitToolAccess, isReviewable } from '../../../components/features/workflow-tools/tool-access'
import { useToolDetail } from '../../../components/features/workflow-tools/useToolDetail'
import { useToolLabels } from './useToolLabels'
import { AdminContent, useAdminList } from './AdminContent'

const sections = ['inputSchema', 'outputSchema', 'transportConfig'] as const
type Section = typeof sections[number]

export default function ToolDetail({ publish }: AdminPublisher) {
  const { t } = useTranslation('workflowTools')
  const { t: common } = useTranslation('common')
  const labels = useToolLabels()
  const open = useOpenRoute()
  const { state } = useAdminList()
  const id = useLocation().pathname.split('/').at(-1)
  const { isOrganizationAdmin, toolsQuery, policyTargetsQuery, tool, deepWaterDependencyPolicyKeys } = useToolDetail(id)
  const status = useSetToolRegistryStatus()
  const policy = useSetAgentToolPolicyEntry()
  const [section, show] = useState<Section>()
  const title = t('detail.title')
  if (!isOrganizationAdmin) return <AdminContent title={title} publish={publish}
    items={[{ id: 'denied', kind: 'empty', label: common('adminAccessRequired') }]} />
  const progress = state(toolsQuery, t('detail.loadToolsError'))
  if (progress || !tool) return <AdminContent title={title} publish={publish}
    items={progress ?? [{ id: 'missing', kind: 'empty', label: t('detail.notFound') }]} />

  const items: AdminItem[] = [
    { id: 'description', kind: 'row', label: labels(tool), detail: tool.description },
  ]
  for (const [field, detail] of [
    ['toolId', tool.toolId], ['scopeKey', tool.scopeKey], ['version', tool.version],
    ['enabled', t(tool.enabled ? 'field.yes' : 'field.no')], ['tags', tool.tags.join(', ') || '—'],
    ['bundle', tool.bundleId ?? '—'], ['mcpInstance', tool.mcpInstanceId ?? '—'],
  ] as const) items.push({ id: field, kind: 'row', label: t(`field.${field}`), detail })
  for (const key of sections) {
    if (tool[key] != null) items.push({ id: key, kind: 'row', label: t(`field.${key}`), run: () => show(key) })
  }
  let sheet: AdminSheet | undefined
  if (section && tool[section] != null) {
    const close = () => show(undefined)
    sheet = { title: t(`field.${section}`), close, items: [
      { id: 'data', kind: 'code', label: tool.label, value: JSON.stringify(tool[section], null, 2),
        copy: common('copy'), copied: common('copied') },
      { id: 'close', kind: 'button', label: common('close'), run: close },
    ] }
  }
  if (isReviewable(tool)) {
    items.push({ id: 'review', kind: 'row', label: t('review.title'),
      detail: t(tool.status === 'pending_review' ? 'review.pending'
        : tool.status === 'active' ? 'review.approved' : 'review.disabled') })
    if (status.isError) items.push({ id: 'refused', kind: 'notice', tone: 'danger', label: t('review.error') })
    for (const next of ['active', 'disabled'] as const) {
      items.push({ id: next, kind: 'button', label: t(next === 'active' ? 'review.approve' : 'review.disable'),
        danger: next === 'disabled', primary: next === 'active', disabled: status.isPending || tool.status === next,
        run: () => status.mutate({ status: next, toolRegistryEntryIds: [tool.id] }) })
    }
  }
  items.push({ id: 'access', kind: 'row', label: t('detail.agentAccess'),
    detail: t(tool.requiresExplicitGrant ? 'detail.explicitHint' : 'detail.agentChoiceHint') })
  if (!tool.requiresExplicitGrant) items.push({ id: 'agents', kind: 'row', label: t('detail.agentsLink'),
    run: () => void open('/admin/agents') })
  else {
    const pending = state(policyTargetsQuery, t('detail.loadAgentsError'), 'agents-')
    const targets = policyTargetsQuery.data ?? []
    if (pending) items.push(...pending)
    else if (!targets.length) items.push({ id: 'empty', kind: 'empty', label: t('access.noEditableAgents') })
    else {
      const rows = targets.map(target => ({
        target, ...explicitToolAccess(target, tool, deepWaterDependencyPolicyKeys),
      }))
      const granted = rows.filter(row => row.baseline).length
      items.push({ id: 'granted', kind: 'row', label: t('access.explicitCount', { granted, total: rows.length }),
        detail: t('access.explicitHelp') })
      rows.forEach(({ target, baseline, alwaysHeld, updaterManaged }, index) => {
        const active = policy.variables?.agentId === target.id
        items.push({ id: 'policy-' + index, kind: 'switchRow', label: target.name,
          detail: [target.agentKind === 'personal_assistant' && t('access.personalAssistant'), target.role,
            alwaysHeld && t('access.personalAssistantAlwaysHeld'), updaterManaged && t('access.managedTitle')]
            .filter(Boolean).join(' · '),
          checked: active && policy.isPending ? policy.variables.enabled : baseline,
          run: alwaysHeld || updaterManaged || policy.isPending || policyTargetsQuery.isFetching ? undefined
            : () => policy.mutate({ agentId: target.id, enabled: !baseline, toolRegistryEntryId: tool.id }) })
        if (active && policy.isError) items.push({ id: 'grant-error', kind: 'notice', tone: 'danger',
          label: t('access.grantError') })
      })
    }
  }
  return <AdminContent title={tool.label} items={items} sheet={sheet} publish={publish} />
}
