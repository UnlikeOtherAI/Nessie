
import { useCallback, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { CHAT_MESSAGE_MAX_CHARS } from '@nessie/schemas'
import { useAgents } from '../facades/agents/hooks'
import { agentDisplayName, agentDisplayRole } from '../components/features/agents/agent-display-name'
import { useStartChannelConversation } from '../facades/channels/hooks'
import { useSendMessageToThread } from '../facades/messages/hooks'
import type { SecretRecord } from '../facades/secrets/hooks'
import { useUsers } from '../facades/users/hooks'
import type { AgentRecord, UserRecord } from '../lib/api-client'
import { readChannelComposeReturnTo } from '../lib/channel-compose-navigation'
import { selectAddressableAgents, type Recipient } from '../lib/channel-compose-recipients'
import { usePhoneLayout } from '../navigation/mobile-shell'
import { useFileDrop } from '../hooks/useFileDrop'
import { OverlayOwnerProvider } from '../components/overlays/overlay-owner'
import { OverlayPortal } from '../components/overlays/OverlayPortal'
import { useOverlay } from '../components/overlays/useOverlay'
import type {
  AgentMention,
  MentionEntity,
  MentionInputHandle,
} from '../components/shared/MentionInput'
import { DropZoneOverlay } from '../components/shared/DropZoneOverlay'
import { OversizePasteDialog } from '../components/shared/OversizePasteDialog'
import { useIsOrganizationAdmin } from '../facades/auth/hooks'
import { RecipientBar } from '../components/shared/RecipientBar'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { ChannelComposer } from '../components/features/channels/ChannelComposer'
import { useComposerAttachments } from '../components/features/channels/useComposerAttachments'
import { NO_MENTION_INVITE } from '../components/features/channels/useMentionInviteGate'
import { useSecretCapture } from '../components/features/channels/useSecretCapture'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { useUoaBillingCapability } from '../facades/billing/hooks'
import { formErrorMessage } from '../facades/forms/form-errors'

const getRecipientName = (
  recipient: Recipient,
  usersById: Map<string, UserRecord>,
  agentsById: Map<string, AgentRecord>,
  unknownUser: string,
  unknownAgent: string,
): string => {
  if (recipient.kind === 'user') {
    return usersById.get(recipient.id)?.displayName ?? unknownUser
  }
  return agentsById.get(recipient.id)?.name ?? unknownAgent
}

export const ChannelConversationComposePage = () => {
  const { t } = useTranslation('channels')
  const { t: tCommon } = useTranslation('common')
  const { t: tAgents } = useTranslation('agents')
  const location = useLocation()
  const navigate = useNavigate()
  const phoneLayout = usePhoneLayout()
  const { me, token } = useAuthSession()
  // Owner OR admin: the same standing `POST /api/channels/conversations`
  // requires when the body names agents. The two must agree, or the picker
  // offers a recipient the route refuses.
  const isAdmin = useIsOrganizationAdmin()
  const { data: allUsers = [] } = useUsers()
  // `scope: 'all'` is the arm that includes the read-only system tier. The
  // default list excludes every `systemManaged` agent, which is why no global
  // agent and no Personal Assistant could ever appear in this address book.
  const { data: allAgents = [] } = useAgents({ scope: 'all' })
  const startConversation = useStartChannelConversation()
  const sendMessage = useSendMessageToThread()
  const billingCapability = useUoaBillingCapability()
  const canSetCreditCap = Boolean(billingCapability.data?.scope?.userId)
  const [creditCap, setCreditCap] = useState('')
  // A credential in the first message is stopped for the vault as in every
  // composer. There is no room yet, so the capture offers Personal only: the
  // room the send creates is stored in the team's own project whoever it
  // addresses, which says nothing about who is being written to, and a
  // project secret is listed to every member of that project.
  const {
    capture: secretCapture,
    dismiss: dismissSecretCapture,
    intercept: interceptSecret,
    release: releaseSecret,
  } = useSecretCapture({ projectId: null })
  const mentionRef = useRef<MentionInputHandle>(null)
  const addressInputRef = useRef<HTMLInputElement>(null)
  // Staged exactly as in any conversation — paste, the paperclip, a drop —
  // and linked by the first message, which is what makes them its files.
  const attachments = useComposerAttachments()
  const drop = useFileDrop(attachments.addFiles)
  // One start at a time. Enter clears the editor but not the staged files, so
  // a second Enter while the first start is in flight would send them again.
  const sending = useRef(false)

  const [recipients, setRecipients] = useState<Recipient[]>([])
  const [message, setMessage] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [oversizePaste, setOversizePaste] = useState<string | null>(null)

  const returnTo = readChannelComposeReturnTo(location.state)
  const close = useCallback(() => {
    void navigate(returnTo, { replace: true })
  }, [navigate, returnTo])
  // A route, not a popup — the phone-navigation stack already owns Back for
  // it there (docs/navigation/overview.md §6), so it registers as a modal overlay only
  // on `split`, where it visually IS a centred dialog over the channel list.
  // Never a breakpoint read of its own: `phoneLayout` is the layout question
  // this page already answers for its own scrim/full-screen branch.
  const overlay = useOverlay({
    id: 'channel-conversation-compose',
    initialFocusRef: addressInputRef,
    kind: 'modal',
    label: t('compose.close'),
    onClose: close,
    open: !phoneLayout,
  })

  // The viewer is offered too, first and marked as themselves: addressed
  // alone, the message opens their conversation with themselves — the one
  // that carries their own Browser. Beside anybody else they are simply a
  // member, as the start route already treats them.
  const viewer = useMemo(() => allUsers.find((user) => user.id === me?.user.id) ?? null, [allUsers, me])
  const users = useMemo<UserRecord[]>(
    () => [...(viewer ? [viewer] : []), ...allUsers.filter((user) => user.id !== me?.user.id)],
    [allUsers, me, viewer],
  )
  const selfOption = useMemo(
    () => viewer ? { label: t('compose.selfRecipient', { name: viewer.displayName }), userId: viewer.id } : null,
    [t, viewer],
  )

  const usersById = useMemo(
    () => new Map(users.map((user) => [user.id, user])),
    [users],
  )
  const agents = useMemo(
    () => selectAddressableAgents(allAgents, { isAdmin }).map((agent) => ({
      ...agent,
      name: agentDisplayName(agent, tAgents),
      role: agentDisplayRole(agent, tAgents),
    })),
    [allAgents, isAdmin, tAgents],
  )
  const agentsById = useMemo(
    () => new Map(agents.map((agent) => [agent.id, agent])),
    [agents],
  )

  const mentionEntities = useMemo<MentionEntity[]>(
    () =>
      recipients.map((recipient) => ({
        detail: recipient.kind === 'user' ? 'person' : 'agent',
        id: recipient.id,
        name: getRecipientName(
          recipient, usersById, agentsById, tCommon('unknownUser'), tCommon('unknownAgent'),
        ),
        trigger: '@',
        type: recipient.kind,
      })),
    [agentsById, recipients, tCommon, usersById],
  )

  // Enter empties the editor before the send is attempted (`MentionInput`), so
  // a send that did not happen puts the words back; the staged files never
  // left, because they are cleared only once the message holds them.
  const restoreText = useCallback((text: string) => {
    if (!text || mentionRef.current?.getText().trim()) return
    mentionRef.current?.setText(text)
    setMessage(text)
  }, [])

  const submit = useCallback(
    async (rawText: string, agentMentions: AgentMention[] = []) => {
      const content = rawText.trim()
      const attachmentIds = attachments.attachmentIds
      // Text, finished uploads, or both — the same rule as every composer.
      if ((!content && attachmentIds.length === 0) || sending.current) {
        return
      }
      if (recipients.length === 0) {
        restoreText(content)
        setError(t('compose.chooseRecipient'))
        addressInputRef.current?.focus()
        return
      }
      if (creditCap && !canSetCreditCap) {
        restoreText(content)
        setError(t('composer.creditCapSendRenewal'))
        return
      }
      if (creditCap && !/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/.test(creditCap)) {
        restoreText(content)
        setError(t('composer.creditCapInvalid'))
        return
      }
      setError(null)
      // Before the conversation is started, not only before the message, so a
      // discarded credential leaves no conversation behind. Its words are not
      // put back: the capture is the one place the value may stay. The staged
      // files stay for the masked resend.
      if (interceptSecret(content, { agentMentions, replacementMode: 'message' })) {
        mentionRef.current?.clear()
        setMessage('')
        return
      }

      sending.current = true
      try {
        const channel = await startConversation.mutateAsync({
          agentIds: recipients
            .filter((recipient) => recipient.kind === 'agent')
            .map((recipient) => recipient.id),
          userIds: recipients
            .filter((recipient) => recipient.kind === 'user')
            .map((recipient) => recipient.id),
        })
        await sendMessage.mutateAsync({
          ...(creditCap ? { creditBudgetIntent: { limitCredits: creditCap } } : {}),
          ...(agentMentions.length > 0 ? { agentMentions } : {}),
          ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
          content,
          threadId: channel.defaultThreadId,
        })
        mentionRef.current?.clear()
        setMessage('')
        attachments.clearStaged()
        setCreditCap('')
        // The thread this message was written in, not the bare room: an agent
        // DM's bare address is its session home, which does not show it.
        void navigate(`/channels/${channel.id}/threads/${channel.defaultThreadId}`, { replace: true })
      } catch (err) {
        restoreText(content)
        setError(formErrorMessage(err, t('compose.startError')))
      } finally {
        sending.current = false
      }
    },
    [attachments, canSetCreditCap, creditCap, interceptSecret, navigate, recipients,
      restoreText, sendMessage, startConversation, t],
  )

  // Saved to the vault: the masked text starts the conversation like any
  // first message, so a start that fails puts the masked words back.
  const confirmSecretCapture = useCallback(
    async (secret: SecretRecord) => {
      const turn = releaseSecret(secret)
      if (turn) await submit(turn.content, turn.agentMentions)
    },
    [releaseSecret, submit],
  )

  const isPending = startConversation.isPending || sendMessage.isPending

  if (!me) {
    return null
  }

  return (
    <OverlayPortal active={!phoneLayout}>
      <div
        {...(phoneLayout ? {} : overlay.scrimProps)}
        className={phoneLayout
          ? 'fixed inset-0 bg-[color:var(--main)]'
          : 'fixed inset-0 flex items-center justify-center bg-[var(--scrim-strong)] p-6 backdrop-blur-sm'}
        role="presentation"
        style={overlay.layerStyle}
      >
        <div
          aria-labelledby="channel-conversation-compose-title"
          aria-modal={phoneLayout ? undefined : true}
          className={phoneLayout
            ? 'relative flex h-[100dvh] min-h-0 w-full flex-col bg-[color:var(--main)] pb-[env(safe-area-inset-bottom,0px)] pt-[env(safe-area-inset-top,0px)]'
            : 'relative flex h-[46rem] max-h-[calc(100dvh-3rem)] min-h-0 w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[color:var(--sep)] bg-[color:var(--main)] shadow-2xl'}
          ref={overlay.panelRef}
          role="dialog"
          tabIndex={phoneLayout ? undefined : -1}
          {...drop.dropHandlers}
        >
          {/* On split this panel is a modal, so what the composer anchors to
              it — the emoji picker — takes the modal-owned layer rather than
              opening under this scrim (docs/navigation/overlays.md). On single
              it is an ordinary screen and owns nothing. */}
          <OverlayOwnerProvider value={phoneLayout ? null : 'modal'}>
            {/* The one header, at the shell's height rather than this flow's
                own 58px. A Flow returning to an explicit address owns its
                Back, so on the single layout the leading control is this
                page's close; on split — where the flow is a centred dialog —
                the same action is a Close in the actions lane. */}
            <ScreenHeader
              actions={phoneLayout ? [] : [{
                compact: true,
                icon: 'x',
                id: 'close-compose',
                label: t('compose.close'),
                onSelect: close,
                priority: 100,
              }]}
              backLabel={t('compose.back')}
              flowOwnsBack
              onBack={phoneLayout ? close : undefined}
              title={t('compose.title')}
              titleId="channel-conversation-compose-title"
            />

            <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
              {/* One address book: people and agents are offered side by side,
                  and any mix of them can be addressed in the same message. */}
              <div className="flex-shrink-0 px-5 pt-5">
                <RecipientBar
                  agents={agents}
                  autoFocus
                  inputRef={addressInputRef}
                  label={t('compose.to')}
                  // People are listed first, so a short cap would push every
                  // agent out of reach until the person typed; the list
                  // scrolls instead.
                  limit={50}
                  onChange={setRecipients}
                  placeholder={t('compose.searchRecipients')}
                  recipients={recipients}
                  self={selfOption}
                  token={token}
                  users={users}
                />
              </div>

              {/* The one composer (docs/standards/design-system.md), so a new
                  conversation's first message is written with everything any
                  other message is: paste, the paperclip, emoji, dictation. It
                  brings its own gutter within the shell's visible viewport. */}
              <div className="mt-auto flex-shrink-0">
                <ChannelComposer
                  creditCap={creditCap}
                  canSetCreditCap={canSetCreditCap}
                  onCreditCapChange={setCreditCap}
                  attachments={attachments}
                  isSendPending={isPending}
                  mentionEntities={mentionEntities}
                  mentionRef={mentionRef}
                  message={message}
                  onChangeMessage={setMessage}
                  onInsertAtSign={() => mentionRef.current?.insertAtSign()}
                  onInsertEmoji={(emoji) => {
                    mentionRef.current?.insertText(emoji)
                    mentionRef.current?.focus()
                  }}
                  onInsertHashSign={() => mentionRef.current?.insertHashSign()}
                  onOversizePaste={setOversizePaste}
                  onSubmitForm={(event) => {
                    event?.preventDefault()
                    void submit(
                      mentionRef.current?.getText() ?? message,
                      mentionRef.current?.getAgentMentions() ?? [],
                    )
                  }}
                  onSubmitText={(text, agentMentions) => void submit(text, agentMentions)}
                  placeholder={t('compose.messagePlaceholder')}
                  sendError={error}
                  // The questions a send can raise in an existing conversation
                  // do not arise before one exists. Every mention here names a
                  // recipient, and the send makes each a member, so nobody can
                  // be mentioned in from outside and no agent is left unbound.
                  // A typed credential needs no conversation, so its capture
                  // is the one every composer shows.
                  mentionInvite={NO_MENTION_INVITE}
                  pendingAgentInvites={[]}
                  invitingAgentId={null}
                  inviteErrors={{}}
                  onInvitePendingAgent={() => undefined}
                  onDismissPendingAgent={() => undefined}
                  secretCapture={secretCapture}
                  onConfirmSecretCapture={confirmSecretCapture}
                  onDismissSecretCapture={dismissSecretCapture}
                />
              </div>
            </div>

            <OversizePasteDialog
              limit={CHAT_MESSAGE_MAX_CHARS}
              onCancel={() => setOversizePaste(null)}
              onInsertTrimmed={(trimmed) => {
                setOversizePaste(null)
                mentionRef.current?.insertText(trimmed)
              }}
              open={oversizePaste !== null}
              pastedText={oversizePaste ?? ''}
            />
            <DropZoneOverlay active={drop.isDragging} label={t('compose.dropFiles')} />
          </OverlayOwnerProvider>
        </div>
      </div>
    </OverlayPortal>
  )
}
