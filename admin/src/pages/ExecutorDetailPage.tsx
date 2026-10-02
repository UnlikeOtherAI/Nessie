import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import type { PreparedExecutorAccessChangeResponse } from '@nessie/schemas'
import { ExecutorDesktopCompanionPanel } from '../components/features/executors/ExecutorDesktopCompanionPanel'
import { EXECUTOR_TAB_VALUES, EXECUTOR_TABS, ExecutorDetailPanels } from '../components/features/executors/ExecutorDetailPanels'
import type { PreparedExecutorPromotion } from '../components/features/executors/ExecutorDraftsDialog'
import { ExecutorPairingPendingNotice } from '../components/features/executors/ExecutorPairingPendingNotice'
import { ExecutorAccessChangeDialog, ExecutorPromotionDialog } from '../components/features/executors/ExecutorReviewDialogs'
import { LocalInferenceHostStatus } from '../components/features/local-inference/LocalInferenceHostStatus'
import { executorScopeSummary } from '../components/features/executors/executor-presentation'
import { Pill } from '../components/primitives/Pill'
import { TabBar } from '../components/primitives/TabBar'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import type { PageHeaderMenuItem } from '../components/shared/ResponsivePageHeader'
import { Dialog } from '../components/shared/Dialog'
import { FormError } from '../components/shared/FormActions'
import { useExecutorAccess, useExecutors, usePrepareExecutorAccessChange } from '../facades/executors/hooks'
import { usePhoneNavigation } from '../layouts/admin-shell/PhoneNavigationProvider'
import { formErrorMessage } from '../facades/forms/form-errors'
import { useLocalInferenceHosts } from '../facades/local-inference/hooks'
import { computerStatusSentence } from '../lib/status-sentences'
import { COMPUTERS_PATH } from '../navigation/computers'
import { useTabParam } from '../navigation/useTabParam'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { useShellEnvironment } from '../providers/ShellEnvironmentProvider'

/** One machine: Overview · Agents · Sharing · Sessions · Activity, with its lifecycle in the Computer menu. */
export const ExecutorDetailPage = () => {
  const { me } = useAuthSession()
  return <ExecutorDetailContent teamId={me?.context.teamId} />
}

