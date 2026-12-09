import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ConnectedMailAccountRecord, ConnectedMailThreadSummary } from '@nessie/schemas'

import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'

import { GmailDraftCardView } from './GmailDraftCard'
import { EmailChatCard } from './EmailChatCard'
import { useGmailDraft, useSendGmailDraft } from '../../../facades/gmail/hooks'
import { lazyDoorway } from '../../../hooks/lazy-doorway'
import { useNavigationLayout } from '../../../navigation/mobile-shell'
import { Dialog } from '../../shared/Dialog'
import { QueryState } from '../../shared/QueryState'
import { ConnectedMailConversationView } from '../connected-mail/ConnectedMailConversation'
import { MailboxThreadList, MailboxWorkspace, type MailboxThreadSummary } from '../mailbox/MailboxWorkspace'
import { mailPath, mailReplyPath, useConnectedMailAccounts, useConnectedMailConversation, useConnectedMailThreads } from '../../../facades/mail/hooks'
import { useMarkConnectedMailRead } from '../../../facades/mail/read-state'
import { useOpenMailSettings } from '../../shared/useOpenMailSettings'
import { mailDoorwayShowsEmails, readMailSurfaceDoorway, type MailSurfaceDoorway } from './mail-surface-doorway'

// The composer loads when a draft doorway opens, not with every mail card.
const ConnectedMailComposeDialog = lazyDoorway(() => import('../connected-mail/ConnectedMailComposeDialog')
  .then((module) => module.ConnectedMailComposeDialog))

const doorwayPath = (doorway: MailSurfaceDoorway, replyMessageId?: string): string => {
  const root = mailPath({ accountId: doorway.accountId, source: doorway.source })
  const folderQuery = doorway.folder ? `?folder=${encodeURIComponent(doorway.folder)}` : ''
  if (doorway.mode === 'thread' && doorway.threadId) return `${root}/threads/${encodeURIComponent(doorway.threadId)}${folderQuery}`
  if (doorway.mode !== 'compose') return `${root}${folderQuery}`
  const params = new URLSearchParams()
  if (doorway.folder) params.set('folder', doorway.folder)
  if (doorway.threadId) params.set('threadId', doorway.threadId)
  if (doorway.draftId) params.set('draftId', doorway.draftId)
  // `threadId` alone names the conversation to read; `reply` is what makes the
  // compose page resolve a reply target. Without it a doorway the agent opened
  // against a thread silently composed a brand-new message instead.
  if (replyMessageId) params.set('reply', replyMessageId)
  return `${root}/compose${params.size ? `?${params}` : ''}`
}

const canOpen = (account: ConnectedMailAccountRecord, doorway: MailSurfaceDoorway): boolean =>
  doorway.mode === 'compose' ? account.canCompose : account.canRead

const findAccount = (accounts: ConnectedMailAccountRecord[] | undefined, doorway: MailSurfaceDoorway) =>
  accounts?.find((account) =>
    account.id === doorway.accountId && account.source === doorway.source && canOpen(account, doorway),
  ) ?? null

const GmailDraftChatPreview = ({
  canSend,
  connectionId,
  draftId,
  onEdit,
}: {
  canSend: boolean
  connectionId: string
  draftId: string
  onEdit: () => void
}) => {
  const { t } = useTranslation('channels')
  const draft = useGmailDraft(draftId)
  const send = useSendGmailDraft()
  const [error, setError] = useState<string | null>(null)

  if (draft.isError || !draft.data || draft.data.connectionId !== connectionId) return null
  const canSendDraft = canSend && draft.data.editable && draft.data.state === 'draft'
  return (
    <div data-testid="gmail-chat-draft-preview">
      <GmailDraftCardView
        actions={(
          <>
            <button
              className="admin-button admin-button-primary"
              disabled={!canSendDraft || send.isPending}
              onClick={() => {
                setError(null)
                void send.mutateAsync({
                  expectedFingerprint: draft.data?.contentFingerprint,
                  id: draftId,
                }).catch((cause: unknown) => {
                  setError(formErrorMessage(cause, t('child.mailDoorway.sendError')))
                })
              }}
              type="button"
            >
              {send.isPending ? t('child.mailDoorway.sending') : t('child.mailDoorway.send')}
            </button>
            <button className="admin-button admin-button-secondary" onClick={onEdit} type="button">{t('child.mailDoorway.edit')}</button>
          </>
        )}
        data={draft.data}
      />
      {error ? <p aria-live="polite" className="mt-1 text-xs text-[color:var(--danger)]">{error}</p> : null}
    </div>
  )
}

