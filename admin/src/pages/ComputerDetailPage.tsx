import { useOpenRoute } from '../navigation/useOpenRoute'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import { formatAccountId, type PreparedExecutorAccessChangeResponse } from '@nessie/schemas'
import { ExecutorDesktopCompanionPanel } from '../components/features/executors/ExecutorDesktopCompanionPanel'
import type { PreparedExecutorPromotion } from '../components/features/executors/ExecutorDraftsDialog'
import { ExecutorLocalMcpPanel } from '../components/features/executors/ExecutorLocalMcpPanel'
import { ComputerIMessagePanel } from '../components/features/executors/home/ComputerIMessagePanel'
import {
  ExecutorAccessChangeDialog, ExecutorPromotionDialog,
} from '../components/features/executors/ExecutorReviewDialogs'
import { ExecutorStandingAccessPanel } from '../components/features/executors/ExecutorStandingAccessPanel'
import { ComputerOwnerConfirmation } from '../components/features/executors/home/ComputerOwnerConfirmation'
import { ComputerPage } from '../components/features/executors/home/ComputerPage'

import type { ComputerPageActions } from '../components/features/executors/home/computer-page-model'
import { accessErrorKey } from '../components/features/executors/home/computer-page-data'
import { useComputerPageData } from '../components/features/executors/home/useComputerPageData'
import { useComputerSyncActions } from '../components/features/executors/home/useComputerSyncActions'
import { LocalInferenceHostStatus } from '../components/features/local-inference/LocalInferenceHostStatus'
import { PersonalChatgptSection } from '../components/features/local-inference/PersonalChatgptSection'
import { Dialog } from '../components/shared/Dialog'
import { PageFooter } from '../components/shared/PageBody'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { QueryState } from '../components/shared/QueryState'
import { SaveStatus } from '../components/shared/SaveStatus'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { useSetAccountAgentAccess } from '../facades/accounts/hooks'
import { useCloseExecutorCodingSession } from '../facades/executors/coding-sessions'
import { usePrepareExecutorAccessChange, usePrepareExecutorWorkspacePromotion } from '../facades/executors/hooks'
import { useEndExecutorLease } from '../facades/executors/leases'
import { useRenameExecutor, useUpdateExecutorSharing } from '../facades/executors/sharing'
import { formErrorMessage } from '../facades/forms/form-errors'
import { useUsers } from '../facades/users/hooks'
import { useTitleRename } from '../hooks/useTitleRename'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'
import { activeTeam } from '../lib/teams'
import { COMPUTERS_PATH, computerSessionPath } from '../navigation/computers'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { useShellEnvironment } from '../providers/ShellEnvironmentProvider'

/**
 * A computer's own page (`/admin/computers/:executorId`): the API's answers
 * folded into the page's model, and each thing the page asks for done through
 * the machine's existing writes — lifecycle changes through their prepared,
 * confirmed change, a draft through its password-confirmed promotion.
 */
export const ComputerDetailPage = () => {
  const { me } = useAuthSession()
  return <ComputerDetailContent teamId={me?.context.teamId} teamName={activeTeam(me)?.label ?? ''}
    viewerUserId={me?.user.id ?? null} />
}

type ComputerDetailContentProps = {
  /** The selected team, whose people and projects the computer can be shared with. */
  teamId: string | undefined
  teamName: string
  viewerUserId: string | null
}

