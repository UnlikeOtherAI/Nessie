import { SkeletonBlock } from '../../primitives/Skeleton'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTranscriptRowRetention } from '../../primitives/transcript-row-state'
import {
  AgentCardMessageMetadataSchema,
  agentCardFieldIsVisible,
  findQuickAnswerChoice,
  type AgentCardExecutorReview,
  type AgentCardPresenter,
} from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import { Suspense, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'

import {
  useAgentCard,
  useRefreshAgentCard,
  useRespondToAgentCard,
} from '../../../facades/agent-cards/hooks'
import { useOpenDm } from '../../../facades/channels/hooks'
import { lazyDoorway } from '../../../hooks/lazy-doorway'
import { useOptionalAuthSession } from '../../../providers/AuthSessionProvider'
import { FormError } from '../../shared/FormActions'
import { AppIcon } from '../apps/AppIcon'
import type { PillTone } from '../../primitives/Pill'
import {
  AgentCardBlocks,
  choiceAnswerOf,
  type AgentCardFieldValue,
} from './AgentCardBlocks'
import { hasChoiceAnswer, type AgentCardChoiceAnswer, type AgentCardChoiceBlock } from './AgentCardChoice'
import { AgentCardSignIn, signInDoorwayHere, signInPill, signInState } from './AgentCardSignIn'
import type { CardButton } from './agent-card-surface'
import { useFeedConversation } from './feed-conversation'
import { missingAgentCardFields, refusedAgentCardFields } from './agent-card-field-validation'
import { clientsQuestionCardLabels } from './clients-question-card'
import { visibleAgentCardMailFields } from './agent-card-mail-fields'
import { portraitCardActiveValues } from './AgentCardPortrait'
import { NessieSupportReportCard } from './NessieSupportReportCard'

// The Computers review dialogs load for the few cards whose press opens one.
// Both come from one module, so loading either brings the other.
const ExecutorAccessChangeDialog = lazyDoorway(() => import('../executors/ExecutorReviewDialogs')
  .then((module) => module.ExecutorAccessChangeDialog))
const ExecutorPromotionDialog = lazyDoorway(() => import('../executors/ExecutorReviewDialogs')
  .then((module) => module.ExecutorPromotionDialog))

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

const seedValues = (card: AgentCardPresenter): Record<string, AgentCardFieldValue> => {
  const seeded: Record<string, AgentCardFieldValue> = Object.create(null)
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
  metadata, projectedReceipt = false,
}: {
  projectedReceipt?: boolean
  metadata: Record<string, unknown> | undefined
}) => {
  const parsed = AgentCardMessageMetadataSchema.safeParse(metadata)
  if (!parsed.success) return null
  const { cardId } = parsed.data.agentCard
  return <ViewerAgentCard projectedReceipt={projectedReceipt} key={cardId} cardId={cardId} />
}

function ViewerAgentCard({ cardId, projectedReceipt }: { cardId: string; projectedReceipt: boolean }) {
  const query = useAgentCard(cardId)
  const { t } = useTranslation('channels')
  const { t: commonT } = useTranslation('common')
  if (query.isPending) return (
    <div aria-busy="true"><SkeletonBlock className="mt-2 h-16 w-full max-w-sm rounded-lg" /></div>
  )
  if (query.isError) return <div role="alert" className="mt-2 text-sm">
    {t('child.agentCard.loadFailed')}{' '}
    <button type="button" className="underline" disabled={query.isFetching}
      onClick={() => void query.refetch()}>{commonT('retry')}</button>
  </div>
  if (!query.data) return <p role="status" className="mt-2 text-sm">{t('child.agentCard.unavailable')}</p>
  const card = clientsQuestionCardLabels(query.data, t)
  if (card.supportReport) return <NessieSupportReportCard card={card} support={card.supportReport} />
  if (card.status === 'cancelled' && card.service?.key === 'mail') return null
  return <AgentCardForm card={card} projectedReceipt={projectedReceipt}
    key={projectedReceipt ? 'receipt' : card.action} />
}

