import {
  AgentCardMessageMetadataSchema,
  BROWSER_VIEWPORT_PRESETS,
  type AgentCardExecutorReview,
  type AgentCardPresenter,
} from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useNavigate, useParams } from 'react-router-dom'

import { useViewport, type ViewportSnapshot } from '../../../hooks/useViewport'
import {
  useAgentCard,
  useRefreshAgentCard,
  useRespondToAgentCard,
} from '../../../facades/agent-cards/hooks'
import {
  useActivatePersonalBrowserAccessGrant,
  useRevokePersonalBrowserAccessGrant,
} from '../../../facades/browser-cloud/hooks'
import { FormError } from '../../shared/FormActions'
import { AppIcon } from '../apps/AppIcon'
import { ExecutorAccessChangeDialog, ExecutorPromotionDialog } from '../executors/ExecutorReviewDialogs'
import { Pill, type PillTone } from '../../primitives/Pill'
import { AgentCardBlocks, AgentCardProse, type AgentCardFieldValue } from './AgentCardBlocks'
import { ChatCardShell } from './ChatCardShell'

const statusKey: Record<AgentCardPresenter['status'], string> = {
  cancelled: 'child.agentCard.cancelled',
  expired: 'child.agentCard.expired',
  open: 'child.agentCard.waiting',
  resolved: 'child.agentCard.answered',
}

const statusTone: Record<AgentCardPresenter['status'], PillTone> = {
  cancelled: 'muted',
  expired: 'muted',
  open: 'accent',
  resolved: 'success',
}

const actionClass = (style: 'primary' | 'secondary' | 'danger'): string =>
  [
    'inline-flex h-8 items-center justify-center rounded-md px-3 text-xs font-semibold',
    'disabled:cursor-not-allowed disabled:opacity-50',
    style === 'primary'
      ? 'bg-[var(--accent)] text-[var(--on-accent)]'
      : style === 'danger'
        ? 'bg-[var(--danger)] text-[var(--on-accent)]'
        : 'border border-[color:var(--sep)] bg-[var(--overlay-weak)] text-[color:var(--tx2)]',
  ].join(' ')

const seedValues = (card: AgentCardPresenter): Record<string, AgentCardFieldValue> => {
  const seeded: Record<string, AgentCardFieldValue> = {}
  for (const block of card.blocks) {
    if (block.type === 'input' && block.default !== undefined) {
      seeded[block.key] = block.default
    }
  }
  return seeded
}

const personalBrowserViewport = (viewport: ViewportSnapshot): { height: number; width: number } => {
  const preset = viewport.atLeast.lg ? 'laptop' : viewport.atLeast.md ? 'tablet' : 'phone'
  return BROWSER_VIEWPORT_PRESETS.find((option) => option.id === preset)!.viewport
}

const destinationWithCard = (href: string, cardId: string): string => {
  const destination = new URL(href, 'https://nessie.invalid')
  destination.searchParams.set('agentCard', cardId)
  return `${destination.pathname}${destination.search}${destination.hash}`
}

/**
 * An agent chat card. Its message metadata holds only a card id; every fact
 * rendered here — including whether this viewer may press anything — comes
 * from the authenticated, viewer-scoped presenter.
 *
 * Design: docs/plans/2026-09-01-agent-chat-cards.md
 */