const asMailboxThread = (thread: ConnectedMailThreadSummary): MailboxThreadSummary => ({
  awaitingApproval: false,
  hasAttachments: thread.hasAttachments,
  hasBounce: false,
  id: thread.id,
  lastMessageAt: thread.receivedAt ?? new Date(0).toISOString(),
  messageCount: thread.messageCount,
  participants: thread.from ? [thread.from] : [],
  snippet: thread.snippet,
  subject: thread.subject,
  unread: thread.unread,
})

/** Account-wide navigation keeps using the canonical mailbox list. */
const MailSurfaceAccountPreview = ({ account, folder, onSelect }: {
  account: ConnectedMailAccountRecord
  folder?: string
  onSelect: (threadId: string) => void
}) => {
  const { t } = useTranslation('channels')
  const threads = useConnectedMailThreads({ accountId: account.id, source: account.source, folder: folder ?? 'INBOX' }, {
    pageSize: 10, query: '', unreadOnly: false,
  })
  const items = threads.data?.items ?? []
  return (
    <MailboxWorkspace
      conversation={<p className="p-3 text-sm text-[color:var(--tx2)]">{t('child.mailDoorway.chooseConversation')}</p>}
      conversationList={(
        <QueryState emptyLabel={t('child.mailDoorway.noConversations')} errorLabel={t('child.mailDoorway.mailboxError')}
          isEmpty={items.length === 0} loadingLabel={t('child.mailDoorway.loadingMail')} query={threads}>
          {() => <MailboxThreadList ariaLabel={t('child.mailDoorway.conversations')} onSelect={onSelect} threads={items.map(asMailboxThread)} />}
        </QueryState>
      )}
      layout="single"
    />
  )
}

/**
 * Which doorway currently owns the auto-opened overlay, so two chips scrolling
 * into view together cannot both seize focus.
 *
 * Deliberately module state rather than sessionStorage: a reload does not run
 * effect cleanup, so a stored marker survived it and silently disabled
 * auto-open for the rest of the tab's life. The per-message "offered" record
 * stays in sessionStorage — that one is meant to outlive a reload.
 */
let openDoorwayMessageId: string | null = null

/** A message-local, content-free pointer. It rechecks entitlement before an
 * offer and disables the live body query until the shared overlay is visible. */
export const MailSurfaceDoorwayChip = ({ messageId, metadata, projectedReceipt = false }: {
  projectedReceipt?: boolean
  messageId: string
  metadata: Record<string, unknown> | undefined
}) => {
  const doorway = readMailSurfaceDoorway(metadata)
  if (doorway && mailDoorwayShowsEmails(doorway)) {
    return <EmailChatCard projectedReceipt={projectedReceipt} doorway={doorway} />
  }
  return !projectedReceipt && <MailSurfaceLauncher messageId={messageId} metadata={metadata} />
}

