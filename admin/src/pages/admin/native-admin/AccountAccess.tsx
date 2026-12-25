import type { AccountUsedIn } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useAccountAgentGrants, useSetAccountAgentAccess } from '../../../facades/accounts/hooks'
import type { AdminItem, AdminPublisher, AdminScreen } from '../../../lib/native-admin-presentation'
import { projectSettingsPath } from '../../../navigation/project-sections'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { agentSelectionLabel } from '../../../components/shared/AgentVisibilityPill'
import { REASON_KEY } from '../../../components/features/accounts/AccountUsedIn'
import { ruleState, toolsLine } from '../../../components/features/accounts/AllowAgents'
import { outcomeLabel, useAccountCheck, type CheckAccessProps } from '../../../components/features/accounts/CheckAccess'
import { AdminContent, useAdminList } from './AdminContent'

type Frame = AdminScreen & AdminPublisher

export function AccountCheck({ target, ...frame }: Frame & { target: CheckAccessProps }) {
  const { t } = useTranslation('settingsConnections')
  const open = useOpenRoute()
  const { state } = useAdminList()
  const {
    agents, setAgentId, agentId, accountId, setAccountId, context, setContext, check, rooms, usable,
  } = useAccountCheck(target)
  const items = [...frame.items]
  if (!target.agentId) items.push({ id: 'agent', kind: 'select', selected: agentId, label: t('accountsPresentation.agent'),
    choices: [{ id: '', label: t('accountsPresentation.chooseAgent'), run: () => setAgentId('') },
      ...(agents.data ?? []).map(row => ({ id: row.id, label: agentSelectionLabel(row.name, row.visibility),
        run: () => setAgentId(row.id) }))] })
  if (!target.accountId) items.push({ id: 'account', kind: 'select', selected: accountId,
    label: t('accountsPresentation.account'), choices: [
      { id: '', label: t('accountsPresentation.chooseAccount'), run: () => setAccountId('') },
      ...usable.map(row => ({ id: row.id, label: row.label + ' · ' + row.serviceName, run: () => setAccountId(row.id) })),
    ] })
  items.push({ id: 'context', kind: 'select', selected: context, label: t('accountsPresentation.askedFrom'),
    choices: [{ id: 'direct', label: t('accountsPresentation.direct'), run: () => setContext('direct') },
      ...rooms.map(room => ({ id: 'channel:' + room.id, label: t('accountsPresentation.inChannel', { name: room.label }),
        run: () => setContext('channel:' + room.id) })),
      { id: 'unattended', label: t('accountsPresentation.unattended'), run: () => setContext('unattended') }] })
  if (agentId && accountId) {
    const pending = state(check, t('accountsPresentation.checkFailed'))
    if (pending) items.push(...pending)
    else if (check.data) {
      const first = check.data.steps.findIndex(step => step.outcome === 'fail')
      items.push({ id: 'summary', kind: 'notice', label: check.data.summary })
      check.data.steps.forEach((step, i) => {
        items.push({ id: 'step-' + i, kind: 'row', label: step.label, detail: step.reason.sentence,
          meta: outcomeLabel(step, first >= 0 && i > first, t) })
        if (!step.remedy) return
        const { label, href } = step.remedy
        items.push({ id: 'remedy-' + i, kind: 'row', label, run: href ? () => void open(href) : undefined })
      })
    }
  }
  return <AdminContent {...frame} items={items} />
}

export function AccountAgents({ accountId, proceed, ...frame }: Frame & {
  accountId: string; proceed?: { label: string; run: () => void }
}) {
  const { t } = useTranslation('settingsConnections')
  const { t: common } = useTranslation('common')
  const { t: settings } = useTranslation('settings')
  const { state } = useAdminList()
  const open = useOpenRoute()
  const grants = useAccountAgentGrants(accountId)
  const write = useSetAccountAgentAccess()
  const items = [...frame.items]
  const pending = state(grants, t('accountsPresentation.couldNotLoadAgents'))
  const data = grants.data
  if (pending) items.push(...pending)
  else if (data) {
    const listed = data.rule === 'listed'
    const tools = { on: settings('common.enabled'), off: settings('common.disabled') }
    if (listed) items.push({ id: 'rule', kind: 'notice', label: t(data.toolsLabel === 'Gmail tools'
      ? 'accountsPresentation.gmailSwitchRule' : 'accountsPresentation.switchRule') })
    if ((!listed || !data.canManage) && data.manageReason) items.push({ id: 'reason', kind: 'notice',
      label: data.manageReason })
    if (write.isError) items.push({ id: 'error', kind: 'notice', tone: 'danger',
      label: write.error instanceof Error ? write.error.message : common('retry') })
    if (!data.agents.length && data.rule !== 'not_used') items.push({ id: 'empty', kind: 'empty',
      label: t('accountsPresentation.noAgents'), detail: t('accountsPresentation.noAgentsBody') })
    for (const agent of data.agents) {
      const label = agentSelectionLabel(agent.name, agent.visibility)
      const detail = [agent.role, toolsLine(data.toolsLabel, agent.tools, tools), ruleState(data, agent, t)]
        .filter(Boolean).join(' · ')
      const id = agent.agentId
      if (listed) items.push({ id, kind: 'switchRow', label, detail, checked: agent.allowed === true,
        run: data.canManage && !write.isPending
          ? () => write.mutate({ agentId: id, accountId, allowed: !agent.allowed }) : undefined })
      else items.push({ id, kind: 'row', label, detail, run: () => void open('/admin/agents/' + id) })
    }
    if (listed && data.toolsLabel) items.push({ id: 'need-tool', kind: 'notice',
      label: t('accountsPresentation.needTool', { tools: data.toolsLabel.toLowerCase() }) })
  }
  if (proceed) items.push({ id: 'continue', kind: 'button', primary: true, disabled: write.isPending, ...proceed })
  return <AdminContent {...frame} items={items} />
}

export function useAccountLinks(used: AccountUsedIn): AdminItem[] {
  const { t } = useTranslation('settingsConnections')
  const open = useOpenRoute()
  const items: AdminItem[] = []
  for (const agent of used.agents) {
    const count = used.browsers.find(row => row.agentId === agent.id)?.signedInSites ?? 0
    items.push({ id: 'agent-' + agent.id + '-' + agent.reason, kind: 'row', label: agent.name,
      detail: t(`accountsPresentation.${REASON_KEY[agent.reason]}`) + (count ? t('accountsPresentation.usedSites', { count }) : ''),
      run: () => void open('/admin/agents/' + agent.id) })
  }
  for (const project of used.projects) items.push({ id: 'project-' + project.id, kind: 'row', label: project.name,
    detail: t('accountsPresentation.projectBoards'), run: () => void open(projectSettingsPath(project.id, 'boards')) })
  for (const trigger of used.automations) items.push({ id: 'trigger-' + trigger.id, kind: 'row', label: trigger.name,
    detail: t('accountsPresentation.automationMail'), run: () => void open('/admin/automations/triggers/' + trigger.id) })
  if (used.hiddenCount) items.push({ id: 'hidden', kind: 'notice', label: used.hiddenCount === 1
    ? t('accountsPresentation.hiddenOne') : t('accountsPresentation.hiddenMany', { count: used.hiddenCount }) })
  return items.length ? items : [{ id: 'none', kind: 'empty', label: t('accountsPresentation.usedNone') }]
}
