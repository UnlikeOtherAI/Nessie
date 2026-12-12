import { Suspense, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgentCard, useWaitingCard, type WaitingCardRef } from '../../../facades/agent-cards/hooks'
import { lazyDoorway } from '../../../hooks/lazy-doorway'
import { useOptionalAuthSession } from '../../../providers/AuthSessionProvider'
import { clientsQuestionCardLabels } from './clients-question-card'
import { CompactCardFallback } from './message-card-fallbacks'

const AgentCardMessage = lazyDoorway(() =>
  import('./AgentCardMessage').then((module) => module.AgentCardMessage))

type Props = {
  channelId: string
  threadId: string
  rootMessageId?: string
  onJump: (card: WaitingCardRef) => void
}

const actionClass = 'text-[var(--accent)] hover:underline focus-visible:underline pointer-coarse:min-h-11'

export const WaitingOnYou = (props: Props) => {
  const me = useOptionalAuthSession()?.me
  const { channelId, threadId, rootMessageId, onJump } = props
  const waiting = useWaitingCard(channelId, threadId, rootMessageId, me?.user.id, me?.context.teamId)
  const card = waiting.isSuccess && waiting.data.card
  return card ? <WaitingCardPrompt
    key={[me?.user.id, me?.context.teamId, channelId, threadId, rootMessageId, card.cardId].join('/')}
    card={card} onJump={onJump} /> : null
}

const WaitingCardPrompt = ({ card, onJump }: { card: WaitingCardRef; onJump: Props['onJump'] }) => {
  const { t } = useTranslation('channels')
  const [expanded, setExpanded] = useState(false)
  const presenter = useAgentCard(card.cardId)
  if (!presenter.isSuccess || presenter.data?.action !== 'respond') return null
  return (
    <section aria-label={t('waitingCard.label')} className="mx-5 mb-2 shrink-0">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
        <strong>{t('waitingCard.label')}</strong>
        <span className="min-w-0 truncate">{clientsQuestionCardLabels(presenter.data, t).title}</span>
        <button
          aria-expanded={expanded}
          className={actionClass}
          onClick={() => setExpanded(!expanded)}
          onFocus={AgentCardMessage.preload}
          onPointerEnter={AgentCardMessage.preload}
          type="button"
        >
          {t(expanded ? 'waitingCard.collapse' : 'waitingCard.answer')}
        </button>
        <button className={actionClass} onClick={() => { setExpanded(false); onJump(card) }} type="button">
          {t('waitingCard.jump')}
        </button>
      </div>
      {expanded ? (
        <div className="mt-2 max-h-[40dvh] overflow-y-auto">
          <Suspense fallback={<CompactCardFallback />}>
            <AgentCardMessage metadata={{ agentCard: { cardId: card.cardId, schemaVersion: 1 } }} />
          </Suspense>
        </div>
      ) : null}
    </section>
  )
}
