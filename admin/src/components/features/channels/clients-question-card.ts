import type { TFunction } from 'i18next'
import type { AgentCardPresenter } from '@nessie/schemas'

/** Translate only the server-owned labels; customer and colleague words remain exactly their own. */
export const clientsQuestionCardLabels = (card: AgentCardPresenter, t: TFunction<'channels'>): AgentCardPresenter => {
  if (!card.clientsQuestion) return card
  const label = (key: string) => t(`child.agentCard.customerQuestion.${key}`)
  return { ...card, title: label('title'), subtitle: label(card.status === 'resolved'
    ? card.clientsQuestionDelivery ? 'delivery.' + card.clientsQuestionDelivery : 'resuming' : 'subtitle'),
    blocks: card.blocks.map(block => {
      if (block.type === 'input' && block.key === 'answer') return { ...block, label: label('answer') }
      if (block.type === 'details') return { ...block, summary: label('customerMessage') }
      if (block.type === 'fields') return { ...block, items: block.items.map((item, index) => {
        const key = ['customer', 'receivedBy', 'subject'][index]
        return key ? { ...item, label: label(key) } : item
      }) }
      return block
    }),
    actions: card.actions.map(action => action.key === 'share_answer' ? { ...action, label: label('share') } : action),
    ...(card.resolution ? { resolution: { ...card.resolution, actionLabel: label('shared') } } : {}),
  }
}