export const ExecutorDetailContent = ({ teamId }: { teamId?: string }) => {
  const navigate = useNavigate()
  const navigation = usePhoneNavigation()
  const { executorId } = useParams<{ executorId?: string }>()
  const shell = useShellEnvironment()
  const executorsQuery = useExecutors()
  const executor = (executorsQuery.data ?? []).find((candidate) => candidate.id === executorId)
  const accessQuery = useExecutorAccess(executorId)
  const access = accessQuery.data?.executorId === executorId ? accessQuery.data : undefined
  const localModels = useLocalInferenceHosts()
  const prepare = usePrepareExecutorAccessChange()
  const [prepared, setPrepared] = useState<PreparedExecutorAccessChangeResponse | null>(null)
  // A draft prepared from Activity; its token lives in state only, never the address.
  const [promotion, setPromotion] = useState<PreparedExecutorPromotion | null>(null)
  const [tab, setTab] = useTabParam('tab', EXECUTOR_TAB_VALUES, 'overview')
  const [panel, setPanel] = useState<'models' | 'device' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const backToList = () => void navigate(COMPUTERS_PATH)
  // A computer is opened from the list, a project, an agent's Access tab and
  // Overview; Back returns to whichever it was, and a deleted one leaves for the list.
  const onBack = () => (navigation ? navigation.performBack() : backToList())
  const lifecycle = async (action: 'pause' | 'resume' | 'revoke' | 'remove') => {
    if (!executorId) return
    setError(null)
    try { setPrepared(await prepare.mutateAsync({ executorId, change: { kind: 'lifecycle', action } })) }
    catch (cause) { setError(formErrorMessage(cause, 'The change could not be opened.')) }
  }
  if (!executor) return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader backLabel="Back to Computers" onBack={onBack} title="Computer" />
      <QueryState className="flex flex-1 items-center justify-center" emptyLabel="This computer could not be found, or it is no longer visible to you."
        errorLabel="Computers could not be loaded." isEmpty loadingLabel="Loading computer…" query={executorsQuery}>{() => null}</QueryState>
    </div>
  )
  const menu: PageHeaderMenuItem[] = []
  if (shell.runtime === 'tauri') menu.push({ id: 'device', label: 'On this computer', onSelect: () => setPanel('device') })
  const hasLocalModels = localModels.data?.hosts.some((host) => host.executorId === executor.id) ?? false
  if (hasLocalModels) {
    menu.push({ id: 'models', label: 'Local models', onSelect: () => setPanel('models') })
  }
  const status = computerStatusSentence(executor.status)
  if (access?.canManage) {
    if (executor.status === 'paused') {
      menu.push({ id: 'resume', label: 'Resume computer', disabled: prepare.isPending, onSelect: () => void lifecycle('resume') })
    } else if (['online', 'offline', 'error'].includes(executor.status)) {
      menu.push({ id: 'pause', label: 'Pause computer', disabled: prepare.isPending, onSelect: () => void lifecycle('pause') })
    }
    if (!['revoked', 'pending_pairing'].includes(executor.status)) {
      menu.push({ id: 'disconnect', label: 'Disconnect computer', disabled: prepare.isPending, onSelect: () => void lifecycle('revoke') })
    }
    // Any state, pending pairing and already disconnected included: it is the
    // only way a machine leaves this list.
    menu.push({ id: 'delete', label: 'Delete computer', disabled: prepare.isPending, onSelect: () => void lifecycle('remove') })
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader backLabel="Back to Computers" eyebrow="Computers" onBack={onBack} title={executor.label}
        actions={menu.length ? [{ id: 'machine', kind: 'menu', label: 'Computer', priority: 20, items: menu }] : []}
        subtitleContent={<div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx3)]">
          <Pill height="control" tone={status.tone} uppercase={false}>{status.label}</Pill>
          <span>{executorScopeSummary(executor)}</span>
        </div>}
        tabs={<TabBar ariaLabel="Computer sections" items={EXECUTOR_TABS} onChange={setTab} value={tab} />}
      />
      <div className={tab === 'sessions' ? 'flex min-h-0 flex-1 flex-col'
        : 'min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-4'}>
        <div className={tab === 'sessions' ? 'flex min-h-0 flex-1 flex-col' : 'grid gap-4'}>
          <FormError>{error}</FormError>
          {executor.status === 'error' && executor.statusDetail ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{executor.statusDetail}</p> : null}
          {executor.status === 'pending_pairing' ? <ExecutorPairingPendingNotice /> : null}
          <ExecutorDetailPanels teamId={teamId} accessQuery={accessQuery} executor={executor}
            hasLocalModels={hasLocalModels} onPrepared={setPrepared} onPreparedPromotion={setPromotion}
            tab={tab} />
        </div>
      </div>
      {panel === 'models' ? <Dialog onClose={() => setPanel(null)} open title="Local models">
        <LocalInferenceHostStatus confirmInDialog
          empty={<p>No local model connection on this computer.</p>} executorId={executor.id} />
      </Dialog> : null}
      {panel === 'device' ? <Dialog onClose={() => setPanel(null)} open size="lg" title="On this computer">
        <ExecutorDesktopCompanionPanel executorId={executor.id} />
      </Dialog> : null}
      {prepared ? <ExecutorAccessChangeDialog
        accessChangeId={prepared.accessChangeId} confirmationToken={prepared.confirmationToken}
        {...(prepared.executorId === access?.executorId && access.descriptorRevisions
          ? { descriptorRevisions: access.descriptorRevisions } : {})}
        onClose={() => setPrepared(null)}
        onConfirmed={(change) => { if (change.kind === 'lifecycle' && change.action === 'remove') backToList() }}
        open /> : null}
      {promotion ? <ExecutorPromotionDialog confirmationToken={promotion.confirmationToken}
        onClose={() => setPromotion(null)} open promotionId={promotion.promotionId} /> : null}
    </div>
  )
}
