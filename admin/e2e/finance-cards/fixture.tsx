import { initializeLocalization } from '../../src/i18n/i18n'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { AgentCardPresenterSchema, type AgentCardPresenter } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'

import { BrowserHandoffBar, useBrowserHandoff } from '../../src/components/features/browser-cloud/BrowserHandoffBar'
import { AgentCardMessage } from '../../src/components/features/channels/AgentCardMessage'
import { TodoProgressCardView } from '../../src/components/features/channels/TodoProgressCard'
import '../../src/styles.css'
import { cards, completedTodo, HANDOFF, handoffCards, permissionReviewCard, portraitCards, runningTodo } from './cards'

/**
 * The finance agent's chat surfaces, drawn by the product's own components
 * over a stubbed client (docs/plans/2026-10-05-finance-agent/ui.md).
 *
 * The stub answers `GET /api/v1/agents/agent-cards/:id` from a map and records every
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
    /** Every other POST the page makes: the browser resume a hand-off starts. */
    __financeCalls: string[]
  }
}
window.__financePosts = []
window.__financeCalls = []

const served = new Map<string, AgentCardPresenter>(
  [...Object.values(cards), ...Object.values(handoffCards), ...Object.values(portraitCards), permissionReviewCard]
    .map((card) => [card.cardId, card]),
)

const params = new URLSearchParams(location.search)
const delivery = params.get('delivery')
const finishPortrait = params.get('portraitOutcome') === 'failed' ? 'failed' : 'saved'
if (delivery) served.set(cards.customerQuestion.cardId, AgentCardPresenterSchema.parse({
  ...cards.customerQuestion, clientsQuestionDelivery: delivery, status: 'resolved', action: 'none',
  resolution: { actionKey: 'share_answer', actionLabel: 'Share answer', at: '2026-10-14T15:03:00Z',
    byName: 'Ondrej Rafaj', byUserId: '66666666-6666-4666-8666-666666666666',
    values: { answer: 'PK0426' }, secrets: {} },
}))

const client = {
  delete: async () => ({ ok: true }),
  get: async (path: string) => {
    const match = /^\/api\/v1\/agents\/agent-cards\/([^/]+)$/.exec(path)
    return (match ? served.get(match[1] ?? '') : undefined) ?? null
  },
  patch: async () => ({ ok: true }),
  post: async (path: string, body: PressBody) => {
    const match = /^\/api\/v1\/agents\/agent-cards\/([^/]+)\/respond$/.exec(path)
    if (!match) {
      window.__financeCalls.push(path)
      return { restoredTabs: 3, sessionId: '99999999-9999-4999-8999-000000000001' }
    }
    const cardId = match[1] ?? ''
    const card = served.get(cardId)
    if (!card) throw new ApiClientError('Not found', 'NOT_FOUND', 404)
    window.__financePosts.push({ body, cardId })
    if (cardId === handoffCards.signInRefused.cardId) {
      throw new ApiClientError('No sign-in yet', 'BROWSER_SIGN_IN_MISSING', 409)
    }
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
      ...(card.portrait ? { portrait: { ...card.portrait, outcome: body.actionKey === 'default' ? 'default' : 'pending' } } : {}),
      resolution: {
        actionKey: body.actionKey,
        actionLabel: card.actions.find((action) => action.key === body.actionKey)?.label ?? body.actionKey,
        at: '2026-10-05T13:02:00.000Z',
        byName: 'Ondrej Rafaj',
        byUserId: '66666666-6666-4666-8666-666666666666',
        ownAnswers: body.ownAnswers ?? {},
        // What the server keeps of a secret: that it was provided.
        secrets: Object.fromEntries(Object.keys(body.secrets ?? {}).map((key) => [key, 'provided' as const])),
        values: body.values ?? {},
      },
      status: 'resolved',
    })
    if (card.portrait && body.actionKey === 'generate') {
      window.setTimeout(() => {
        const confirmed = served.get(cardId)
        if (confirmed?.portrait) {
          served.set(cardId, { ...confirmed, portrait: { ...confirmed.portrait, outcome: finishPortrait } })
        }
      }, 500)
    }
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

/** Where the router is, so the runner can read a doorway's destination. */
const WhereAmI = () => {
  const location = useLocation()
  return <output data-testid="location" style={{ fontSize: '11px', opacity: 0.6 }}>{location.pathname}{location.search}</output>
}

/**
 * The Browser tool's side of a hand-off, as `AgentScreenPanel` uses it: the
 * hook reads the card from the address, brings the agent's browser back once,
 * and lets go of the address when the card closes.
 */
const HandoffHost = () => {
  const [sessionId, setSessionId] = useState<string | null>(null)
  const handoff = useBrowserHandoff({
    agentId: HANDOFF.agentId, onResumed: setSessionId, sessionId, threadId: HANDOFF.threadId,
  })
  return (
    <div data-testid="handoff-host">
      {handoff ? <BrowserHandoffBar handoff={handoff} /> : null}
      <output data-testid="handoff-session" style={{ fontSize: '11px', opacity: 0.6 }}>{sessionId ?? 'no browser'}</output>
      <button
        data-testid="handoff-close-card"
        onClick={() => {
          // The hand-back, as the server settles it: the card is resolved.
          served.set(handoffCards.handoffBar.cardId, { ...handoffCards.handoffBar, action: 'none', status: 'resolved' })
          void queryClient.invalidateQueries()
        }}
        type="button"
      >
        settle the card
      </button>
    </div>
  )
}

if (new URLSearchParams(location.search).get('scenario') === 'conversation-ui') {
  const { mountConversationUi } = await import('./conversation-ui')
  mountConversationUi()
} else createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <ApiClientProvider client={client}>
      <MemoryRouter
        initialEntries={[`/channels/${HANDOFF.channelId}/tools/browser?handoff=${handoffCards.handoffBar.cardId}`]}
      >
        <div style={{ background: 'var(--bg)', minHeight: '100vh', padding: '16px' }}>
          <div style={{ display: 'grid', gap: '20px', maxWidth: '520px' }}>
            <WhereAmI />
            {new URLSearchParams(location.search).get('scenario') === 'permission-review' ? (
              <Case card={permissionReviewCard} name="permission-review" />
            ) : params.get('scenario') === 'portrait' ? (
              <Case card={portraitCards.portrait} name="portrait" />
            ) : new URLSearchParams(location.search).get('scenario') === 'clients-question' ? (
              <Case card={cards.customerQuestion} name="customer-question" />
            ) : <>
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
            <Case card={handoffCards.signInWaiting} name="sign-in-waiting" />
            <Case card={handoffCards.signInReady} name="sign-in-ready" />
            <Case card={handoffCards.signInTeam} name="sign-in-team" />
            <Case card={handoffCards.signInRefused} name="sign-in-refused" />
            <Case card={handoffCards.signInDone} name="sign-in-done" />
            <Case card={handoffCards.securePage} name="secure-page" />
            <Case card={handoffCards.secureStore} name="secure-store" />
            <HandoffHost />
            <div data-testid="todo-running">
              <TodoProgressCardView todo={runningTodo} todoId={runningTodo.id} unavailable={false} />
            </div>
            <div data-testid="todo-completed">
              <TodoProgressCardView todo={completedTodo} todoId={completedTodo.id} unavailable={false} />
            </div>
            </>}
          </div>
        </div>
      </MemoryRouter>
    </ApiClientProvider>
  </QueryClientProvider>,
)
