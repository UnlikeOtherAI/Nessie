import { agentMessageDisplayText } from '../../../i18n/agent-failure-notice'
import type { AgentMessage } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Card } from '../../shared/Card'
import { EmptyState } from '../../shared/EmptyState'

type AgentMessagePreviewProps = {
  messages: AgentMessage[]
}

const compactPreview = (value: string, maxLength = 180): string => {
  const normalized = value.replace(/\s+/g, ' ').trim()
  return normalized.length <= maxLength
    ? normalized
    : `${normalized.slice(0, maxLength - 1)}…`
}

export const AgentMessagePreview = ({ messages }: AgentMessagePreviewProps) => {
  const { t, i18n } = useTranslation('agents')
  return (
  <section className="grid gap-3">
    {messages.length === 0 ? (
      <EmptyState>{t('messages.empty')}</EmptyState>
    ) : (
      messages.map((message) => (
        <Card key={message.messageId}>
          <div
            className={[
              'flex items-center justify-between gap-3 text-xs uppercase',
              'tracking-[0.16em] text-[color:var(--tx3)]',
            ].join(' ')}
          >
            <span>{t(`messages.roles.${message.role}`)}</span>
            <span>{new Date(message.timestamp).toLocaleString(i18n.resolvedLanguage ?? i18n.language)}</span>
          </div>
          <div className="mt-3 text-sm leading-6 text-[color:var(--tx2)]">
            {compactPreview(agentMessageDisplayText({
              content: message.contentPreview, role: message.notice ? 'assistant' : message.role,
              ...(message.notice ? { metadata: { agentPresentationNotice: message.notice } } : {}),
            }))}
          </div>
        </Card>
      ))
    )}
  </section>
  )
}
