import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useComputerOwnerConfirmation, useConfirmComputerOwner } from '../../../facades/executors/computers'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { activeTeam } from '../../../lib/teams'
import { useTabParam } from '../../../navigation/useTabParam'
import { useComputerDetail } from '../../ComputerDetailPage'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { localAppStatus, serverDisplayName, unavailableCopy } from '../../../components/features/executors/ExecutorLocalMcpPanel'
import { COMPUTER_TABS } from '../../../components/features/executors/home/ComputerPage'
import { useComputerOverview } from '../../../components/features/executors/home/ComputerOverviewTab'
import { accessErrorKey } from '../../../components/features/executors/home/computer-page-data'
import type { ComputerDetail } from '../../../components/features/executors/home/computer-page-model'
import { presenceIsConnected } from '../../../components/features/executors/home/computers-home-model'
import { computerSyncVisible } from '../../../components/features/executors/home/computer-sync-state'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { ComputerAccessReview, ComputerPromotion } from './ComputerReviews'
import { ComputerActivity, ComputerPeople } from './ComputerAccess'
import { ComputerSessions } from './ComputerSessions'
import { ComputerSync } from './ComputerSync'
import { Model, useHostItems } from './PersonalPlans'

export type ComputerProps = {
  frame: AccountFrame; computer: ComputerDetail; model: ReturnType<typeof useComputerDetail>
}

export default function Computer({ publish }: AdminPublisher) {
  const { me } = useAuthSession()
  const executorId = useLocation().pathname.split('/').at(-1)!
  const model = useComputerDetail({ executorId, teamId: me?.context.teamId,
    teamName: activeTeam(me)?.label ?? '', viewerUserId: me?.user.id ?? null })
  const { t, data, renaming } = model
  const { state } = useAdminList()
  if (!data.computer) {
    const items = state({ ...data.status, isPending: data.status.isLoading }, t(accessErrorKey(data.accessError)))
    return <AdminContent title={t('fallbackTitle')} publish={publish}
      items={items ?? [{ id: 'missing', kind: 'empty', label: t('missing') }]} />
  }
  return <ComputerPage model={model} computer={{ ...data.computer, name: renaming.name }}
    frame={{ publish, title: renaming.name, items: [] }} />
}

