import { useRef, useState } from 'react'
import { ChannelComposer } from '../../src/components/features/channels/ChannelComposer'
import { useComposerAttachments } from '../../src/components/features/channels/useComposerAttachments'
import { NO_MENTION_INVITE } from '../../src/components/features/channels/useMentionInviteGate'
import type { MentionInputHandle } from '../../src/components/shared/MentionInput'
import { MobileTabBar } from '../../src/layouts/admin-shell/MobileTabBar'
import { TransientMenuProvider } from '../../src/layouts/admin-shell/TransientMenuContext'
import { useAppViewport } from '../../src/navigation/app-viewport'
import { useNavigationLayout } from '../../src/navigation/mobile-shell'

// Real shell geometry and composer, with a local conversation so keyboard
// layout verification neither reads nor sends anybody's messages.
export const KeyboardConversation = () => {
  useAppViewport()
  const layout = useNavigationLayout()
  const phone = layout === 'single'
  const [message, setMessage] = useState('')
  const mentionRef = useRef<MentionInputHandle>(null)
  const attachments = useComposerAttachments()
  return (
    <TransientMenuProvider>
      <div className={`admin-frame${phone ? ' has-mobile-tabbar' : ''}`} data-keyboard-frame>
        <header className="admin-topbar"><h1>Launch conversation</h1></header>
        <div className="admin-shell">
          {!phone && (
            <aside className="flex h-full w-64 flex-col bg-[color:var(--sb)] p-4" data-keyboard-sidebar>
              <button type="button">Messages</button>
              <button className="mt-auto" data-keyboard-account type="button">Account menu</button>
            </aside>
          )}
          <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-[color:var(--main)]">
            <div className="min-h-0 flex-1 overflow-y-auto p-5" data-keyboard-feed>
              {Array.from({ length: 40 }, (_, index) => (
                <p className="py-4" key={index}>Conversation message {index + 1}</p>
              ))}
            </div>
            <ChannelComposer
              attachments={attachments}
              invitingAgentId={null}
              inviteErrors={{}}
              isSendPending={false}
              hasUnresolvedAttempt={false}
              mentionEntities={[]}
              mentionInvite={NO_MENTION_INVITE}
              mentionRef={mentionRef}
              message={message}
              onChangeMessage={setMessage}
              onConfirmSecretCapture={async () => {}}
              onDismissPendingAgent={() => {}}
              onDismissSecretCapture={() => {}}
              onInsertAtSign={() => mentionRef.current?.insertAtSign()}
              onInsertEmoji={(emoji) => mentionRef.current?.insertText(emoji)}
              onInsertHashSign={() => mentionRef.current?.insertHashSign()}
              onInvitePendingAgent={() => {}}
              onOversizePaste={() => {}}
              onSubmitForm={(event) => event?.preventDefault()}
              onSubmitText={() => {}}
              pendingAgentInvites={[]}
              placeholder="Write a message"
              secretCapture={null}
              sendError={null}
            />
          </main>
        </div>
      </div>
      {phone && <MobileTabBar />}
    </TransientMenuProvider>
  )
}
