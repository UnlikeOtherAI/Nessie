import { ApiClientError } from '@nessie/client-core'
import { useEffect, useState } from 'react'
import { SURFACE_DESCRIPTIONS } from '../../../components/features/agents/page/AgentAdvancedTab'
import { agentAdvancedSurfaces, agentPageViewLabel } from '../../../components/features/agents/page/agent-page-tabs'
import { useUpdateAgent } from '../../../facades/agents/hooks'
import { useAgentPackageSummary, useDownloadAgentPackage } from '../../../facades/agent-templates/hooks'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AdminItem, AdminSheet } from '../../../lib/native-admin-presentation'
import { AdminContent, useAdminList } from './AdminContent'
import type { AgentView } from './AgentDetail'
import { useAgentRemoval } from './Agents'

export function AgentAdvanced(props: AgentView) {
  const { agent, canEdit, builtIn, selectView, frame, onDeleted, t } = props
  const toggle = useTodosToggle(props)
  const removal = useAgentRemoval(onDeleted)
  const [preview, show] = useState(false)
  const manages = canEdit && !builtIn
  const summary = useAgentPackageSummary(agent.id, manages && preview)
  const download = useDownloadAgentPackage(agent.id)
  const { state } = useAdminList()
  const items = [...frame.items]
  for (const view of agentAdvancedSurfaces(agent)) items.push({ id: 'open-' + view, kind: 'row',
    label: agentPageViewLabel(view, t), detail: t(SURFACE_DESCRIPTIONS[view]), run: () => selectView(view) })
  if (!builtIn) items.push(...toggle)
  let sheet: AdminSheet | undefined
  if (manages) {
    items.push({ id: 'package', kind: 'row', label: t('package.rowTitle'), detail: t('package.rowBody'),
      run: () => { download.reset(); show(true) } },
    { id: 'delete', kind: 'row', label: t('settings.deleteAgent'), detail: t('settings.deleteBody'),
      danger: true, run: () => removal.select(agent.id) })
    if (removal.id === agent.id) sheet = removal.confirm(agent)
    if (preview) {
      const close = () => { if (!download.isPending) show(false) }
      const fields: AdminItem[] = [{ id: 'intro', kind: 'notice', label: t('package.intro') }]
      const refused = summary.error instanceof ApiClientError && summary.error.code === 'AGENT_STORE_NOT_PUBLISHABLE'
      const busy = state(summary, refused ? t('package.refused') : formErrorMessage(summary.error, t('package.failed')))
      const data = summary.data
      if (busy) fields.push(...busy)
      else if (data) {
        for (const row of data.agents) fields.push({ id: 'agent-' + row.id, kind: 'row', label: row.name,
          meta: row.lead && data.agents.length > 1 ? t('package.lead') : undefined,
          detail: [row.documents && t('package.documents', { count: row.documents }),
            row.checklists && t('package.checklists', { count: row.checklists }),
            row.schedules && t('package.schedules', { count: row.schedules }),
            t(row.picture ? 'package.picture' : 'package.noPicture')].filter(Boolean).join(' · ') })
        if (data.skills.length) fields.push({ id: 'included', kind: 'notice',
          label: t('package.skills', { names: data.skills.join(', ') }) })
        if (data.leftOut.length) fields.push({ id: 'omitted', kind: 'row', label: t('package.leftOutTitle'),
          detail: data.leftOut.map(item => t('package.leftOut.' + (item.kind === 'sub_agent' && item.name
            ? 'sub_agent_named' : item.kind), { agent: item.agent ?? '', name: item.name ?? '' })).join('\n') })
        fields.push({ id: 'next', kind: 'notice', label: t('package.next') })
        if (download.isError) fields.push({ id: 'failed', kind: 'notice', tone: 'danger',
          label: formErrorMessage(download.error, t('package.failed')) })
        fields.push({ id: 'download', kind: 'button', label: t(download.isPending ? 'package.downloading' : 'package.download'),
          primary: true, disabled: download.isPending,
          run: () => download.mutate(data.fileName, { onSuccess: () => show(false) }) })
      }
      fields.push({ id: 'close', kind: 'button', label: t('package.close'), disabled: download.isPending,
        run: close })
      sheet = { title: t('package.title', { name: agent.name }), items: fields, close }
    }
  }
  return <AdminContent {...frame} items={items} sheet={sheet} />
}

export function useTodosToggle({ agent, t, canEdit }: AgentView) {
  const admin = useIsOrganizationAdmin()
  const [pressed, press] = useState<boolean>()
  const update = useUpdateAgent()
  useEffect(() => {
    if (pressed === agent.todosEnabled) press(undefined)
  }, [agent.todosEnabled, pressed])
  const items: AdminItem[] = []
  const checked = pressed ?? agent.todosEnabled
  items.push({ id: 'enable-todos', kind: 'switchRow', label: t('config.enableTodos'), checked,
    detail: [t('config.todosHelp'), !admin && canEdit && t('config.todosOwnerOnly')].filter(Boolean).join('\n'),
    run: admin && canEdit && !update.isPending ? () => {
      press(!checked)
      update.mutate({ agentId: agent.id, todosEnabled: !checked }, { onError: () => press(undefined) })
    } : undefined })
  if (update.isError) items.push({ id: 'todos-error', kind: 'notice', tone: 'danger',
    label: formErrorMessage(update.error, t('errors.saveFailed')) })
  return items
}
