import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConnectedMailSource } from '@nessie/schemas'
import { focusComposerState } from '../../../facades/agents/conversations/conversation-intent'
import { conversationRequestRefused } from '../../../facades/agents/conversations/conversation-retry'
import { useStartAgentConversation } from '../../../facades/agents/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import {
  usePersonalAssistant,
  usePersonalAssistantBootstrap,
} from '../../../facades/personal-assistant/hooks'
import { conversationPath } from '../../../lib/conversation-path'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { HelpRail, HelpRailSection } from '../../shared/HelpRail'
import { MailAiAppsDoorway } from '../paired-agents/MailAiAppsDoorway'

type MailHelpRailContext = {
  accountId?: string
  accountLabel?: string
  folder?: string
  isAllInboxes: boolean
  source?: ConnectedMailSource
  subject?: string
  threadId?: string
}

const MailAgentAssistantPanel = ({ context }: { context: MailHelpRailContext }) => {
  const { t } = useTranslation('mailConnections')
  const openRoute = useOpenRoute()
  const paQuery = usePersonalAssistant()
  const bootstrap = usePersonalAssistantBootstrap()
  const startConversation = useStartAgentConversation()
  const attempt = useRef<{ channelId: string; message: string; clientMessageId: string } | null>(null)
  const [question, setQuestion] = useState('')
  const [error, setError] = useState<string | null>(null)

  const starters = [
    t('help.starters.summarise'),
    t('help.starters.draftReply'),
    t('help.starters.actionItems'),
    t('help.starters.checkCalendar'),
  ]

  const contextSummary = context.isAllInboxes
    ? t('inbox.allInboxes')
    : `${context.accountLabel ?? context.accountId ?? ''} (${context.source ?? ''} · ${context.folder ?? 'INBOX'})`

  const busy = bootstrap.isPending || startConversation.isPending

  const launchAssistant = async (promptText: string) => {
    if (busy) return
    setError(null)
    const composed = context.threadId
      ? `${promptText}\n\n[${contextSummary} · ${context.subject || context.threadId}]`
      : `${promptText}\n\n[${contextSummary}]`
    let sending = false
    try {
      const pa = paQuery.data?.agent && paQuery.data.channel
        ? paQuery.data
        : await bootstrap.mutateAsync()
      if (!pa.agent || !pa.channel) {
        setError(t('help.assistantFailed'))
        return
      }
      if (attempt.current?.channelId !== pa.channel.id || attempt.current.message !== composed) {
        attempt.current = { channelId: pa.channel.id, clientMessageId: crypto.randomUUID(), message: composed }
      }
      sending = true
      const started = await startConversation.mutateAsync({ agentId: pa.agent.id, ...attempt.current })
      attempt.current = null
      void openRoute(conversationPath(started.conversation), { state: focusComposerState() })
    } catch (err) {
      if (sending && conversationRequestRefused(err)) attempt.current = null
      setError(formErrorMessage(err, t('help.assistantFailed')))
    }
  }

  return (
    <div className="grid gap-3 text-sm">
      <div className="rounded-lg border border-[color:var(--sep)] bg-[color:var(--main)] p-2.5 text-xs">
        <p className="font-semibold text-[color:var(--tx)]">{contextSummary}</p>
        {context.subject ? (
          <p className="mt-0.5 truncate text-[color:var(--tx2)]">{context.subject}</p>
        ) : null}
      </div>

      <div className="grid gap-1.5">
        <p className="text-xs font-medium text-[color:var(--tx3)]">{t('help.startersLabel')}</p>
        <div className="flex flex-wrap gap-1.5">
          {starters.map((starter) => (
            <button
              className="admin-button admin-button-secondary admin-button-compact text-xs"
              disabled={busy}
              key={starter}
              onClick={() => void launchAssistant(starter)}
              type="button"
            >
              {starter}
            </button>
          ))}
        </div>
      </div>

      <form
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          const trimmed = question.trim()
          if (!trimmed) return
          void launchAssistant(trimmed)
        }}
      >
        <textarea
          aria-label={t('help.askPlaceholder')}
          className="admin-input min-h-[4.5rem] resize-y text-xs"
          onChange={(event) => setQuestion(event.target.value)}
          placeholder={t('help.askPlaceholder')}
          value={question}
        />
        <button
          className="admin-button admin-button-primary admin-button-compact text-xs"
          disabled={busy || !question.trim()}
          type="submit"
        >
          {busy ? t('help.openingAssistant') : t('help.askAgent')}
        </button>
      </form>

      {error ? <p className="text-xs text-[color:var(--danger-text)]">{error}</p> : null}
    </div>
  )
}

export const ConnectedMailHelpRail = ({
  context,
  onClose,
}: {
  context: MailHelpRailContext
  onClose: () => void
}) => {
  const { t } = useTranslation('mailConnections')
  const shortcuts: Array<[string, string]> = [
    ['j / k', t('help.shortcuts.navigate')],
    ['e', t('help.shortcuts.archive')],
    ['#', t('help.shortcuts.trash')],
    ['s', t('help.shortcuts.flag')],
    ['u', t('help.shortcuts.toggleUnread')],
    ['r / a / f', t('help.shortcuts.replyForward')],
    ['c', t('help.shortcuts.compose')],
    ['/', t('help.shortcuts.search')],
    ['Cmd/Ctrl+Enter', t('help.shortcuts.send')],
  ]

  return (
    <HelpRail
      assistant={{
        content: <MailAgentAssistantPanel context={context} />,
        label: t('help.askAgent'),
      }}
      id="connected-mail-help"
      onClose={onClose}
    >
      <HelpRailSection title={t('help.overviewTitle')}>
        <p className="text-sm text-[color:var(--tx2)]">{t('help.overviewBody')}</p>
      </HelpRailSection>
      <HelpRailSection title={t('help.shortcutsTitle')}>
        <dl className="grid gap-1.5 text-xs">
          {shortcuts.map(([keyCombo, description]) => (
            <div className="flex items-center justify-between gap-2" key={keyCombo}>
              <dt className="rounded border border-[color:var(--sep)] bg-[color:var(--main)] px-1.5 py-0.5 font-mono text-[11px] text-[color:var(--tx)]">
                {keyCombo}
              </dt>
              <dd className="text-right text-[color:var(--tx2)]">{description}</dd>
            </div>
          ))}
        </dl>
      </HelpRailSection>
      <HelpRailSection title={t('mail.aiApps')}>
        <MailAiAppsDoorway kind="mailbox" />
      </HelpRailSection>
    </HelpRail>
  )
}
