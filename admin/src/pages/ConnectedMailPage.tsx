import { Skeleton } from '../components/primitives/Skeleton'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useRedirect } from '../navigation/redirect'
import { useCallback, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useParams, useSearchParams } from 'react-router-dom'
import {
  type ConnectedMailThreadFilter,
  type MailReplyMode,
  reviewUrlForMailPresentation,
} from '@nessie/schemas'

import { lazyDoorway } from '../lib/lazy-doorway'
import { reviveMailComposeDraft } from '../components/features/connected-mail/ConnectedMailCompose'
import { ConnectedMailAccounts } from '../components/features/connected-mail/ConnectedMailAccounts'
import { MailListPane } from '../components/features/connected-mail/ConnectedMailListPane'
import {
  MailAccountMissing,
  MailAccountsUnreachable,
  MailBatchSelectionPanel,
  MailReader,
} from '../components/features/connected-mail/ConnectedMailPagePanels'

const ConnectedMailHelpRail = lazyDoorway(
  () => import('../components/features/connected-mail/ConnectedMailHelpRail')
    .then((module) => ({ default: module.ConnectedMailHelpRail })),
)
const CreateTicketFromMailDialog = lazyDoorway(
  () => import('../components/features/connected-mail/MailBridgeDialogs')
    .then((module) => ({ default: module.CreateTicketFromMailDialog })),
)
const SendMailToFinanceDialog = lazyDoorway(
  () => import('../components/features/connected-mail/MailBridgeDialogs')
    .then((module) => ({ default: module.SendMailToFinanceDialog })),
)
const ShareMailInChannelDialog = lazyDoorway(
  () => import('../components/features/connected-mail/MailBridgeDialogs')
    .then((module) => ({ default: module.ShareMailInChannelDialog })),
)
const SaveMailAttachmentToDocsDialog = lazyDoorway(
  () => import('../components/features/connected-mail/SaveMailAttachmentToDocsDialog')
    .then((module) => ({ default: module.SaveMailAttachmentToDocsDialog })),
)
const ConnectedMailComposeView = lazyDoorway(
  () => import('../components/features/connected-mail/ConnectedMailPagePanels')
    .then((module) => ({ default: module.ConnectedMailComposeView })),
)
const MoveMailToFolderDialog = lazyDoorway(
  () => import('../components/features/connected-mail/ConnectedMailPagePanels')
    .then((module) => ({ default: module.MoveMailToFolderDialog })),
)
import {
  accountAddress,
  isUuid,
  MAIL_FILTERS,
  readAgentCardComposeState,
  sourceOf,
} from '../components/features/connected-mail/connected-mail-page-helpers'
import { useConnectedMailPageState } from '../components/features/connected-mail/useConnectedMailPageState'
import { useAgentCard } from '../facades/agent-cards/hooks'
import { MailboxProblemPanel } from '../components/features/connected-mail/MailboxProblemPanel'
import {
  mailboxProblem, mailboxProblemAction, mailboxProblemSentence,
} from '../facades/mail/mailbox-problem'
import { type MailboxQuickAction, MailboxWorkspace } from '../components/features/mailbox/MailboxWorkspace'
import { MailProviderMark } from '../components/shared/MailProviderMark'
import type { PageHeaderAction } from '../components/shared/ResponsivePageHeader'
import { HelpRailLayout, useHelpRail } from '../components/shared/HelpRail'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { formErrorMessage } from '../facades/forms/form-errors'
import { notifyMutationError } from '../providers/ToastProvider'
import { mailFolderSearch, mailPath, type MailAddress, useConnectedMailAccounts } from '../facades/mail/hooks'
import { useOpenMailSettings } from '../components/shared/useOpenMailSettings'
import { useOpenPrograms } from '../components/features/paired-agents/MailAiAppsDoorway'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'
import { useNavigationLayout } from '../navigation/mobile-shell'
import { useTabParam } from '../navigation/useTabParam'
import { usePageSizePreference } from '../facades/pagination/usePageSizePreference'

