import { formatAccountId, type AppDetailRecord } from '@nessie/schemas'
import { useState } from 'react'
import { agentHref, useAppAgentList, useAppAgentSwitch } from '../../../components/features/apps/AppAgentAccessList'
import {
  agentAccessConsequence, agentAccessHeadline, agentAccessToggleLabel, appAccessNotice, type AgentAccessRow,
} from '../../../components/features/apps/agent-access-view'
import { appIsManagedDeepCrm } from '../../../components/features/apps/app-detail-view'
import { mcpInstanceToolsPath } from '../../../facades/tools/mcp-instance-tool-filter'
import { appText } from '../../../i18n/apps'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { AccountAgents } from './AccountAccess'
import { useAccountSection, type AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'

type Props = { frame: AccountFrame; app: AppDetailRecord }

export function AppAccess({ frame, app }: Props) {
  const [id, select] = useState<string>()
  const content = { ...frame, items: [...frame.items] }
  const section = useAccountSection(content)
  if (!app.connections.length || appIsManagedDeepCrm(app)) return <DirectAccess frame={frame} app={app} />
  for (const row of app.connections) content.items.push({ id: row.id, kind: 'row', label: row.displayName,
    run: () => select(row.id) })
  const current = app.connections.find(row => row.id === id)
  if (current) return <AccountAgents key={current.id} {...section(current.displayName, () => select(undefined))}
    accountId={formatAccountId('app', current.id)} />
  return <AdminContent {...content} />
}

function DirectAccess({ frame, app }: Props) {
  const { source, perTool, control, list, empty, toolRegistryEntryIds } = useAppAgentList({ app })
  const [selected, select] = useState<string>()
  const open = useOpenRoute()
  const { state } = useAdminList()
  const items = [...frame.items]
  const notice = appAccessNotice(control, mcpInstanceToolsPath)
  if (notice) {
    items.push({ id: 'control', kind: 'notice', label: notice.body })
    const href = notice.href
    if (href && notice.hrefLabel) items.push({ id: 'review', kind: 'button', label: notice.hrefLabel,
      run: () => void open(href) })
  }
  const pending = state({ ...source, isPending: source.isLoading }, appText('agentAccess.loadError'))
  if (pending) return <AdminContent {...frame} items={[...items, ...pending]} />
  if (empty) items.push({ id: 'empty', kind: 'empty', label: empty.message.title, detail: empty.message.body })
  if (list.rows.length) items.push({ id: 'summary', kind: 'notice', label: agentAccessHeadline(list) })
  for (const row of list.rows) {
    items.push({ id: row.agentId, kind: 'row', avatar: true, label: row.name,
      detail: [row.isPersonalAssistant && appText('agentAccess.assistant'), list.mode === 'managed' ? row.summary : row.role]
        .filter(Boolean).join(' · '),
      run: list.mode === 'managed' ? () => select(row.agentId) : () => void open(agentHref(row.agentId, perTool)) })
  }
  items.push({ id: 'consequence', kind: 'notice', label: agentAccessConsequence(list) })
  const row = list.rows.find(entry => entry.agentId === selected)
  if (row && list.mode === 'managed') return <Grant key={row.agentId} frame={{ ...frame, items }} app={app}
    row={row} ids={toolRegistryEntryIds} perTool={perTool} close={() => select(undefined)} />
  return <AdminContent {...frame} items={items} />
}

function Grant({ frame, app, row, ids, perTool, close }: Props & {
  row: AgentAccessRow; ids: readonly string[]; perTool: boolean; close: () => void
}) {
  const { setAccess, view, checked, toggle, error } = useAppAgentSwitch(row, ids)
  const open = useOpenRoute()
  const section = useAccountSection(frame)(row.name, close)
  section.items.push({ id: 'agent', kind: 'row', label: row.name, detail: view.summary ?? undefined,
    run: () => void open(agentHref(row.agentId, false)) },
  { id: 'toggle', kind: 'switchRow', label: agentAccessToggleLabel(view, app.displayName), checked,
    run: setAccess.isPending ? undefined : () => toggle(!checked) })
  if (error || view.note) section.items.push({ id: 'error', kind: 'notice', tone: error ? 'danger' : 'warning',
    label: error || view.note || '' })
  if (perTool) section.items.push({ id: 'choose', kind: 'button', label: appText('agentAccess.chooseTools'),
    run: () => void open(agentHref(row.agentId, true)) })
  return <AdminContent {...section} />
}