export const AgentCardMessage = ({
  metadata,
}: {
  metadata: Record<string, unknown> | undefined
}) => {
  const { t, i18n } = useTranslation('channels')
  const parsed = AgentCardMessageMetadataSchema.safeParse(metadata)
  const cardId = parsed.success ? parsed.data.agentCard.cardId : undefined
  const { channelId } = useParams<{ channelId?: string }>()
  const viewport = useViewport()
  const navigate = useNavigate()
  const query = useAgentCard(cardId)
  const respond = useRespondToAgentCard()
  const refreshCard = useRefreshAgentCard()
  const activateBrowser = useActivatePersonalBrowserAccessGrant()
  const revokeBrowser = useRevokePersonalBrowserAccessGrant()

  const [values, setValues] = useState<Record<string, AgentCardFieldValue> | null>(null)
  const [submissionError, setSubmissionError] = useState<string | null>(null)
  const [temporarySessionId, setTemporarySessionId] = useState<string | null>(null)
  const [loginCancelled, setLoginCancelled] = useState(false)
  // Secrets live only here, are never seeded from the server, and are dropped
  // the moment the press succeeds.
  const [secrets, setSecrets] = useState<Record<string, string>>({})
  // An executor review card's press answers with a confirmation token minted
  // for this person. It opens the one review dialog the Computers page uses,
  // right here, and lives only in this state: never an address, never the
  // query cache, gone when the review closes. The card stays open while the
  // change is pending, so closing the review without confirming — or losing
  // this state to a reload or another device — only means pressing again.
  const [executorReview, setExecutorReview] = useState<AgentCardExecutorReview | null>(null)

  if (!cardId) return null
  const card = query.data
  if (!card) return null

  // A settled card shows what the server recorded, never leftover local form
  // state — the two are different facts and only one of them is the answer.
  const effectiveValues =
    card.status === 'open' ? values ?? seedValues(card) : card.resolution?.values ?? {}
  const canRespond = card.action === 'respond'

  const press = (actionKey: string, submits: boolean, collectsValues?: boolean, href?: string) => {
    setSubmissionError(null)
    respond.mutate(
      {
        actionKey,
        cardId: card.cardId,
        threadId: card.threadId,
        ...(submits || collectsValues
          ? { secrets: collectsValues ? {} : secrets, values: effectiveValues }
          : {}),
        ...(card.browserLogin && actionKey === 'done' && temporarySessionId
          ? { handoverSessionId: temporarySessionId }
          : {}),
      },
      {
        // Keep the API-authored refusal by the still-open form. A toast leaves
        // before a person can correct a masked field and offers no context.
        onError: (error) => {
          setSubmissionError(formErrorMessage(error, t('child.agentCard.actionError')))
        },
        onSuccess: (result) => {
          setSecrets({})
          setSubmissionError(null)
          if (result.status === 'open') setExecutorReview(result.executorReview)
          if (href) {
            navigate(destinationWithCard(href, card.cardId), {
              state: { agentCardFormValues: effectiveValues, agentCardId: card.cardId },
            })
          }
        },
      },
    )
  }

  const startPrivateBrowser = () => {
    if (!card.browserLogin) return
    setSubmissionError(null)
    activateBrowser.mutate({
      grantId: card.browserLogin.grantId,
      viewport: personalBrowserViewport(viewport),
    }, {
      onError: (error: Error) => setSubmissionError(formErrorMessage(error, t('child.agentCard.browserAccessError'))),
      onSuccess: (result) => {
        setTemporarySessionId(result.sessionId)
        if (channelId) navigate(`/channels/${channelId}/tools/browser?threadId=${encodeURIComponent(card.threadId)}`)
      },
    })
  }
  const cancelPrivateBrowser = () => {
    if (!card.browserLogin) return
    revokeBrowser.mutate(card.browserLogin.grantId, {
      onError: (error: Error) => setSubmissionError(formErrorMessage(error, t('child.agentCard.browserAccessError'))),
      onSuccess: () => {
        setLoginCancelled(true)
        setTemporarySessionId(null)
      },
    })
  }

  return (
    <ChatCardShell className="agent-card-message" testId="agent-card">
      {/* The agent's own words ride inside the card rather than arriving as a
          separate message before it, so a person reads the sentence and the
          buttons that answer it as one thing. */}
      {card.message ? (
        <AgentCardProse className="agent-card-prose" markdown={card.message} />
      ) : null}
      <header className="agent-card-header">
        {card.service ? (
          <AppIcon
            displayName={card.service.label}
            iconUrl={card.service.iconUrl}
            size="badge"
          />
        ) : null}
        <div className="min-w-0 flex-1">
          <div className="agent-card-title-row">
            <h3 className="agent-card-title">
              {card.title}
            </h3>
            <Pill size="sm" tone={statusTone[card.status]}>
              {t(statusKey[card.status])}
            </Pill>
          </div>
          {card.subtitle ? (
            <p className="agent-card-subtitle">{card.subtitle}</p>
          ) : null}
        </div>
      </header>

      <div className="agent-card-body">
        <AgentCardBlocks
          blocks={card.blocks}
          disabled={!canRespond || respond.isPending}
          providedSecretKeys={Object.keys(card.resolution?.secrets ?? {})}
          settled={card.status !== 'open'}
          onSecretChange={(key, value) =>
            {
              setSubmissionError(null)
              setSecrets((current) => ({ ...current, [key]: value }))
            }
          }
          onValueChange={(key, value) =>
            {
              setSubmissionError(null)
              setValues((current) => ({ ...(current ?? seedValues(card)), [key]: value }))
            }
          }
          secrets={secrets}
          values={effectiveValues}
        />
      </div>

      {card.browserLogin ? (
        <div className="agent-card-notice">
          <p>{t('child.agentCard.privateAccessTitle')}</p>
          <p>{t('child.agentCard.privateAccessExpires', { time: new Date(card.browserLogin.expiresAt).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' }) })}</p>
          <p>{t('child.agentCard.allowedOrigins', { origins: card.browserLogin.origins.join(', ') })}</p>
          <p>{t('child.agentCard.privateBrowserNotice')}</p>
        </div>
      ) : null}

      <FormError className="agent-card-error">{submissionError}</FormError>

      <footer className="agent-card-footer">
        {card.status === 'open' ? (
          canRespond ? (
            <>
              {card.browserLogin && !temporarySessionId && !loginCancelled ? (
                <button
                  className={actionClass('primary')}
                  disabled={activateBrowser.isPending || revokeBrowser.isPending || respond.isPending}
                  onClick={startPrivateBrowser}
                  type="button"
                >
                  {t(activateBrowser.isPending ? 'child.agentCard.startingPrivateBrowser' : 'child.agentCard.startPrivateBrowser')}
                </button>
              ) : null}
              {card.browserLogin && temporarySessionId ? (
                <button
                  className={actionClass('secondary')}
                  disabled={revokeBrowser.isPending || respond.isPending}
                  onClick={cancelPrivateBrowser}
                  type="button"
                >
                  {t(revokeBrowser.isPending ? 'child.agentCard.cancelling' : 'child.agentCard.cancelPrivateAccess')}
                </button>
              ) : null}
              {loginCancelled ? <span className="text-xs text-[color:var(--tx2)]">{t('child.agentCard.privateAccessCancelled')}</span> : null}
              {card.actions.map((action) => (
              <button
                className={actionClass(action.style)}
                data-testid={`agent-card-action-${action.key}`}
                disabled={respond.isPending || (card.browserLogin !== null
                  && action.key === 'done' && !temporarySessionId)}
                key={action.key}
                onClick={(event) => {
                  event.stopPropagation()
                  press(action.key, action.submits, action.collectsValues, action.href)
                }}
                type="button"
              >
                {action.label}
              </button>
              ))}
            </>
          ) : (
            <span className="text-xs text-[color:var(--tx2)]">
              {card.waitingFor.length > 0
                ? t('child.agentCard.waitingFor', { names: card.waitingFor.join(', ') })
                : t('child.agentCard.waitingForAnswer')}
            </span>
          )
        ) : card.resolution ? (
          // Who and when. The submitted values render in the body above, so
          // repeating them here would say everything twice.
          <span className="text-xs text-[color:var(--tx2)]">
            {card.resolution.byName
              ? t('child.agentCard.actionBy', { action: card.resolution.actionLabel, name: card.resolution.byName })
              : card.resolution.actionLabel}
            {` · ${new Date(card.resolution.at).toLocaleTimeString(i18n.resolvedLanguage ?? 'en-GB', {
              hour: '2-digit',
              minute: '2-digit',
            })}`}
          </span>
        ) : (
          <span className="text-xs text-[color:var(--tx2)]">
            {t(statusKey[card.status])}
          </span>
        )}
      </footer>
      {executorReview ? (
        // The dialog portals out of the card, but React still bubbles its
        // clicks through here, and the whole card is a click target for the
        // thread. Closing it re-reads the card: a confirm or a reject closed
        // it on the server, which no press told this query about.
        <div onClick={(event) => event.stopPropagation()}>
          {'accessChangeId' in executorReview ? (
            <ExecutorAccessChangeDialog
              accessChangeId={executorReview.accessChangeId}
              confirmationToken={executorReview.confirmationToken}
              onClose={() => {
                setExecutorReview(null)
                refreshCard(card.cardId)
              }}
              open
            />
          ) : (
            <ExecutorPromotionDialog
              confirmationToken={executorReview.confirmationToken}
              onClose={() => {
                setExecutorReview(null)
                refreshCard(card.cardId)
              }}
              open
              promotionId={executorReview.promotionId}
            />
          )}
        </div>
      ) : null}
    </ChatCardShell>
  )
}
