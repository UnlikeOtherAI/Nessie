import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExecutorSessionDecision, ExecutorSessionQuestion, ExecutorSessionRequest } from '@nessie/schemas'

import { AgentCardChoice } from '../channels/AgentCardChoice'
import { AgentCardSecret } from '../channels/AgentCardSecret'
import { useTrackedSessionAction } from '../../../facades/executors/session-actions'
import {
  EMPTY_DRAFT, questionAnswer, questionAnswered, type QuestionDraft,
} from '../../../lib/executor-session-requests'
import {
  ExecutorSessionRequestFrame, requestButtonClass, type SessionRequestContext,
} from './ExecutorSessionRequestFrame'

/** The one way a question is answered here: the agent cards' own choice, masked or free-text field. */
const QuestionField = ({ disabled, draft, onChange, program, question }: {
  disabled: boolean; draft: QuestionDraft; onChange: (draft: QuestionDraft) => void
  program: string; question: ExecutorSessionQuestion
}) => {
  const { t } = useTranslation('dev')
  if (question.secret) {
    return (
      <AgentCardSecret
        agentName={program}
        block={{
          destinationLabel: '', help: t('request.question.secretHelp'), key: question.id,
          label: question.question, type: 'secret',
        }}
        disabled={disabled}
        onChange={(own) => onChange({ chosen: [], own })}
        value={draft.own}
      />
    )
  }
  if (!question.options.length) {
    return (
      <label className="agent-card-input-field">
        <span>{question.question}</span>
        <textarea
          className="agent-card-control agent-card-textarea"
          data-testid={`dev-question-text-${question.id}`}
          disabled={disabled}
          maxLength={4_000}
          onChange={(event) => onChange({ chosen: [], own: event.target.value })}
          rows={3}
          value={draft.own}
        />
      </label>
    )
  }
  return (
    <AgentCardChoice
      answer={{ ownAnswer: draft.own, values: draft.chosen.map(String) }}
      block={{
        allowOwnAnswer: question.allowCustomAnswer, key: question.id, label: question.question,
        mode: question.multiSelect ? 'multiple' : 'single', type: 'choice',
        options: question.options.map((option, index) => ({
          label: option.label, value: String(index), ...(option.description ? { description: option.description } : {}),
        })),
      }}
      disabled={disabled}
      onChange={(answer) => onChange({ chosen: answer.values.map(Number), own: answer.ownAnswer })}
      quick={false}
    />
  )
}

/** Every question as text, for a reader who cannot answer: a shared viewer, or a request held elsewhere. */
const QuestionList = ({ questions }: { questions: readonly ExecutorSessionQuestion[] }) => (
  <ol className="grid gap-3">
    {questions.map((question) => (
      <li className="grid gap-1" key={question.id}>
        {question.header ? <p className="agent-card-subtitle">{question.header}</p> : null}
        <p className="agent-card-text whitespace-pre-wrap break-words text-[color:var(--tx)]">{question.question}</p>
        {question.options.length ? (
          <ul className="grid list-disc gap-0.5 pl-5 text-xs text-[color:var(--tx2)]">
            {question.options.map((option) => <li key={option.label}>{option.label}</li>)}
          </ul>
        ) : null}
      </li>
    ))}
  </ol>
)

/**
 * What the agent asks, one question at a time when it asks several, and
 * answered together — the provider takes every answer in one reply. A masked
 * question's answer is held only until it is sent.
 */
export const ExecutorSessionQuestionCard = ({ context, request }: {
  context: SessionRequestContext; request: ExecutorSessionRequest
}) => {
  const { t } = useTranslation('dev')
  const action = useTrackedSessionAction(context.executorId, context.sessionId, context.onRefused)
  const questions = request.questions ?? []
  const [index, setIndex] = useState(0)
  const [drafts, setDrafts] = useState<Record<string, QuestionDraft>>({})
  const question = questions[Math.min(index, questions.length - 1)]
  const answerable = context.canInteract && request.answerable
  if (!question || !answerable) {
    return <ExecutorSessionRequestFrame action={action} actions={() => null} context={context} request={request}>
      {request.justification ? <p className="agent-card-text">{request.justification}</p> : null}
      <QuestionList questions={questions} />
    </ExecutorSessionRequestFrame>
  }
  const last = index >= questions.length - 1
  const complete = questions.every((entry) => questionAnswered(entry, drafts[entry.id]))
  const submit = () => {
    const answer = questionAnswer(request, drafts)
    // A masked answer leaves the page as it is sent.
    setDrafts((current) => Object.fromEntries(Object.entries(current)
      .filter(([id]) => !questions.find((entry) => entry.id === id)?.secret)))
    context.onAnswered(request.id, { kind: 'answers' })
    action.submit({ answer, id: crypto.randomUUID(), kind: 'answer' }, undefined,
      questions.filter((entry) => entry.secret).map((entry) => entry.id))
  }
  const decide = (decision: ExecutorSessionDecision) => {
    context.onAnswered(request.id, { decision })
    action.submit({ answer: { decision, requestId: request.id }, id: crypto.randomUUID(), kind: 'answer' })
  }
  return (
    <ExecutorSessionRequestFrame
      action={action}
      actions={(disabled) => <>
        {questions.length > 1 ? (
          <button className={requestButtonClass('secondary')} data-testid="dev-question-previous"
            disabled={index === 0} onClick={() => setIndex(index - 1)} type="button">
            {t('request.question.previous')}</button>
        ) : null}
        {last ? (
          <button className={requestButtonClass('primary')} data-testid="dev-question-submit"
            disabled={disabled || !complete} onClick={submit} type="button">
            {t('request.question.submit')}</button>
        ) : (
          <button className={requestButtonClass('primary')} data-testid="dev-question-next"
            disabled={!questionAnswered(question, drafts[question.id])} onClick={() => setIndex(index + 1)} type="button">
            {t('request.question.next')}</button>
        )}
        {(request.decisions ?? []).filter((decision) => decision === 'decline' || decision === 'cancel').map((decision) => (
          <button className={requestButtonClass('secondary')} data-testid={`dev-request-${decision}`}
            disabled={disabled} key={decision} onClick={() => decide(decision)} type="button">
            {t(`request.decision.${decision}`)}</button>
        ))}
      </>}
      context={context}
      request={request}
    >
      <div className="agent-card-blocks">
        {request.justification ? <p className="agent-card-text">{request.justification}</p> : null}
        {questions.length > 1 || question.header ? (
          <p className="agent-card-subtitle" data-testid="dev-question-progress">
            {[questions.length > 1 ? t('request.question.progress', { count: questions.length, index: index + 1 }) : '',
              question.header ?? ''].filter(Boolean).join(' · ')}
          </p>
        ) : null}
        <QuestionField
          disabled={action.busy}
          draft={drafts[question.id] ?? EMPTY_DRAFT}
          key={question.id}
          onChange={(draft) => setDrafts((current) => ({ ...current, [question.id]: draft }))}
          program={context.program}
          question={question}
        />
      </div>
    </ExecutorSessionRequestFrame>
  )
}
