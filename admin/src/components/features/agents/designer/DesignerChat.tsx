import { useAppendOnlyTranscriptKeys } from '../../../../hooks/useAppendOnlyTranscriptKeys'
import { VirtualTranscript } from '../../../primitives/VirtualTranscript'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { ChatMessage, DesignerChatError } from '../../../../facades/designer/hooks'
import { useAgentDesignerAgent } from '../../../../facades/designer/agent-designer-identity'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { AgentAvatar } from '../../../shared/AgentAvatar'
import { Notice } from '../../../primitives/Notice'
import type { DesignerPageContext } from '../../../../facades/designer/types'
import { VoiceDictationControl } from '../../channels/VoiceDictationControl'
import { type VoiceDictationState, voiceDictationBlocksSubmit } from '../../channels/voice-dictation-state'
import { formatDictationInsertion } from '../../../../lib/dictation-text'
import { agentDisplayName } from '../../../../facades/agents/agent-display-name'
import type { AgentIdentity } from '../../../../lib/agent-identity'
import { MessageMarkdown } from '../../../shared/MessageMarkdown'
import { BillingRecoveryNotice } from '../../billing/BillingRecoveryNotice'

type DesignerChatProps = {
  error: DesignerChatError | null
  /** The chat-first half of the new-agent Create / Configure choice. */
  guidedCreation?: boolean
  /**
   * Which designer this is. Absent, the Agent Designer; the newsletter builder
   * names its own, so the one panel serves every designer rather than a copy per screen.
   */
  identity?: {
    agent: AgentIdentity | null
    /** What a failed turn says, in this designer's own name; the Agent Designer's words otherwise. */
    errors?: { failed: string }
    name: string
    placeholder: string
    send: string
  }
  messages: ChatMessage[]
  /**
   * Moves this conversation into the person's own Agent Designer DM, carrying
   * the current draft. Absent where the page cannot navigate away.
   */
  onContinueInChat?: () => void
  continuingInChat?: boolean
  onSend: (message: string) => void
  input: string
  onInputChange: (value: string) => void
  onConfigure?: () => void
  onClose?: () => void
  onStop: () => void
  status: string | null
  streaming: boolean
  thinking: boolean
  pageContext?: DesignerPageContext
}

/** "a, b and c": the page's actions as the end of one sentence, joined as the reader's language joins a list. */
const joinActions = (actions: readonly string[], language: string): string =>
  new Intl.ListFormat(language, { style: 'long', type: 'conjunction' }).format(actions)

const ThinkingIndicator = ({ status }: { status: string | null }) => (
  <div
    className={[
      'mr-auto max-w-[90%] rounded-xl border border-[color:var(--sep)]',
      'bg-[color:var(--panel)] px-3 py-2 text-sm text-[color:var(--tx)]',
    ].join(' ')}
  >
    <div className="flex items-center gap-2">
      <div className="thinking-dots">
        <span />
        <span />
        <span />
      </div>
      {status && (
        <span className="text-xs text-[color:var(--tx3)]">{status}</span>
      )}
    </div>
  </div>
)