function AgentCardForm({ card, projectedReceipt }: { card: AgentCardPresenter; projectedReceipt: boolean }) {
  const openPostedRun = useFeedConversation()?.openPostedRun
  const { t, i18n } = useTranslation('channels')
  const { t: commonT } = useTranslation('common')
  const bodyRef = useRef<HTMLDivElement>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const navigate = useOpenRoute()
  const me = useOptionalAuthSession()?.me ?? null
  const respond = useRespondToAgentCard()
  const pressing = useRef(false)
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

  useTranscriptRowRetention(card.status === 'open' && (values !== null
    || Object.keys(ownAnswers).length > 0 || Object.keys(secrets).length > 0 || respond.isPending))

  // A settled card shows what the server recorded, never leftover local form
  // state — the two are different facts and only one of them is the answer.
  const effectiveValues =
    card.status === 'open' ? values ?? seedValues(card) : card.resolution?.values ?? {}
  // Optional mail recipients need no empty rows. Keep an existing recipient
  // field visible while editing it; Edit opens Mail to add a new Cc or Bcc.
  const recipientValues = card.status === 'open' ? seedValues(card) : effectiveValues
  const visibleBlocks = visibleAgentCardMailFields(card.blocks, card.service?.key, recipientValues)
    .filter(block => agentCardFieldIsVisible(block, effectiveValues))
  const effectiveOwnAnswers = card.status === 'open' ? ownAnswers : card.resolution?.ownAnswers ?? {}
  const canRespond = !projectedReceipt && card.action === 'respond'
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
    if (card.action !== 'respond' || card.status !== 'open' || pressing.current || respond.isPending) return
    if (href && !submits && !collectsValues) {
      navigate(href)
      return
    }
    if (projectedReceipt) return
    setSubmissionError(null)
    const activeValues = { ...answered.values }
    for (const block of card.blocks) {
      if (block.type === 'input' && !agentCardFieldIsVisible(block, answered.values)) delete activeValues[block.key]
    }
    const missing = missingAgentCardFields(card.blocks.filter(block => agentCardFieldIsVisible(block, answered.values)),
      activeValues, secrets, submits, Boolean(collectsValues))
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
    pressing.current = true
    // A submitting press may be answered with a review to open, and a card does
    // not say beforehand that it is one: the review loads beside the request,
    // so the answer finds it ready.
    if (submits) ExecutorAccessChangeDialog.preload()
    respond.mutate(
      {
        actionKey,
        cardId: card.cardId,
        threadId: card.threadId,
        ...(submits || collectsValues
          ? {
              ownAnswers: typed,
              secrets: collectsValues ? {} : secrets,
              values: card.portrait ? portraitCardActiveValues(activeValues) : activeValues,
            }
          : {}),
      },
      {
        // Keep the API-authored refusal by the still-open form. A toast leaves
        // before a person can correct a masked field and offers no context.
        onSettled: () => { pressing.current = false },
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
              state: { agentCardFormValues: activeValues, agentCardId: card.cardId },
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
  // names — the conversation the server finds or makes (`POST /api/v1/messaging/dm/:userId`).
  const openComputer = () => {
    const login = card.browserLogin
    if (!canRespond || !login) return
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

  const buttons: CardButton[] = []
  if (card.status === 'open' && card.action === 'respond') {
    if (canRespond && card.browserLogin) buttons.push({
      command: 'openComputer', key: 'browser', label: t('child.agentCard.openComputer'),
      style: readyToHandBack ? 'secondary' : 'primary', disabled: openDm.isPending || respond.isPending,
    })
    for (const action of card.actions) {
      if (projectedReceipt && (!action.href || action.submits || action.collectsValues)) continue
      if (quickChoice && action === submitAction) continue
      buttons.push({ command: 'respond', key: action.key,
        label: card.portrait
          ? t(action.submits ? 'child.agentCard.portrait.generate' : 'child.agentCard.portrait.useDefault')
          : action.label,
        ...(action.preparedCaption ? { caption: action.preparedCaption } : {}),
        style: card.browserLogin ? (readyToHandBack ? 'primary' : 'secondary') : action.style,
        disabled: respond.isPending || (action.submits
          && (!choicesAnswered || (!!card.portrait && !effectiveValues.portraitStyle))),
      })
    }
  }
  const time = (at: string) => new Date(at).toLocaleTimeString(i18n.resolvedLanguage ?? 'en-GB',
    { hour: '2-digit', minute: '2-digit' })
  let receipt: string | undefined
  if (card.status === 'open') {
    if (!canRespond) receipt = card.waitingFor.length
      ? t('child.agentCard.waitingFor', { names: card.waitingFor.join(', ') }) : t('child.agentCard.waitingForAnswer')
  } else if (card.portrait?.outcome) receipt = t(`child.agentCard.portrait.outcome.${card.portrait.outcome}`)
  else if (card.chatAnswer) receipt = [card.chatAnswer.byName, time(card.chatAnswer.at)].filter(Boolean).join(' · ')
  else if (card.resolution) {
    const label = card.resolution.byName ? t('child.agentCard.actionBy',
      { action: card.resolution.actionLabel, name: card.resolution.byName }) : card.resolution.actionLabel
    receipt = label + ' · ' + time(card.resolution.at)
  } else receipt = t(statusKey[card.status])

  const showStatus = !card.portrait || card.status === 'expired' || card.status === 'cancelled'
  const postingRunId = card.postingRunId
  const historyLabel = postingRunId && openPostedRun ? t('thinking.viewProcess', { name: agentName }) : undefined
  return <AgentCardBlocks
    host={{
      cardId: card.cardId, bodyRef,
      frame: {
        message: card.message, subtitle: card.subtitle,
        title: card.portrait?.self ? t('child.agentCard.portrait.selfQuestion')
          : card.portrait?.targetName ? t('child.agentCard.portrait.agentQuestion', { name: card.portrait.targetName }) : card.title,
        status: showStatus ? {
          label: t(card.chatAnswer ? chatAnswerKey(card.status) : signIn?.key ?? statusKey[card.status]),
          tone: signIn?.tone ?? statusTone[card.status], historyLabel,
        } : undefined,
        brand: !!card.service, signIn: !!card.browserLogin && card.status === 'open', review: !!executorReview,
        error: !!submissionError, buttons, receipt, announceReceipt: !!card.portrait?.outcome,
        portrait: !!card.portrait,
      },
      brand: card.service && <AppIcon displayName={card.service.label} iconUrl={card.service.iconUrl} size="badge" />,
      signIn: card.browserLogin && <AgentCardSignIn agentName={agentName} login={card.browserLogin} />,
      error: <FormError className="agent-card-error">{submissionError}</FormError>,
      review: executorReview ? (
        // The dialog portals out of the card, but React still bubbles its
        // clicks through here, and the whole card is a click target for the
        // thread. Closing it re-reads the card: a confirm or a reject closed
        // it on the server, which no press told this query about.
        <div onClick={(event) => event.stopPropagation()}>
          <Suspense fallback={null}>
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
          </Suspense>
        </div>
      ) : null,
      onOpenComputer: openComputer,
      onOpenHistory: () => {
        if (postingRunId) openPostedRun?.({ agentId: card.agentId, runId: postingRunId, threadId: card.threadId })
      },
      onPress: key => {
        const action = card.actions.find(candidate => candidate.key === key)
        if (action) press(action.key, action.submits, action.collectsValues, action.href)
      },
    }}
    agentName={agentName}
    blocks={card.blocks}
    visibleBlocks={new Set(visibleBlocks)}
    disabled={!canRespond || respond.isPending}
    fieldErrors={fieldErrors}
    onChoiceChange={changeChoice}
    onQuickAnswer={(block, answer) => {
      if (!canRespond || !submitAction) return
      // The pressed option shows as chosen while the press settles.
      press(submitAction.key, true, false, undefined, changeChoice(block, answer))
    }}
    ownAnswers={effectiveOwnAnswers}
    providedSecretKeys={Object.keys(card.resolution?.secrets ?? {})}
    quickChoiceKey={quickChoice?.key ?? null}
    settled={card.status !== 'open'}
    onSecretChange={(key, value) => {
      setSubmissionError(null)
      clearFieldError(key)
      setSecrets(current => ({ ...current, [key]: value }))
    }}
    onValueChange={(key, value) => {
      setSubmissionError(null)
      clearFieldError(key)
      setValues(current => ({ ...(current ?? seedValues(card)), [key]: value }))
    }}
    secrets={secrets}
    values={effectiveValues}
  />
}