function ComputerPage({ model, computer, frame }: ComputerProps) {
  const { t, actions, prepared, setPrepared, backToList, promotion, setPromotion,
    teamName, data, error, pending, folderSync, panel, setPanel } = model
  const { t: common } = useTranslation('common')
  const [requested, setTab] = useTabParam('tab', COMPUTER_TABS, 'overview')
  const sync = computerSyncVisible(computer.sync) ? computer.sync : null
  const tab = requested === 'sync' && !sync && computer.sync !== undefined ? 'overview' : requested
  const { id, name, canManage, agentChoices } = computer
  const needed = useComputerOwnerConfirmation(id)
  const confirm = useConfirmComputerOwner()
  const overview = useComputerOverview({ computer, teamName })
  const { status, words, sharedWith, projects, allowed, sharing, syncRequest, nothingAllowed } = overview
  const items: AdminItem[] = [{ id: 'computer', kind: 'row', label: name,
    detail: [words.os(computer.os), status.label, !presenceIsConnected(computer.presence)
      && t('status.lastSeen', { ago: words.ago(computer.lastSeenAt, Date.now()) })].filter(Boolean).join(' · '),
    choices: pending ? undefined : computer.lifecycle.map(action => ({
      id: action, label: t(`lifecycle.${action}`), danger: action === 'remove' || action === 'revoke',
      run: () => actions.onLifecycle(action),
    })) }]
  if (needed.data) {
    items.push({ id: 'owner', kind: 'notice', label: t('ownerConfirmation.body'), tone: 'warning' },
      { id: 'confirm-owner', kind: 'button', label: t('ownerConfirmation.action'), disabled: confirm.isPending,
        run: () => confirm.mutate(id) })
    if (confirm.error) items.push({ id: 'owner-error', kind: 'notice', tone: 'danger',
      label: formErrorMessage(confirm.error, t('ownerConfirmation.failed')) })
  }
  items.push({ id: 'tab', kind: 'tabs', label: t('tabs.label'), selected: tab,
    choices: COMPUTER_TABS.filter(key => key !== 'sync' || sync).map(key => ({
      id: key, label: t(`tabs.${key}`), run: () => setTab(key),
    })) })
  const failure = error ?? folderSync.error
  if (failure) items.push({ id: 'failure', kind: 'notice', label: failure, tone: 'danger' })
  const props = { frame: { ...frame, items }, model, computer }
  if (prepared) return <ComputerAccessReview frame={props.frame} open key={prepared.accessChangeId}
    accessChangeId={prepared.accessChangeId} confirmationToken={prepared.confirmationToken}
    descriptorRevisions={data.access?.descriptorRevisions} onClose={() => setPrepared(null)}
    onConfirmed={change => { if (change.kind === 'lifecycle' && change.action === 'remove') backToList() }} />
  if (promotion) return <ComputerPromotion frame={props.frame} open key={promotion.promotionId}
    promotionId={promotion.promotionId} confirmationToken={promotion.confirmationToken}
    onClose={() => setPromotion(null)} />
  if (tab === 'people') return <ComputerPeople {...props} />
  if (tab === 'sessions') return <ComputerSessions {...props} />
  if (tab === 'activity') return <ComputerActivity {...props} />
  if (tab === 'sync' && sync && actions.sync) return <ComputerSync frame={props.frame} name={name}
    sync={sync} actions={actions.sync} />
  if (tab === 'sync') items.push({ id: 'sync-loading', kind: 'loading', label: t('loading') })
  if (tab === 'agents') {
    items.push({ id: 'agents', kind: 'row', label: t('agents.title'), detail: agentChoices
      ? [t('agents.description', { name }), t('agents.pausesWorkHint', { name })].join(' ') : t('agents.adminsOnly', { name }) })
    if (!agentChoices?.length && agentChoices) items.push({ id: 'none', kind: 'empty', label: t('agents.none') })
    for (const choice of agentChoices ?? []) {
      items.push({ id: choice.id, kind: 'switchRow', label: choice.name, detail: choice.role ?? undefined,
        checked: choice.allowed, run: pending ? undefined : () => actions.onSetAgent(choice.id, !choice.allowed) })
      if (choice.allowed) items.push({ id: 'pause-' + choice.id, kind: 'switchRow',
        label: t('agents.allowPausesWork', { agent: choice.name, name }), checked: choice.pausesWork,
        run: pending ? undefined : () => actions.onSetAgentPausesWork(choice.id, !choice.pausesWork) })
    }
  }
  if (tab === 'overview') {
    if (syncRequest) items.push({ id: 'sync', kind: 'row', label: t('overview.syncReview'),
      detail: t('overview.syncRequest', { name, folder: syncRequest.rootLabel ?? t('sync.folderUnknown') }),
      run: () => setTab('sync') })
    items.push({ id: 'now', kind: 'row', label: t('overview.now'),
      detail: [status.title, computer.conditionDetail].filter(Boolean).join('\n') },
    { id: 'running', kind: 'row', label: t('overview.seeSessions'), run: () => setTab('sessions'),
      detail: computer.running ? t('overview.running', { count: computer.running }) : t('overview.runningNone') })
    if (actions.onRename) {
      const { autosave } = model.renaming
      items.push({ id: 'name', kind: 'field', label: t('rename.label'), value: name, form: 'rename', limit: 120 },
        { id: 'rename', kind: 'submit', form: 'rename', label: common('save'), disabled: pending,
          run: fields => { const next = fields.name!.trim(); if (next && next !== name) actions.onRename?.(next) } })
      if (autosave.error) items.push({ id: 'rename-error', kind: 'notice', tone: 'danger',
        label: formErrorMessage(autosave.error, t('errors.rename')) },
      { id: 'retry', kind: 'button', label: common('retry'), run: autosave.retry })
    }
    if (canManage) items.push({ id: 'agents', kind: 'row', label: t('overview.chooseAgents'),
      detail: computer.agents.join(', ') || t('overview.agentsNone'), run: () => setTab('agents') })
    if (sharing) items.push({ id: 'people', kind: 'row', label: t('people.title'),
      detail: sharedWith + projects, run: () => setTab('people') })
    items.push({ id: 'there', kind: 'row', label: t('overview.setThere', { name }),
      detail: t('overview.setThereDescription', { name }) })
    if (!allowed || nothingAllowed) items.push({ id: 'permissions', kind: 'notice',
      label: t(allowed ? 'overview.allowedNone' : 'overview.allowedHidden', { name }) })
    else for (const key of ['folders', 'programs', 'apps'] as const) items.push({ id: key, kind: 'row',
      label: t(`overview.${key}`), detail: allowed[key].join(', ') || t(`overview.${key}None`) })
    if (computer.models) items.push({ id: 'models', kind: 'row', label: t('overview.models'),
      detail: computer.models.join(', ') || t('overview.modelsNone'), run: actions.onManageModels })
    if (canManage && data.access) {
      const { statuses, unreported } = localAppStatus(data.access)
      for (const app of statuses) {
        items.push({ id: 'app-' + app.server, kind: 'row', label: serverDisplayName(app.server),
          detail: app.available ? t('localApps.available') : unavailableCopy(app), meta: words.ago(app.observedAt, Date.now()) })
        for (const [index, device] of (app.kelpieDevices ?? []).entries()) {
          items.push({ id: 'device-' + app.server + index, kind: 'row', label: device.name,
            detail: [device.model, t(device.paired ? 'localApps.paired' : 'localApps.pair')].filter(Boolean).join(' · '),
            meta: words.ago(device.lastSeenAt, Date.now()) })
        }
      }
      for (const server of unreported) items.push({ id: 'absent-' + server, kind: 'row',
        label: serverDisplayName(server), detail: t('localApps.unreported') })
    }
  }
  if (panel === 'models' && computer.models) return <ComputerModels frame={props.frame}
    executorId={id} close={() => setPanel(null)} />
  return <AdminContent {...frame} items={items} />
}

function ComputerModels({ frame, executorId, close }: { frame: AccountFrame; executorId: string; close: () => void }) {
  const { t } = useTranslation('computerPage')
  const { t: common } = useTranslation('common')
  const local = useHostItems({ role: 'local_weights', executorId })
  const cli = useHostItems({ role: 'local_cli', executorId })
  const plan = useHostItems({ role: 'chatgpt', executorId })
  if (plan.model) return <Model {...frame} host={plan.model} close={plan.close} />
  const items: AdminItem[] = [...local.items]
  if (!local.hostCount) items.push({ id: 'none', kind: 'notice', label: t('modelsNone') })
  items.push(...cli.items, ...plan.items, { id: 'close', kind: 'button', label: common('close'), run: close })
  return <AdminContent {...frame} sheet={local.sheet ?? cli.sheet ?? plan.sheet ?? { title: t('modelsDialog'), items, close }} />
}
