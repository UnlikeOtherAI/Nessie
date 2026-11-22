import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTranscriptRowRetention } from '../../primitives/transcript-row-state'
import {
  AgentCardMessageMetadataSchema,
  findQuickAnswerChoice,
  type AgentCardExecutorReview,
  type AgentCardPresenter,
} from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'


import {
  useAgentCard,
  useRefreshAgentCard,
  useRespondToAgentCard,
} from '../../../facades/agent-cards/hooks'
import { useOpenDm } from '../../../facades/channels/hooks'
import { useOptionalAuthSession } from '../../../providers/AuthSessionProvider'
import { FormError } from '../../shared/FormActions'
import { AppIcon } from '../apps/AppIcon'
import { ExecutorAccessChangeDialog, ExecutorPromotionDialog } from '../executors/ExecutorReviewDialogs'
import { Pill, type PillTone } from '../../primitives/Pill'
import {
  AgentCardBlocks,
  AgentCardProse,
  choiceAnswerOf,
  type AgentCardFieldValue,
} from './AgentCardBlocks'
import { hasChoiceAnswer, type AgentCardChoiceAnswer, type AgentCardChoiceBlock } from './AgentCardChoice'
import { AgentCardSignIn, signInDoorwayHere, signInPill, signInState } from './AgentCardSignIn'
import { useFeedConversation } from './feed-conversation'
import { ChatCardShell } from '../../shared/ChatCardShell'
import { missingAgentCardFields, refusedAgentCardFields } from './agent-card-field-validation'
import { clientsQuestionCardLabels } from './clients-question-card'
import { visibleAgentCardMailFields } from './agent-card-mail-fields'
import { portraitCardActiveValues } from './AgentCardPortrait'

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

const CARD_REFUSALS: Record<string, string> = {
  BROWSER_SIGN_IN_MISSING: 'child.agentCard.signInMissing',
  BROWSER_SIGN_IN_STILL_OPEN: 'child.agentCard.signInStillOpen',
  CLIENTS_QUESTION_UNAVAILABLE: 'child.agentCard.customerQuestion.unavailable',
}

/**
 * A card answered in words rather than by a press: the pill says so, because
 * "Answered" beside no values and "Cancelled" beside a reply would both mislead.
 */
const chatAnswerKey = (status: AgentCardPresenter['status']): string =>
  status === 'resolved' ? 'child.agentCard.answeredInChat' : 'child.agentCard.closedInChat'

