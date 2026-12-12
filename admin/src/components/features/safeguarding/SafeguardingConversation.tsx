import { useTranslation } from 'react-i18next'

import { useSafeguardingConversation } from '../../../facades/safeguarding/hooks'
import { Pill } from '../../primitives/Pill'
import { QueryState } from '../../shared/QueryState'
import { caseDate } from './safeguarding-view'

/**
 * The case's conversation, read-only and word for word, oldest first. Who said
 * each message is "the member", an agent by its name, or another person: a
 * reviewer is outside the member's organisation and sees nobody's identity. A
 * message somebody removed is still shown, and says so.
 */
export const SafeguardingConversation = ({ caseId }: { caseId: string }) => {
  const { t, i18n } = useTranslation('safeguarding')
  const query = useSafeguardingConversation(caseId, true)
  const items = query.data?.items ?? []
  return (
    <QueryState
      emptyLabel={t('conversation.empty')}
      errorLabel={t('loadFailed')}
      isEmpty={query.isSuccess && items.length === 0}
      loadingLabel={t('loading')}
      query={query}
    >
      {() => (
        <div className="grid gap-3" data-testid="safeguarding-conversation">
          {query.data?.truncated ? (
            <p className="text-xs text-[color:var(--tx3)]">{t('conversation.truncated')}</p>
          ) : null}
          <ol className="grid gap-3">
            {items.map((message) => {
              const member = message.speaker.kind === 'member'
              const speaker = message.speaker.kind === 'agent'
                ? message.speaker.name || t('conversation.agent')
                : member ? t('conversation.member') : t('conversation.otherPerson')
              return (
                <li
                  className={[
                    'rounded-lg border px-3 py-2',
                    member
                      ? 'border-[color:var(--line)] bg-[color:var(--accent-soft)]'
                      : 'border-[color:var(--line)] bg-[color:var(--panel)]',
                  ].join(' ')}
                  data-speaker={message.speaker.kind}
                  data-testid="safeguarding-message"
                  key={message.id}
                >
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[color:var(--tx3)]">
                    <span className="font-medium text-[color:var(--tx2)]">{speaker}</span>
                    <span>{caseDate(message.createdAt, i18n.language)}</span>
                    {message.deleted ? <Pill size="sm" tone="outline">{t('conversation.removed')}</Pill> : null}
                  </div>
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm text-[color:var(--tx)]">{message.content}</p>
                </li>
              )
            })}
          </ol>
        </div>
      )}
    </QueryState>
  )
}
