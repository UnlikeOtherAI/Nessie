import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentRecord } from '../../../lib/api-client'
import { memberDisplayName } from '../../../lib/member-display-name'
import { agentDisplayName, agentDisplayRole } from '../../../facades/agents/agent-display-name'
import { useDownloadAgentDocuments } from '../../../facades/agents/document-download'
import { useDeleteAgent } from '../../../facades/agents/mutations'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { availabilitySource, useAvailabilityLabel } from '../../../components/shared/AgentAvailability'
import { agentVisibilityLabel } from '../../../components/shared/AgentVisibilityPill'
import { canEditAgentRecord, useAgentEditViewer } from '../../../components/features/agents/agent-edit-authority'
import { AGENT_LIST_TABS } from '../../../components/features/agents/agents-list-tabs'
import { useAgentsList } from '../../../components/features/agents/useAgentsList'
import { AdminContent, useAdminList } from './AdminContent'
import type { AdminItem, AdminPublisher, AdminSheet } from '../../../lib/native-admin-presentation'
import { useAgentTabs } from './useAgentTabs'

type Status = Pick<NonNullable<ReturnType<typeof useAvailabilityLabel>>, 'label' | 'repair'>

function Availability({ agent, canRepair, isLocal, report }: {
  agent: AgentRecord; canRepair: boolean; isLocal: boolean; report: (id: string, status: Status) => void
}) {
  const result = useAvailabilityLabel({
    agentId: agent.id, builtin: agent, provider: agent.provider, isLocal, canRepair,
  })
  const label = result?.label ?? ''
  const repair = !!result?.repair
  useLayoutEffect(() => { report(agent.id, { label, repair }) }, [agent.id, label, repair, report])
  return null
}

export function useAgentRemoval(onDeleted?: () => void) {
  const { t } = useTranslation('agents')
  const { t: common } = useTranslation('common')
  const remove = useDeleteAgent()
  const download = useDownloadAgentDocuments()
  const busy = useRef(false)
  const [id, setId] = useState<string>()
  function select(next: string | undefined) {
    if (busy.current) return
    remove.reset()
    download.reset()
    setId(next)
  }
  const close = () => select(undefined)
  const confirm = (agent: AgentRecord): AdminSheet => {
    const disabled = remove.isPending || download.isPending
    const submit = async (backup: boolean) => {
      if (busy.current) return
      busy.current = true
      try {
        if (backup) await download.mutateAsync(agent)
        else {
          await remove.mutateAsync(agent.id)
          setId(undefined)
          onDeleted?.()
        }
      } catch {
        // The mutation owns its error until the same sheet is retried or closed.
      } finally {
        busy.current = false
      }
    }
    const overLimit = download.error instanceof RangeError
    const items: AdminItem[] = [
      { kind: 'notice', id: 'warning', tone: 'warning', label: t('list.deleteWarning', { name: agent.name }) },
    ]
    if (download.isError) items.push({ kind: 'notice', id: 'download-error', tone: 'danger',
      label: t(overLimit ? 'list.downloadLimit' : 'list.downloadDocumentsFailed') })
    items.push({ kind: 'button', id: 'download', disabled: disabled || overLimit, run: () => void submit(true),
      label: download.isPending ? t('list.preparingZip')
        : download.isSuccess ? t('list.downloadAgain')
        : t(download.isError && !overLimit ? 'list.retryDocumentsZip' : 'list.downloadDocumentsZip') })
    if (download.isSuccess) items.push({ kind: 'notice', id: 'started', label: t('list.zipStarted') })
    if (remove.isError) items.push({ kind: 'notice', id: 'delete-error', tone: 'danger',
      label: formErrorMessage(remove.error, t('list.deleteFailed')) })
    items.push(
      { kind: 'button', id: 'confirm', label: t('list.deleteAgent'), primary: true, danger: true, disabled,
        run: () => void submit(false) },
      { kind: 'button', id: 'cancel', label: common('cancel'), run: close, disabled },
    )
    return { title: t('list.deleteTitleNamed', { name: agent.name }), close, items }
  }
  return { id, select, confirm }
}

export default function Agents({ publish }: AdminPublisher) {
  const { t } = useTranslation('agents')
  const { t: workflow } = useTranslation('workflows')
  const { list, scope, setActiveTab, tabCopy } = useAgentsList()
  const { state, footer } = useAdminList()
  const open = useOpenRoute()
  const viewer = useAgentEditViewer()
  const removal = useAgentRemoval()
  const [availability, setAvailability] = useState<Record<string, Status>>({})
  const report = useCallback((id: string, status: Status) => {
    setAvailability(current => ({ ...current, [id]: status }))
  }, [])
  const items: AdminItem[] = [
    useAgentTabs(),
    { kind: 'button', id: 'new', primary: true, label: t('list.newAgent'), run: () => void open('/admin/agents/new') },
    { kind: 'row', id: 'designer', label: workflow('workflows'),
      run: () => void open('/admin/automations/workflows/designer?schema=2') },
    { kind: 'chips', id: 'scope', label: t('list.tabs.ariaLabel'), selected: scope,
      choices: AGENT_LIST_TABS.map(tab => ({ id: tab, label: tabCopy(tab).label, run: () => setActiveTab(tab) })) },
    { kind: 'row', id: 'description', label: tabCopy(scope).description },
  ]
  const pending = state(list.query)
  let sheet: AdminSheet | undefined
  if (pending) items.push(...pending)
  else if (!list.items.length) items.push({ kind: 'empty', id: 'empty', label: tabCopy(scope).empty })
  const observers = []
  if (!pending) for (const agent of list.items) {
    const name = agentDisplayName(agent, t)
    const owner = agent.systemManaged ? t('ownership.providedByNessie')
      : !agent.owner ? t('overhaul.managedByTeam') : t('ownership.ownedByNamed', {
        name: memberDisplayName(agent.owner.displayName) ?? t('ownership.unnamedMember'),
      })
    const local = availabilitySource({
      provider: agent.provider, builtin: agent, localBindingId: agent.localInferenceBindingId,
      agentId: agent.id, canRepair: false,
    })
    if (local) observers.push(<Availability key={agent.id} agent={agent} report={report}
      isLocal={local.isLocal} canRepair={!agent.systemManaged && agent.ownerUserId === viewer.userId} />)
    const status = local ? availability[agent.id] : null
    const detail = [agentDisplayRole(agent, t), t(`identity.status.${agent.status}`), owner,
      agent.owner?.ownerState === 'deactivated' && t('ownership.noLongerMember'), status?.label]
      .filter(Boolean).join(' · ')
    const run = () => void open('/admin/agents/' + agent.id)
    const choices = []
    if (status?.repair) choices.push({ id: 'repair', label: t('availability.repair'), run })
    if (canEditAgentRecord(agent, viewer)) {
      choices.push({ id: 'delete', label: t('list.deleteNamed', { name }), danger: true,
        run: () => removal.select(agent.id) })
      if (removal.id === agent.id) sheet = removal.confirm(agent)
    }
    items.push({ kind: 'row', id: agent.id, label: name, avatar: true, detail, run,
      portrait: agent.avatarAttachmentId && (agent.agentKind !== 'personal_assistant' || (!!viewer.userId && agent.ownerUserId === viewer.userId))
        ? '/api/attachments/' + encodeURIComponent(agent.avatarAttachmentId) : undefined,
      meta: scope === 'shared' ? undefined : agentVisibilityLabel(agent.visibility),
      choices })
  }
  if (!pending) items.push(...footer(list))
  return <>{observers}<AdminContent title={t('list.title')} items={items} sheet={sheet} publish={publish} /></>
}