export const ComputerDetailContent = ({ teamId, teamName, viewerUserId }: ComputerDetailContentProps) => {
  const { t } = useTranslation('computerPage')
  const navigate = useOpenRoute()
  const navigation = usePhoneNavigation()
  const shell = useShellEnvironment()
  const { executorId = '' } = useParams<{ executorId?: string }>()
  const data = useComputerPageData(executorId, teamId, viewerUserId)
  const users = useUsers(Boolean(data.computer?.sharing))
  const prepare = usePrepareExecutorAccessChange()
  const preparePromotion = usePrepareExecutorWorkspacePromotion()
  const rename = useRenameExecutor()
  const setAgent = useSetAccountAgentAccess()
  const share = useUpdateExecutorSharing()
  const closeSession = useCloseExecutorCodingSession(executorId)
  const endLease = useEndExecutorLease()
  const folderSync = useComputerSyncActions(executorId)
  const [error, setError] = useState<string | null>(null)
  const [prepared, setPrepared] = useState<PreparedExecutorAccessChangeResponse | null>(null)
  // A draft prepared from Activity; its token lives in state only, never the address.
  const [promotion, setPromotion] = useState<PreparedExecutorPromotion | null>(null)
  const [panel, setPanel] = useState<'device' | 'models' | null>(null)
  // The name everyone sees in Nessie, renamed by pressing it; the computer keeps its own.
  const renaming = useTitleRename(data.computer?.name ?? '',
    (label) => rename.mutateAsync({ executorId, label }))
  const backToList = () => void navigate(COMPUTERS_PATH)
  // A computer is opened from the list, a project, an agent's Access tab and
  // Overview; Back returns to whichever it was, and a removed one leaves for the list.
  const onBack = () => (navigation ? navigation.performBack() : backToList())
  const run = (work: () => Promise<unknown>, failed: string) => {
    setError(null)
    work().catch((cause: unknown) => setError(formErrorMessage(cause, failed)))
  }
  const actions: ComputerPageActions = {
    onCloseSession: (sessionId) => {
      const session = data.codingSessions?.sessions.find((entry) => entry.sessionId === sessionId)
      if (session) run(() => closeSession.mutateAsync({ ownerKey: session.ownerKey, sessionId }), t('errors.close'))
    },
    onEndUse: (leaseId) => run(() => endLease.mutateAsync(leaseId), t('errors.endUse')),
    onLifecycle: (action) => run(async () => {
      setPrepared(await prepare.mutateAsync({ change: { action, kind: 'lifecycle' }, executorId }))
    }, t('errors.lifecycle')),
    onOpenSession: (sessionId) => void navigate(computerSessionPath(executorId, sessionId)),
    ...(data.computer?.canManage ? { onRename: renaming.rename } : {}),
    onReviewDraft: (draftId) => run(async () => {
      setPromotion(await preparePromotion.mutateAsync({ reviewCommandId: draftId }))
    }, t('errors.draft')),
    onSetAgent: (agentId, allowed) => run(
      () => setAgent.mutateAsync({ accountId: formatAccountId('computer', executorId), agentId, allowed }),
      t('errors.agent'),
    ),
    onShare: (change) => {
      if (teamId) run(() => share.mutateAsync({ change, executorId, teamId }), t('errors.share'))
    },
    ...(data.computer?.models ? { onManageModels: () => setPanel('models') } : {}),
    ...(shell.runtime === 'tauri' ? { onOpenDevice: () => setPanel('device') } : {}),
    sync: folderSync.actions,
  }
  const pending = [prepare, preparePromotion, setAgent, share, closeSession, endLease]
    .some((mutation) => mutation.isPending)
  const list = data.hostSessions
  if (!data.computer) return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader backLabel={t('back')} onBack={onBack} title={t('fallbackTitle')} />
      <QueryState className="flex flex-1 items-center justify-center" emptyLabel={t('missing')}
        errorLabel={t(accessErrorKey(data.accessError))} isEmpty loadingLabel={t('loading')} query={data.status}>
        {() => null}
      </QueryState>
    </div>
  )
  const computer = { ...data.computer, name: renaming.name }
  return (
    <>
      <ComputerPage
        actions={actions}
        computer={computer}
        error={error ?? folderSync.error}
        onBack={onBack}
        pending={pending}
        slots={{
          activity: computer.canManage && data.record?.scope.kind === 'private'
            ? <ExecutorStandingAccessPanel executorId={executorId} /> : undefined,
          notice: <ComputerOwnerConfirmation executorId={executorId} owner={data.record?.pairedByViewer === true} />,
          overview: (
            <>
              {computer.canManage && data.access
                ? <ExecutorLocalMcpPanel descriptorRevisions={data.access.descriptorRevisions ?? []}
                  localMcp={data.access.localMcp} /> : null}
              {/* The owner's own messages: only the person who paired this Mac sees it. */}
              {data.record?.pairedByViewer === true && computer.os === 'macos'
                ? <ComputerIMessagePanel executorId={executorId} name={computer.name} /> : null}
            </>
          ),
          saveStatus: computer.canManage ? (
            <SaveStatus
              error={renaming.autosave.error ? formErrorMessage(renaming.autosave.error, t('errors.rename')) : null}
              onRetry={renaming.autosave.retry}
              state={renaming.autosave.state}
            />
          ) : undefined,
          sessionsFooter: list.pageCount > 1 ? (
            <PageFooter><PaginationFooter canNext={list.canNext} canPrevious={list.canPrevious} label={list.label}
              onPageChange={list.onPageChange} onPageSizeChange={list.onPageSizeChange} page={list.page}
              pageCount={list.pageCount} pageSize={list.pageSize} /></PageFooter>
          ) : undefined,
        }}
        teamName={teamName}
        users={users.data ?? []}
      />

      {panel === 'models' ? <Dialog onClose={() => setPanel(null)} open title={t('modelsDialog')}>
        <LocalInferenceHostStatus confirmInDialog empty={<p>{t('modelsNone')}</p>} executorId={executorId} />
        <LocalInferenceHostStatus confirmInDialog empty={null} executorId={executorId} role="local_cli" />
        <PersonalChatgptSection executorId={executorId} inDialog />
      </Dialog> : null}
      {panel === 'device' ? <Dialog onClose={() => setPanel(null)} open size="lg" title={t('deviceDialog')}>
        <ExecutorDesktopCompanionPanel executorId={executorId} />
      </Dialog> : null}
      {prepared ? <ExecutorAccessChangeDialog
        accessChangeId={prepared.accessChangeId} confirmationToken={prepared.confirmationToken}
        {...(data.access?.descriptorRevisions ? { descriptorRevisions: data.access.descriptorRevisions } : {})}
        onClose={() => setPrepared(null)}
        onConfirmed={(change) => { if (change.kind === 'lifecycle' && change.action === 'remove') backToList() }}
        open /> : null}
      {promotion ? <ExecutorPromotionDialog confirmationToken={promotion.confirmationToken}
        onClose={() => setPromotion(null)} open promotionId={promotion.promotionId} /> : null}
    </>
  )
}