export const DesignerChat = ({
  continuingInChat,
  error,
  guidedCreation = false,
  identity,
  messages,
  onContinueInChat,
  onSend,
  input,
  onInputChange,
  onConfigure,
  onClose,
  onStop,
  status,
  streaming,
  thinking,
  pageContext,
}: DesignerChatProps) => {
  const { i18n, t } = useTranslation('agents')
  const { token } = useAuthSession()
  const agentDesigner = useAgentDesignerAgent()
  const designer = identity ? identity.agent : agentDesigner
  const designerName = identity ? identity.name : agentDesigner ? agentDisplayName(agentDesigner, t) : t('designer.chat.name')
  const transcript = useAppendOnlyTranscriptKeys(messages)
  const visibleMessages = useMemo(() => messages.map((message, index) => ({
    message, index, key: transcript.keys[index]!,
  }))
    .filter(({ message }) => message.content.trim() !== ''), [messages, transcript.keys])
  const [voiceState, setVoiceState] = useState<VoiceDictationState>('idle')
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const composer = inputRef.current
    if (streaming || !composer) return
    // The rail can finish loading after the person has started editing the
    // agent. Neither mounting nor finishing a reply should blur that field.
    const page = composer.ownerDocument
    if (!page.activeElement || page.activeElement === page.body) composer.focus({ preventScroll: true })
  }, [streaming])

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!input.trim() || streaming || voiceDictationBlocksSubmit(voiceState)) return
    onSend(input)
    onInputChange('')
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSubmit(e)
    }
  }

  const insertTranscript = useCallback((transcript: string) => {
    const element = inputRef.current
    const start = element?.selectionStart ?? input.length
    const end = element?.selectionEnd ?? input.length
    const before = input.slice(0, start)
    const after = input.slice(end)
    const insertion = formatDictationInsertion(before, transcript, after)
    onInputChange(`${before}${insertion}${after}`)
    window.setTimeout(() => {
      element?.focus({ preventScroll: true })
      element?.setSelectionRange(start + insertion.length, start + insertion.length)
    }, 0)
  }, [input, onInputChange])

  return (
    <div className="flex h-full flex-col">
      {/* Header — the agent's own name and picture, resolved from the identity
          directory: this panel and the Agent Designer DM are one specialist. */}
      <div className="designer-chat-gutter flex items-center gap-2 border-b border-[color:var(--sep)] py-3">
        <AgentAvatar
          agent={designer}
          agentId={designer?.id ?? null}
          size="xs"
          token={token}
        />
        <span className="text-sm font-semibold text-[var(--tx)]">{designerName}</span>
        {streaming && <span className="streaming-dot" />}
        <div className="ml-auto flex items-center gap-1">
          {onContinueInChat ? (
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              disabled={continuingInChat || streaming}
              onClick={onContinueInChat}
              title={t('designer.chat.continueTitle', { name: designerName })}
              type="button"
            >
              {continuingInChat ? t('designer.chat.opening') : t('designer.chat.continue')}
            </button>
          ) : null}
          {onClose ? (
            <button
              aria-label={t('designer.chat.close', { name: designerName })}
              className="-mr-1 rounded p-1 text-[color:var(--tx3)] hover:bg-[color:var(--overlay-weak)] hover:text-[color:var(--tx)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]"
              onClick={onClose}
              type="button"
            >
              ×
            </button>
          ) : null}
        </div>
      </div>

      {/* Messages */}
      <div className="designer-chat-gutter flex-1 overflow-y-auto py-3" ref={scrollRef}>
        <div className="grid gap-3">
          <div
            className={[
              'mr-auto max-w-[90%] rounded-xl border border-[color:var(--sep)]',
              'bg-[color:var(--panel)] px-3 py-2 text-sm text-[color:var(--tx)]',
            ].join(' ')}
          >
            <div className="whitespace-pre-wrap">
              {/*
                Names the fields the assistant actually has tools for. It
                used to promise "anything on this form … and more" while
                having no way to set the model, so it announced a finished
                agent that could not be created.
              */}
              {pageContext
                ? [
                    t('designer.chat.pageIntro', pageContext),
                    pageContext.actions.length > 0
                      ? t('designer.chat.pageAction', { action: joinActions(pageContext.actions, i18n.language) })
                      : t('designer.chat.pageExplain'),
                  ].join('\n\n')
                : guidedCreation
                  ? [
                      t('designer.chat.guidedIntro'),
                      t('designer.chat.guidedDetails'),
                    ].join('\n\n')
                  : [
                      t('designer.chat.configureIntro'),
                      t('designer.chat.configureDetails'),
                    ].join('\n\n')}
            </div>
          </div>
          <VirtualTranscript items={visibleMessages} scopeKey={`${designer?.id ?? designerName}:${transcript.scope}`} gap={12}
            itemKey={(entry) => entry.key}
            renderItem={({ message: msg, index: i }) => (
              <div
                className={[
                  'max-w-[90%] rounded-xl px-3 py-2 text-sm',
                  msg.role === 'user'
                    ? 'designer-user-message ml-auto'
                    : [
                        'mr-auto border border-[color:var(--sep)]',
                        'bg-[color:var(--panel)] text-[color:var(--tx)]',
                      ].join(' '),
                ].join(' ')}
              >
                <div>
                  <MessageMarkdown allowRemoteImages={false} renderInlineText={(text) => text}
                    streaming={streaming && i === messages.length - 1 && msg.role === 'assistant'}>
                    {msg.content}
                  </MessageMarkdown>
                  {streaming &&
                    i === messages.length - 1 &&
                    msg.role === 'assistant' && <span className="streaming-dot" />}
                </div>
              </div>
            )}
            footer={thinking ? <ThinkingIndicator status={status} /> : undefined} />
        </div>

        {error?.code === 'CREDITS_EXHAUSTED' ? (
          <>
            <BillingRecoveryNotice />
            {guidedCreation && onConfigure ? (
              <button
                className="admin-button admin-button-secondary admin-button-compact mt-2"
                onClick={onConfigure}
                type="button"
              >
                {t('designer.configureManually')}
              </button>
            ) : null}
          </>
        ) : error ? (
          <Notice className="mt-2" radius="lg" size="sm" tone="danger">
            {identity?.errors?.failed ?? t('designer.chatFailed')}
            {guidedCreation && onConfigure ? (
              <button
                className="admin-button admin-button-secondary admin-button-compact ml-2"
                onClick={onConfigure}
                type="button"
              >
                {t('designer.configureManually')}
              </button>
            ) : null}
          </Notice>
        ) : null}
      </div>

      {/* Input */}
      <div className="designer-chat-gutter border-t border-[color:var(--sep)] py-3">
        <form className="flex gap-2" onSubmit={handleSubmit}>
          <textarea
            ref={inputRef}
            autoComplete="off"
            className="admin-input flex-1 resize-none min-h-[40px] max-h-[120px]"
            disabled={streaming}
            onKeyDown={handleKeyDown}
            onChange={(e) => onInputChange(e.target.value)}
            placeholder={identity?.placeholder ?? t('designer.chat.placeholder')}
            rows={1}
            value={input}
          />
          {streaming ? (
            <button
              className="admin-button admin-button-secondary flex-shrink-0"
              onClick={onStop}
              type="button"
            >
              {t('designer.chat.stop')}
            </button>
          ) : (
            <>
              <VoiceDictationControl
                onInsertTranscript={insertTranscript}
                onStateChange={setVoiceState}
              />
              <button
                className="admin-button admin-button-primary flex-shrink-0"
                disabled={!input.trim() || voiceDictationBlocksSubmit(voiceState)}
                type="submit"
              >
                {identity?.send ?? t('designer.chat.send')}
              </button>
            </>
          )}
        </form>
      </div>
    </div>
  )
}
