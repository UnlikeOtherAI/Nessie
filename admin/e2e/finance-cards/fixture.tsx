import { initializeLocalization } from '../../src/i18n/i18n'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { AgentCardPresenter } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

import { AgentCardMessage } from '../../src/components/features/channels/AgentCardMessage'
import { TodoProgressCardView } from '../../src/components/features/channels/TodoProgressCard'
import '../../src/styles.css'
import { cards, completedTodo, runningTodo } from './cards'

/**
 * The finance agent's chat surfaces, drawn by the product's own components
 * over a stubbed client (docs/plans/2026-10-05-finance-agent/ui.md).
 *
 * The stub answers `GET /api/agent-cards/:id` from a map and records every
 * press on `window.__financePosts`, so the runner can assert the body a card
 * posts as well as what it draws.
 */

type PressBody = {
  actionKey: string
  ownAnswers?: Record<string, string>
  secrets?: Record<string, string>
  values?: Record<string, string | number | boolean | string[]>
}

declare global {
  interface Window {
    __financePosts: Array<{ body: PressBody; cardId: string }>
  }
}
window.__financePosts = []

const served = new Map<string, AgentCardPresenter>(
  Object.values(cards).map((card) => [card.cardId, card]),
)

const client = {
  delete: async () => ({ ok: true }),
  get: async (path: string) => {
    const match = /^\/api\/agent-cards\/([^/]+)$/.exec(path)
    return (match ? served.get(match[1] ?? '') : undefined) ?? null
  },
  patch: async () => ({ ok: true }),
  post: async (path: string, body: PressBody) => {
    const match = /^\/api\/agent-cards\/([^/]+)\/respond$/.exec(path)
    const cardId = match?.[1] ?? ''
    const card = served.get(cardId)
    if (!card) throw new ApiClientError('Not found', 'NOT_FOUND', 404)
    window.__financePosts.push({ body, cardId })
    if (cardId === cards.refused.cardId) {
      throw new ApiClientError(
        'Choose an answer for "How should I treat purchases from Screwfix?".',
        'CARD_INVALID_VALUES',
        422,
      )
    }
    served.set(cardId, {
      ...card,
      action: 'none',
      resolution: {
        actionKey: body.actionKey,
        actionLabel: card.actions.find((action) => action.key === body.actionKey)?.label ?? body.actionKey,
        at: '2026-10-05T13:02:00.000Z',
        byName: 'Ondrej Rafaj',
        byUserId: '66666666-6666-4666-8666-666666666666',
        ownAnswers: body.ownAnswers ?? {},
        secrets: {},
        values: body.values ?? {},
      },
      status: 'resolved',
    })
    return { cardId, responseMessageId: 'message-1', status: 'resolved' }
  },
  put: async () => ({ ok: true }),
} as unknown as ApiClient

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

await initializeLocalization()

const Case = ({ card, name }: { card: AgentCardPresenter; name: string }) => (
  <div data-testid={name}>
    <AgentCardMessage metadata={{ agentCard: { cardId: card.cardId, schemaVersion: 1 } }} />
  </div>
)

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <ApiClientProvider client={client}>
      <MemoryRouter initialEntries={['/channels/cfo']}>
        <div style={{ background: 'var(--bg)', minHeight: '100vh', padding: '16px' }}>
          <div style={{ display: 'grid', gap: '20px', maxWidth: '520px' }}>
            <Case card={cards.quickChips} name="quick-chips" />
            <Case card={cards.quickRows} name="quick-rows" />
            <Case card={cards.formMultiple} name="form-multiple" />
            <Case card={cards.formMixed} name="form-mixed" />
            <Case card={cards.noOwnAnswer} name="no-own-answer" />
            <Case card={cards.refused} name="refused" />
            <Case card={cards.notRespondent} name="not-respondent" />
            <Case card={cards.answeredPress} name="answered-press" />
            <Case card={cards.answeredChat} name="answered-chat" />
            <Case card={cards.closedChat} name="closed-chat" />
            <Case card={cards.expired} name="expired" />
            <div data-testid="todo-running">
              <TodoProgressCardView todo={runningTodo} todoId={runningTodo.id} unavailable={false} />
            </div>
            <div data-testid="todo-completed">
              <TodoProgressCardView todo={completedTodo} todoId={completedTodo.id} unavailable={false} />
            </div>
          </div>
        </div>
      </MemoryRouter>
    </ApiClientProvider>
  </QueryClientProvider>,
)