/** A single choice sends its option value; a multiple choice sends them all. */
const choiceValue = (block: AgentCardChoiceBlock, answer: AgentCardChoiceAnswer): AgentCardFieldValue | undefined =>
  block.mode === 'multiple' ? answer.values : answer.values[0]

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
  const { t: commonT } = useTranslation('common')
  const openPostedRun = useFeedConversation()?.openPostedRun
  const bodyRef = useRef<HTMLDivElement>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const parsed = AgentCardMessageMetadataSchema.safeParse(metadata)
  const cardId = parsed.success ? parsed.data.agentCard.cardId : undefined
  const navigate = useOpenRoute()
  const me = useOptionalAuthSession()?.me ?? null
  const query = useAgentCard(cardId)
  const respond = useRespondToAgentCard()
  const refreshCard = useRefreshAgentCard()
  const openDm = useOpenDm()

  const [values, setValues] = useState<Record<string, AgentCardFieldValue> | null>(null)
  // A choice's own answer, by key. Kept apart from `values` all the way to the
  // server, so typed words are never taken for an option's value.
  const [ownAnswers, setOwnAnswers] = useState<Record<string, string>>({})
  const [submissionError, setSubmissionError] = useState<string | null>(null)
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

  useTranscriptRowRetention(query.data?.status === 'open' && (values !== null
    || Object.keys(ownAnswers).length > 0 || Object.keys(secrets).length > 0 || respond.isPending))

  if (!cardId) return null
  const card = query.data ? clientsQuestionCardLabels(query.data, t) : null
  if (!card) return null
  if (card.status === 'cancelled' && card.service?.key === 'mail') return null

  // A settled card shows what the server recorded, never leftover local form
  // state — the two are different facts and only one of them is the answer.
  const effectiveValues =
    card.status === 'open' ? values ?? seedValues(card) : card.resolution?.values ?? {}
  // Optional mail recipients need no empty rows. Keep an existing recipient
  // field visible while editing it; Edit opens Mail to add a new Cc or Bcc.
  const recipientValues = card.status === 'open' ? seedValues(card) : effectiveValues
  const visibleBlocks = visibleAgentCardMailFields(card.blocks, card.service?.key, recipientValues)
  const effectiveOwnAnswers = card.status === 'open' ? ownAnswers : card.resolution?.ownAnswers ?? {}
  const canRespond = card.action === 'respond'
  const choices = card.blocks.filter((block): block is AgentCardChoiceBlock => block.type === 'choice')
  // A choice is always answered when its card is submitted.
  const choicesAnswered = choices.every((block) =>
    hasChoiceAnswer(choiceAnswerOf(block, effectiveValues, effectiveOwnAnswers)))
  const agentName = card.agentName ?? t('child.agentCard.theAgent')
  // A sign-in card's pill and primary action follow the hand-off.
  const signIn = card.browserLogin ? signInPill(card.browserLogin, card.status) : null
  const readyToHandBack = card.browserLogin ? signInState(card.browserLogin) === 'signed_in' : false
  // The card's only field is one single choice: its options answer the card
  // through the submitting action, whose own button is then not drawn.
  const submitAction = card.actions.find((action) => action.submits && !action.href)
  const quickChoice = card.status === 'open' && submitAction ? findQuickAnswerChoice(card.blocks) : null

  const focusField = (key: string | undefined) => {
    const control = [...(bodyRef.current?.querySelectorAll<HTMLElement>('[data-agent-card-field]') ?? [])]
      .find((element) => element.dataset.agentCardField === key)
    control?.focus()
  }
  const clearFieldError = (key: string) => setFieldErrors((current) => {
    const next = { ...current }
    delete next[key]
    return next
  })

  const press = (
    actionKey: string,
    submits: boolean,
    collectsValues?: boolean,
    href?: string,
    answered: { ownAnswers: Record<string, string>; values: Record<string, AgentCardFieldValue> } = {
      ownAnswers: effectiveOwnAnswers,
      values: effectiveValues,
    },
  ) => {
    if (href && !submits && !collectsValues) {
      navigate(href)
      return
    }
    setSubmissionError(null)
    const missing = missingAgentCardFields(card.blocks, answered.values, secrets, submits, Boolean(collectsValues))
    setFieldErrors(Object.fromEntries(missing.map((key) => [key, commonT('required')])))
    if (missing.length > 0) {
      focusField(missing[0])
      return
    }
    const typed = Object.fromEntries(
      Object.entries(answered.ownAnswers)
        .map(([key, text]) => [key, text.trim()] as const)
        .filter(([, text]) => text.length > 0),
    )
    respond.mutate(
      {
        actionKey,
        cardId: card.cardId,
        threadId: card.threadId,
        ...(submits || collectsValues
          ? {
              ownAnswers: typed,
              secrets: collectsValues ? {} : secrets,
              values: card.portrait ? portraitCardActiveValues(answered.values) : answered.values,
            }
          : {}),
      },
      {
        // Keep the API-authored refusal by the still-open form. A toast leaves
        // before a person can correct a masked field and offers no context.
        onError: (error) => {
          const refused = refusedAgentCardFields(error, card.blocks)
          if (refused.length > 0) {
            setFieldErrors(Object.fromEntries(refused.map((key) => [key, commonT('forms.invalidField')])))
            focusField(refused[0])
          }
          // A sign-in card's Done waits for the sign-in and a closed browser;
          // each refusal says which, in the reader's language.
          const refusal = error instanceof ApiClientError
            ? card.clientsQuestion && error.code === 'AUTHORIZATION_UNAVAILABLE'
              ? 'child.agentCard.customerQuestion.accessUnavailable' : CARD_REFUSALS[error.code ?? '']
            : undefined
          setSubmissionError(refusal ? t(refusal) : formErrorMessage(error, t('child.agentCard.actionError')))
        },
        onSuccess: (result) => {
          setFieldErrors({})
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

  const withChoice = (
    block: AgentCardChoiceBlock,
    answer: AgentCardChoiceAnswer,
  ): { ownAnswers: Record<string, string>; values: Record<string, AgentCardFieldValue> } => {
    const nextValues = { ...effectiveValues }
    const value = choiceValue(block, answer)
    if (value === undefined) delete nextValues[block.key]
    else nextValues[block.key] = value
    return { ownAnswers: { ...effectiveOwnAnswers, [block.key]: answer.ownAnswer }, values: nextValues }
  }
  const changeChoice = (block: AgentCardChoiceBlock, answer: AgentCardChoiceAnswer) => {
    const next = withChoice(block, answer)
    setSubmissionError(null)
    setValues(next.values)
    setOwnAnswers(next.ownAnswers)
    return next
  }

  // "Open computer". Where the card's conversation is the private home of its
  // agent and this person, it opens that conversation's own Browser tool on
  // the agent's tabs. Anywhere else the sign-in happens in the person's own
  // browser, in their conversation with themselves, on the session the card
  // names — the conversation the server finds or makes (`POST /api/dm/:userId`).
  const openComputer = () => {
    const login = card.browserLogin
    if (!login) return
    setSubmissionError(null)
    const here = signInDoorwayHere(login, card.cardId)
    if (here) {
      void navigate(here)
      return
    }
    if (!me) return
    openDm.mutate(me.user.id, {
      onError: (error: Error) => setSubmissionError(formErrorMessage(error, t('child.agentCard.browserAccessError'))),
      onSuccess: (channel) => {
        void navigate(`/channels/${channel.id}/tools/browser?session=${login.session}`)
      },
    })
  }

  const statusLabel = t(card.chatAnswer ? chatAnswerKey(card.status) : signIn?.key ?? statusKey[card.status])
  const statusPill = (
    <Pill size="sm" tone={signIn?.tone ?? statusTone[card.status]}>
      {statusLabel}
    </Pill>
  )
  const postingRunId = card.postingRunId
  const historyLabel = t('thinking.viewProcess', { name: agentName })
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
              {card.portrait
                ? card.portrait.self ? t('child.agentCard.portrait.selfQuestion')
                  : card.portrait.targetName
                    ? t('child.agentCard.portrait.agentQuestion', { name: card.portrait.targetName })
                    : card.title
                : card.title}
            </h3>
            {!card.portrait || card.status === 'expired' || card.status === 'cancelled' ? (
              postingRunId && openPostedRun ? (
                <button type="button" title={historyLabel} aria-label={`${statusLabel}. ${historyLabel}`}
                  className="rounded-full focus-visible:outline focus-visible:outline-[var(--accent)]"
                  onClick={() => openPostedRun({ agentId: card.agentId, runId: postingRunId, threadId: card.threadId })}>
                  {statusPill}
                </button>
              ) : statusPill
            ) : null}
          </div>
          {card.subtitle ? (
            <p className="agent-card-subtitle">{card.subtitle}</p>
          ) : null}
        </div>
      </header>

      <div className="agent-card-body" ref={bodyRef}>
        <AgentCardBlocks
          agentName={agentName}
          blocks={visibleBlocks}
          disabled={!canRespond || respond.isPending}
          fieldErrors={fieldErrors}
          onChoiceChange={changeChoice}
          onQuickAnswer={(block, answer) => {
            if (!submitAction) return
            // The pressed option shows as chosen while the press settles.
            press(submitAction.key, true, false, undefined, changeChoice(block, answer))
          }}
          ownAnswers={effectiveOwnAnswers}
          providedSecretKeys={Object.keys(card.resolution?.secrets ?? {})}
          quickChoiceKey={quickChoice?.key ?? null}
          settled={card.status !== 'open'}
          onSecretChange={(key, value) =>
            {
              setSubmissionError(null)
              clearFieldError(key)
              setSecrets((current) => ({ ...current, [key]: value }))
            }
          }
          onValueChange={(key, value) =>
            {
              setSubmissionError(null)
              clearFieldError(key)
              setValues((current) => ({ ...(current ?? seedValues(card)), [key]: value }))
            }
          }
          secrets={secrets}
          values={effectiveValues}
        />
      </div>

      {card.browserLogin && card.status === 'open' ? (
        <AgentCardSignIn agentName={agentName} login={card.browserLogin} />
      ) : null}

      <FormError className="agent-card-error">{submissionError}</FormError>

      <footer className="agent-card-footer">
        {card.status === 'open' ? (
          canRespond ? (
            <>
              {card.browserLogin ? (
                // The one thing to do next is primary: open the computer, and
                // once they have signed in and closed it, Done.
                <button
                  className={actionClass(readyToHandBack ? 'secondary' : 'primary')}
                  data-testid="agent-card-open-computer"
                  disabled={openDm.isPending || respond.isPending}
                  onClick={(event) => {
                    event.stopPropagation()
                    openComputer()
                  }}
                  type="button"
                >
                  {t('child.agentCard.openComputer')}
                </button>
              ) : null}
              {card.actions.filter((action) => !(quickChoice && action === submitAction)).map((action) => (
              <button
                className={`${actionClass(card.browserLogin ? (readyToHandBack ? 'primary' : 'secondary') : action.style)}${card.portrait ? ' min-h-11' : ''}`}
                data-testid={`agent-card-action-${action.key}`}
                disabled={respond.isPending || (action.submits && (
                  !choicesAnswered || (!!card.portrait && !effectiveValues.portraitStyle)
                ))}
                key={action.key}
                onClick={(event) => {
                  event.stopPropagation()
                  press(action.key, action.submits, action.collectsValues, action.href)
                }}
                type="button"
              >
                {card.portrait
                  ? action.submits ? t('child.agentCard.portrait.generate') : t('child.agentCard.portrait.useDefault')
                  : action.label}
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
        ) : card.portrait?.outcome ? (
          <span className="text-xs text-[color:var(--tx2)]" role="status">
            {t(`child.agentCard.portrait.outcome.${card.portrait.outcome}`)}
          </span>
        ) : card.chatAnswer ? (
          // Who answered in words, and when. Their message is the answer.
          <span className="text-xs text-[color:var(--tx2)]">
            {[card.chatAnswer.byName, new Date(card.chatAnswer.at).toLocaleTimeString(
              i18n.resolvedLanguage ?? 'en-GB',
              { hour: '2-digit', minute: '2-digit' },
            )].filter(Boolean).join(' · ')}
          </span>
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