export const ConnectedMailPage = () => {
  const { t } = useTranslation('mailConnections')
  const [pageSize, setPageSize] = usePageSizePreference('connected-mail')
  const { accountId, source: rawSource, threadId } = useParams<{
    accountId: string; source: string; threadId: string
  }>()
  const source = sourceOf(rawSource)
  const navigate = useOpenRoute()
  const redirect = useRedirect()
  const navigation = usePhoneNavigation()
  const openMailSettings = useOpenMailSettings()
  const openPrograms = useOpenPrograms()
  const routeLocation = useLocation()
  const layout = useNavigationLayout()
  const help = useHelpRail('connected-mail')
  const [searchParams, setSearchParams] = useSearchParams()

  const isLegacyMailRoute = routeLocation.pathname === '/mail' || routeLocation.pathname.startsWith('/mail/')
  useEffect(() => {
    if (!isLegacyMailRoute) return
    const nextPath = routeLocation.pathname === '/mail'
      ? '/channels/inbox'
      : `/channels/inbox${routeLocation.pathname}`
    redirect({ hash: routeLocation.hash, pathname: nextPath, search: routeLocation.search })
  }, [isLegacyMailRoute, redirect, routeLocation.hash, routeLocation.pathname, routeLocation.search])

  const isDefaultComposeRoute = routeLocation.pathname === '/channels/inbox/mail/compose'
  const isAllInboxes = routeLocation.pathname === '/channels/inbox/all'
  const baseAddress = accountAddress(source, accountId)
  const folder = searchParams.get('folder') ?? (!isAllInboxes && baseAddress ? 'INBOX' : undefined)
  const address = baseAddress ? { ...baseAddress, ...(folder ? { folder } : {}) } : null
  const accounts = useConnectedMailAccounts()
  useEffect(() => {
    if (!isDefaultComposeRoute || accounts.isPending) return
    const target = accounts.data?.find((item) => item.canCompose) ?? accounts.data?.[0]
    redirect(
      target
        ? { pathname: `${mailPath({ accountId: target.id, source: target.source })}/compose`, search: routeLocation.search }
        : { pathname: '/channels/inbox' },
    )
  }, [accounts.data, accounts.isPending, isDefaultComposeRoute, redirect, routeLocation.search])

  const account = accounts.data?.find((item) => item.source === source && item.id === accountId)
  const isCompose = Boolean(address && routeLocation.pathname.endsWith('/compose'))
  const [filter, setFilter] = useTabParam<ConnectedMailThreadFilter>('filter', MAIL_FILTERS, 'all')
  const replyThreadId = searchParams.get('threadId') ?? undefined
  const modeParam = searchParams.get('mode')
  const replyMessageId = searchParams.get('reply')
    ?? ((modeParam === 'reply' || modeParam === 'reply_all') && replyThreadId ? 'latest' : undefined)
  const forwardMessageId = searchParams.get('forward')
    ?? (modeParam === 'forward' ? (searchParams.get('reply') ?? (replyThreadId ? 'latest' : undefined)) : undefined)
  const replyMode: MailReplyMode = searchParams.get('replyAll') === '1' || modeParam === 'reply_all'
    ? 'all'
    : 'sender'
  const agentCardParam = searchParams.get('agentCard')
  const agentCardId = isUuid(agentCardParam) ? agentCardParam : undefined
  const agentCard = useAgentCard(agentCardId)
  const cardCompose = readAgentCardComposeState(routeLocation.state)
  const editDestination = address ? reviewUrlForMailPresentation({
    ...address, mode: 'compose', threadId: agentCard.data?.mailCompose?.threadId,
  }) : undefined
  const cardEditAction = agentCard.data?.actions.find((action) => action.key === 'edit')
  // The opaque card is an authorization-scoped recovery pointer. Both its
  // server-authored destination and current account must agree before either
  // restored values or transient router state can prefill this composer.
  const hasMatchingCardDestination = cardEditAction?.href === editDestination
  const cardReplyReference = hasMatchingCardDestination && agentCard.data?.mailCompose?.source === source
    && agentCard.data.mailCompose.accountId === accountId ? agentCard.data.mailCompose : undefined
  const resolvedCardDraft = agentCard.data?.resolution?.actionKey === 'edit'
    && hasMatchingCardDestination
    ? reviveMailComposeDraft(agentCard.data.resolution.values) ?? undefined
    : undefined
  const routedCardDraft = hasMatchingCardDestination && cardCompose.composeId === agentCardId
    ? cardCompose.initialDraft
    : undefined
  const composeId = searchParams.get('compose') ?? agentCardId ?? cardCompose.composeId
  const newCompose = searchParams.get('new') === '1'
  const gmailDraftId = searchParams.get('draftId') ?? undefined
  const accountIdentity = isAllInboxes
    ? 'all-inboxes'
    : `${source ?? ''}:${accountId ?? ''}:${folder ?? 'INBOX'}`

  const completeNewCompose = useCallback(() => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      next.delete('new')
      return next
    }, { replace: true })
  }, [setSearchParams])

  const state = useConnectedMailPageState({
    account,
    accountIdentity,
    accountsData: accounts.data,
    accountsRefetch: accounts.refetch,
    address,
    filter,
    forwardMessageId,
    isAllInboxes,
    isCompose,
    isLegacyMailRoute,
    layout,
    pageSize,
    replyMessageId,
    replyThreadId,
    routeSearch: routeLocation.search,
    threadId,
  })

  if (isLegacyMailRoute || isDefaultComposeRoute) return null
  if (!isAllInboxes && !address) return <ConnectedMailAccounts />

  const closeCompose = () => navigation?.performRouteBack()
  if (isCompose && address) {
    return (
      <ConnectedMailComposeView
        account={account}
        accounts={accounts.data}
        address={address}
        agentCardError={agentCard.isError}
        agentCardFetching={agentCard.isFetching}
        agentCardId={agentCardId}
        cardReplyReference={cardReplyReference}
        closeCompose={closeCompose}
        completeNewCompose={completeNewCompose}
        composeId={composeId}
        forwardMessageId={forwardMessageId}
        gmailDraftId={gmailDraftId}
        newCompose={newCompose}
        onOpenSettings={openMailSettings}
        onStartNewEmail={(id) => navigate(`${mailPath(address)}/compose?compose=${id}&new=1${address.folder ? `&folder=${encodeURIComponent(address.folder)}` : ''}`)}
        onSwitchAccount={(next) => navigate(`${mailPath(next)}/compose`)}
        replyMessageId={replyMessageId}
        replyMode={replyMode}
        replyTo={state.replyTo}
        resolvedCardDraft={resolvedCardDraft}
        routedCardDraft={routedCardDraft}
      />
    )
  }

  const single = layout === 'single'
  // What stands where mail would be while it cannot be read. New email is not
  // offered beside it: there is nothing to write from until it is fixed.
  const problem = account ? mailboxProblem(account) : null
  const problemPanel = account && problem ? (
    <MailboxProblemPanel
      message={mailboxProblemSentence(problem, t)}
      primary={{ label: mailboxProblemAction(problem, t), onPress: () => openMailSettings(account) }}
    />
  ) : account && state.threadQuery.isError ? (
    <MailboxProblemPanel
      message={t('mail.loadMailboxError')}
      primary={{ label: t('mail.tryAgain'), onPress: () => void state.threadQuery.refetch() }}
      secondary={{ label: t('mail.checkMailboxSettings'), onPress: () => openMailSettings(account) }}
    />
  ) : null

  const compose = isAllInboxes
    ? state.composeAddress
      ? () => navigate(`${mailPath(state.composeAddress!)}/compose`)
      : undefined
    : account?.canCompose && address && !problemPanel
      ? () => navigate(`${mailPath(address)}/compose${mailFolderSearch(address)}`)
      : undefined

  const refresh = problem
    ? undefined
    : () => {
        void accounts.refetch()
        void state.activeThreadListQuery.refetch()
      }

  // The shared header owns the mailbox actions. On phones an open email
  // keeps its own Reply action instead.
  const headerActions: PageHeaderAction[] = single && threadId ? [] : [
    ...(refresh ? [{
      compact: true, icon: 'refresh' as const, id: 'refresh-mail', label: t('mail.refresh'), onSelect: refresh, priority: 2,
    }] : []),
    ...(compose ? [{ id: 'new-email', label: t('mail.newEmail'), onSelect: compose, primary: true, priority: 1 }] : []),
    ...((isAllInboxes || account?.canRead) ? [{ id: 'ai-apps', label: t('mail.aiApps'), onSelect: openPrograms, priority: 3 }] : []),
  ]

  const hasStructuredFilter = Boolean(
    state.structuredApplied.from
    || state.structuredApplied.to
    || state.structuredApplied.subject
    || state.structuredApplied.since,
  )
  const emptyLabel = (state.query || hasStructuredFilter)
    ? t('mail.emptySearch')
    : filter === 'unread'
      ? t('mail.emptyUnread')
      : filter === 'flagged'
        ? t('mail.filters.emptyFlagged')
        : filter === 'files'
          ? t('mail.filters.emptyFiles')
          : t('mail.emptyAll')

  const degradedAccounts = isAllInboxes ? (state.unifiedQuery.data?.degraded ?? []) : []

  const handleRowQuickAction = (targetId: string, action: MailboxQuickAction) => {
    const row = state.threads.find((item) => item.id === targetId)
    const rowAddress: MailAddress | null = isAllInboxes && row?.accountRef
      ? { accountId: row.accountRef.accountId, folder: row.folder, source: row.accountRef.source }
      : address
    state.runOrganiseFor(rowAddress, [targetId], action)
  }

  const list = (account || isAllInboxes) ? (
    <MailListPane
      accounts={accounts.data}
      activeThreadId={state.activeThreadId}
      activeThreadListQuery={state.activeThreadListQuery}
      applySearch={state.applySearch}
      clearSearch={state.clearSearch}
      cursors={state.cursors}
      degradedAccounts={degradedAccounts}
      emptyLabel={emptyLabel}
      filter={filter}
      hasProblem={Boolean(problem)}
      isAllInboxes={isAllInboxes}
      onMoveSelected={!isAllInboxes ? () => {
        state.organise.reset()
        state.setMoveTargetIds([...state.selectedThreadIds])
        state.setMoveDialogOpen(true)
      } : undefined}
      onOpenSettings={openMailSettings}
      onOrganiseBulk={state.runBulkOrganise}
      onPageSizeChange={setPageSize}
      onQuickAction={handleRowQuickAction}
      onSelectThread={state.openThread}
      onToggleSelectAll={state.toggleSelectAll}
      onToggleThreadSelection={state.toggleThreadSelection}
      organiseBusy={state.organise.isPending}
      pageSize={pageSize}
      problemPanel={problemPanel}
      searchDraft={state.searchDraft}
      searchInputRef={state.searchInputRef}
      selectedThreadIds={state.selectedThreadIds}
      setCursors={state.setCursors}
      setFilter={setFilter}
      setStructuredDraft={state.setStructuredDraft}
      single={single}
      structuredDraft={state.structuredDraft}
      threads={state.threads}
      updateSearchDraft={state.updateSearchDraft}
    />
  ) : null

  const batchSummaryPanel = state.selectedThreadIds.size >= 2 && !single ? (
    <MailBatchSelectionPanel
      busy={state.organise.isPending}
      onClear={() => state.setSelectedThreadIds(new Set())}
      onOrganise={state.runBulkOrganise}
      selectedCount={state.selectedThreadIds.size}
    />
  ) : null

  // "Select an email" only beside a list that has one to select.
  const reader = problemPanel ?? (batchSummaryPanel ?? (state.activeThreadId ? (
    <QueryState
      className="px-4 py-8"
      errorLabel={t('mail.loadConversationError')}
      loadingLabel={t('mail.loadingConversation')}
      query={state.conversation}
    >
      {() => state.conversation.data ? (
        <MailReader
          address={state.effectiveAddress}
          conversation={state.conversation.data}
          flagged={state.activeThreadSummary?.flagged}
          heading="h2"
          onAskAgent={() => help.setOpen(true)}
          onForward={state.forward}
          onOpenCreateTicket={() => state.setCreateTicketOpen(true)}
          onOpenSaveToDocs={(target) => state.setSaveToDocsTarget(target)}
          onOpenSendToFinance={(target) => state.setFinanceTarget(target)}
          onOpenShareInChannel={() => state.setShareChannelOpen(true)}
          onOrganise={(action) => {
            if (!state.effectiveAddress || !state.activeThreadId) return
            if (action === 'move') {
              state.organise.reset()
              state.setMoveTargetIds([state.activeThreadId])
              state.setMoveDialogOpen(true)
              return
            }
            state.runOrganiseFor(state.effectiveAddress, [state.activeThreadId], action)
          }}
          onReply={state.reply}
          organiseBusy={state.organise.isPending}
          ownAddress={state.effectiveAccount?.address}
          ownAddresses={accounts.data?.filter((item) => item.scope === 'personal').map((item) => item.address)}
          readError={state.readError}
          scopeKey={JSON.stringify([
            state.effectiveAddress?.source,
            state.effectiveAddress?.accountId,
            state.effectiveAddress?.folder,
            state.conversation.data.id,
          ])}
          threadId={state.activeThreadId}
          unread={state.activeThreadSummary?.unread}
        />
      ) : null}
    </QueryState>
  ) : state.threads.length > 0 ? (
    <p className="flex items-center justify-center px-4 text-sm text-[color:var(--tx3)]">{t('mail.selectConversation')}</p>
  ) : <div />))

  const hasReadableAny = (accounts.data?.some((item) => item.canRead) ?? false)

  return (
    <HelpRailLayout
      onClose={() => help.setOpen(false)}
      onOpen={() => help.setOpen(true)}
      open={help.open}
      rail={(
        <ConnectedMailHelpRail
          context={{
            accountId: state.effectiveAddress?.accountId,
            accountLabel: state.effectiveAccount?.label || state.effectiveAccount?.address,
            folder: state.effectiveAddress?.folder,
            isAllInboxes,
            source: state.effectiveAddress?.source,
            subject:
              state.conversation.data?.messages.at(-1)?.subject
              ?? state.conversation.data?.messages[0]?.subject
              ?? state.activeThreadSummary?.subject,
            threadId: state.activeThreadId,
          }}
          onClose={() => help.setOpen(false)}
        />
      )}
      wide={help.wide}
    >
      <div className="flex h-full flex-col">
        <ScreenHeader
          actions={headerActions}
          backLabel={t('mail.back')}
          leading={!isAllInboxes && account
            ? <MailProviderMark address={account.address} labelled size={20} source={account.source} />
            : undefined}
          onBack={layout === 'single' && threadId ? () => navigation?.performRouteBack() : undefined}
          subtitle={!isAllInboxes && folder && folder.toUpperCase() !== 'INBOX' ? folder : undefined}
          title={isAllInboxes ? t('inbox.allInboxes') : (account?.label ?? t('mail.mail'))}
        />
        {accounts.isLoading
          ? <Skeleton className="px-[var(--page-gutter)] py-6" label={t('mail.loadingAccounts')} variant="list" />
          : accounts.isError && !account && !isAllInboxes
            ? <MailAccountsUnreachable onRetry={() => void accounts.refetch()} />
            : !isAllInboxes && !account
              ? <MailAccountMissing />
              : isAllInboxes && !hasReadableAny
                ? <MailAccountMissing />
                : single && threadId
                  ? reader
                  : single
                    ? <div className="flex min-h-0 flex-1 flex-col">{list}</div>
                    : <MailboxWorkspace conversation={reader} conversationList={list} layout={layout} />}
      </div>

      {state.saveToDocsTarget ? (
        <SaveMailAttachmentToDocsDialog
          address={state.effectiveAddress}
          onClose={() => state.setSaveToDocsTarget(null)}
          target={state.saveToDocsTarget}
        />
      ) : null}

      {state.createTicketOpen ? (
        <CreateTicketFromMailDialog
          address={state.effectiveAddress}
          defaultDescription={state.activeThreadSummary?.snippet}
          defaultTitle={state.conversation.data?.messages[0]?.subject ?? state.activeThreadSummary?.subject ?? ''}
          hasAttachments={Boolean(state.conversation.data?.messages.some((msg) => msg.attachments.length > 0))}
          onClose={() => state.setCreateTicketOpen(false)}
          open={state.createTicketOpen}
          threadId={state.activeThreadId ?? null}
        />
      ) : null}

      {state.financeTarget ? (
        <SendMailToFinanceDialog
          address={state.effectiveAddress}
          onClose={() => state.setFinanceTarget(null)}
          target={state.financeTarget}
        />
      ) : null}

      {state.shareChannelOpen ? (
        <ShareMailInChannelDialog
          address={state.effectiveAddress}
          onClose={() => state.setShareChannelOpen(false)}
          open={state.shareChannelOpen}
          subject={state.conversation.data?.messages[0]?.subject ?? state.activeThreadSummary?.subject}
          threadId={state.activeThreadId ?? null}
        />
      ) : null}

      {state.moveDialogOpen ? (
        <MoveMailToFolderDialog
          error={state.organise.error}
          folders={state.movableFolders}
          isError={state.organise.isError}
          isPending={state.organise.isPending}
          moveFolderId={state.moveFolderId}
          onClose={() => {
            state.organise.reset()
            state.setMoveDialogOpen(false)
          }}
          onConfirm={() => {
            if (!state.effectiveAddress || state.moveTargetIds.length === 0 || !state.moveFolderId) return
            state.organise.mutate(
              {
                address: state.effectiveAddress,
                input: {
                  action: 'move',
                  folder: state.effectiveAddress.folder,
                  targetFolder: state.moveFolderId,
                  threadIds: state.moveTargetIds,
                },
              },
              {
                onError: (cause) => notifyMutationError(formErrorMessage(cause, t('mail.actions.organiseFailed'))),
                onSuccess: () => {
                  state.setMoveDialogOpen(false)
                  state.setSelectedThreadIds(new Set())
                  if (address && threadId && state.moveTargetIds.includes(threadId)) {
                    navigate(`${mailPath(address)}${mailFolderSearch(address)}`)
                  }
                },
              },
            )
          }}
          onSelectFolder={state.setMoveFolderId}
          open={state.moveDialogOpen}
        />
      ) : null}
    </HelpRailLayout>
  )
}