const MailSurfaceLauncher = ({ messageId, metadata }: {
  messageId: string
  metadata: Record<string, unknown> | undefined
}) => {
  // Parsed once: a fresh object each render restarted the observer effect and
  // rebuilt the storage key on every parent re-render.
  const { t } = useTranslation('channels')
  const doorway = useMemo(() => readMailSurfaceDoorway(metadata), [metadata])
  const navigate = useOpenRoute()
  const openMailSettings = useOpenMailSettings()
  const layout = useNavigationLayout()
  const accounts = useConnectedMailAccounts(Boolean(doorway))
  const [open, setOpen] = useState(false)
  const [account, setAccount] = useState<ConnectedMailAccountRecord | null>(null)
  const [accessError, setAccessError] = useState<string | null>(null)
  const targetRef = useRef<HTMLDivElement | null>(null)
  const ownsOverlayMarkerRef = useRef(false)
  const storageKey = useMemo(() => doorway ? `mail-doorway-offered:${messageId}` : null, [doorway, messageId])
  const markRead = useMarkConnectedMailRead()
  const [humanOpened, setHumanOpened] = useState(false)
  const markedSelection = useRef<string | null>(null)
  const conversation = useConnectedMailConversation(
    doorway ? { accountId: doorway.accountId, source: doorway.source, folder: doorway.folder } : null,
    doorway?.threadId,
    open && Boolean(account),
  )
  const isGmailDraftDoorway = doorway?.source === 'gmail'
    && doorway.mode === 'compose' && Boolean(doorway.draftId)

  // `refetch` rather than the whole query result: it is the stable handle, so
  // the observer effect below is not restarted every time the account list
  // changes identity.
  const refetchAccounts = accounts.refetch
  const checkAndOpen = useCallback(async (explicit = false): Promise<ConnectedMailAccountRecord | null> => {
    if (!doorway) return null
    setAccessError(null)
    // Every way a draft opens — the offer on scrolling into view, Edit, the draft
    // preview's Edit — passes through this access check, so the composer loads beside it.
    if (doorway.mode === 'compose') ConnectedMailComposeDialog.preload()
    try {
      const refreshed = await refetchAccounts({ throwOnError: true })
      const next = findAccount(refreshed.data, doorway)
      if (!next) { setAccessError(t('child.mailDoorway.emailUnavailable')); return null }
      setAccount(next)
      setHumanOpened(explicit)
      setOpen(true)
      return next
    } catch {
      setAccessError(t('child.mailDoorway.accessCheckError'))
      return null
    }
  }, [doorway, refetchAccounts, t])

  useEffect(() => {
    const inlineReview = doorway?.threadIds?.length || (
      doorway?.source === 'gmail' && doorway.mode === 'compose' && doorway.draftId
    )
    if (!storageKey || !targetRef.current || !doorway || inlineReview) return
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return
      try {
        if (window.sessionStorage.getItem(storageKey) || openDoorwayMessageId) return
        window.sessionStorage.setItem(storageKey, 'offered')
        openDoorwayMessageId = messageId
        ownsOverlayMarkerRef.current = true
        void checkAndOpen().then((account) => {
          if (account) return
          if (openDoorwayMessageId === messageId) openDoorwayMessageId = null
          ownsOverlayMarkerRef.current = false
        })
      } catch { /* Explicit Open mail remains available when storage is disabled. */ }
      observer.disconnect()
    }, { threshold: 0.5 })
    observer.observe(targetRef.current)
    return () => observer.disconnect()
  }, [checkAndOpen, doorway, messageId, storageKey])

  useEffect(() => {
    if (!humanOpened || !open || !doorway || doorway.mode !== 'thread' || !conversation.data?.messages.length) return
    const messageIds = conversation.data.messages.map((message) => message.id)
    const identity = JSON.stringify([doorway.source, doorway.accountId, doorway.folder, doorway.threadId, messageIds])
    if (markedSelection.current === identity) return
    markedSelection.current = identity
    markRead.mutate({ address: { source: doorway.source, accountId: doorway.accountId, folder: doorway.folder },
      threadId: conversation.data.id, messageIds })
  }, [conversation.data, doorway, humanOpened, markRead, open])

  // A route change can unmount an open doorway without invoking Dialog.onClose.
  // Release only the marker this instance claimed, so a different message's
  // overlay cannot be accidentally unlocked by our cleanup.
  useEffect(() => () => {
    if (!ownsOverlayMarkerRef.current) return
    if (openDoorwayMessageId === messageId) openDoorwayMessageId = null
    ownsOverlayMarkerRef.current = false
  }, [messageId])

  if (!doorway) return null
  const matchingAccount = accounts.data?.find((candidate) =>
    candidate.id === doorway.accountId && candidate.source === doorway.source,
  )
  const authorizedDoorwayAccount = findAccount(accounts.data, doorway)
  const title = doorway.mode === 'compose' ? t('child.mailDoorway.draftReady') : doorway.mode === 'thread' ? t('child.mailDoorway.emailReview') : t('child.mailDoorway.mailReview')
  // A compose doorway that names a thread is a reply. The newest message in the
  // (oldest-first) conversation carries the provider thread and Message-ID the
  // composer needs; without it the send would start an unrelated thread.
  const replyTo = doorway.mode === 'compose' && doorway.threadId
    ? conversation.data?.messages.at(-1)
    : undefined
  // Only while the conversation is still settling. A thread that resolves with
  // no readable message (every member attachment-only) or fails to load has no
  // reply target to wait for, and leaving the control disabled there would
  // strand the doorway instead of merely delaying it.
  const awaitingReplyTarget = doorway.mode === 'compose' && Boolean(doorway.threadId)
    && !replyTo && !conversation.isSuccess && !conversation.isError
  const close = () => {
    try {
      if (openDoorwayMessageId === messageId) openDoorwayMessageId = null
    } catch { /* no-op */ }
    ownsOverlayMarkerRef.current = false
    setOpen(false)
    setHumanOpened(false)
    setAccount(null)
  }
  const openMail = async () => {
    if (!await checkAndOpen()) return
    close()
    navigate(doorwayPath(doorway, replyTo?.id))
  }
  const preloadComposer = doorway.mode === 'compose' ? ConnectedMailComposeDialog.preload : undefined
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2" data-testid="mail-surface-doorway" ref={targetRef}>
      <span className="text-xs text-[color:var(--tx2)]">{title}</span>
      {!isGmailDraftDoorway ? <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => void checkAndOpen(true)}
        onFocus={preloadComposer} onPointerEnter={preloadComposer} type="button">{doorway.mode === 'compose' ? t('child.mailDoorway.edit') : t('child.mailDoorway.openMail')}</button> : null}
      {accessError ? <span aria-live="polite" className="text-xs text-[color:var(--danger)]">{accessError}</span> : null}
      {accessError && matchingAccount ? <button className="text-xs font-semibold text-[color:var(--accent)]" onClick={() => openMailSettings(matchingAccount)} type="button">{t('overhaul.openMailboxSettings')}</button> : null}
      {isGmailDraftDoorway && doorway.draftId && authorizedDoorwayAccount ? (
        <GmailDraftChatPreview
          canSend={authorizedDoorwayAccount.canSend}
          connectionId={authorizedDoorwayAccount.id}
          draftId={doorway.draftId}
          onEdit={() => { void checkAndOpen() }}
        />
      ) : null}
      {doorway.mode === 'compose' && authorizedDoorwayAccount && account ? (
        <Suspense fallback={null}>
          <ConnectedMailComposeDialog
            account={authorizedDoorwayAccount}
            address={{ accountId: authorizedDoorwayAccount.id,
              source: authorizedDoorwayAccount.source, folder: doorway.folder }}
            gmailDraftId={doorway.draftId}
            onClose={close}
            onOpenSettings={() => openMailSettings(authorizedDoorwayAccount)}
            onSent={close}
            onStartNewEmail={(id) => {
              close()
              navigate(`${mailPath({ accountId: authorizedDoorwayAccount.id, source: authorizedDoorwayAccount.source })}/compose?compose=${id}&new=1${doorway?.folder ? `&folder=${encodeURIComponent(doorway.folder)}` : ''}`)
            }}
            open={open}
            replyTo={replyTo}
          />
        </Suspense>
      ) : (
        <Dialog
          onClose={close}
          open={open}
          size={layout === 'single' ? 'full' : 'xl'}
          title={title}
        >
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto" data-testid="mail-surface-doorway-content">
            {doorway.mode === 'thread' && conversation.data ? <ConnectedMailConversationView
              scopeKey={JSON.stringify([doorway.source, doorway.accountId, doorway.folder, conversation.data.id])}
              conversation={conversation.data} ownAddress={account?.address}
              ownAddresses={accounts.data?.filter((item) => item.scope === 'personal').map((item) => item.address)}
              onReply={(message, mode) => {
                close()
                navigate(mailReplyPath({ accountId: doorway.accountId, source: doorway.source,
                  folder: doorway.folder }, message, mode))
              }} /> : null}
            {doorway.mode === 'account' && account ? <MailSurfaceAccountPreview account={account} folder={doorway.folder} onSelect={(threadId) => { close(); navigate(`${mailPath({ accountId: account.id, source: account.source })}/threads/${encodeURIComponent(threadId)}${doorway.folder ? `?folder=${encodeURIComponent(doorway.folder)}` : ''}`) }} /> : null}
            {conversation.isError ? <p aria-live="polite" className="text-sm text-[color:var(--danger)]">{t('child.mailDoorway.emailLoadError')}</p> : null}
            <button
              className="mt-3 admin-button admin-button-primary"
              disabled={awaitingReplyTarget}
              onClick={() => void openMail()}
              type="button"
            >
              {awaitingReplyTarget ? t('child.mailDoorway.loadingEmail') : t('child.mailDoorway.fullMail')}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  )
}
