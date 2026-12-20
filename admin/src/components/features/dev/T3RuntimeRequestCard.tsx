import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../primitives/Button'
import { ExecutorSessionMarkdown as Markdown } from '../executors/ExecutorSessionMarkdown'

export type T3RespondPayload =
  | {
      kind: 'respond'
      requestId: string
      decision?: 'accept' | 'acceptForSession' | 'acceptAlways' | 'decline' | 'cancel'
      feedback?: string
      answers?: Record<string, string | string[]>
    }
  | { kind: 'dismiss'; requestId: string }

type QuestionOption = { label?: string; description?: string; value?: string }
type QuestionEntry = {
  id: string
  question: string
  header?: string
  multiSelect?: boolean
  options?: QuestionOption[]
}

export type T3RuntimeRequestCardProps = {
  requestId: string
  kind: 'approval' | 'user_input' | 'secret'
  pending: boolean
  prompt?: string | null
  reason?: string | null
  appName?: string | null
  label?: string | null
  options?: ReadonlyArray<{ decision: string; label?: string }>
  questions?: readonly QuestionEntry[]
  busy: boolean
  onRespond: (payload: T3RespondPayload) => Promise<void>
}

const DEFAULT_APPROVAL_DECISIONS = [
  { decision: 'accept', labelKey: 't3Session.requests.approve' },
  { decision: 'acceptForSession', labelKey: 't3Session.requests.approveSession' },
  { decision: 'decline', labelKey: 't3Session.requests.decline' },
] as const

export const T3RuntimeRequestCard = ({
  requestId,
  kind,
  pending,
  prompt,
  reason,
  appName,
  label,
  options,
  questions,
  busy,
  onRespond,
}: T3RuntimeRequestCardProps) => {
  const { t } = useTranslation('dev')
  const [feedback, setFeedback] = useState('')
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({})
  const [error, setError] = useState<string | null>(null)

  const submit = async (payload: T3RespondPayload) => {
    setError(null)
    try {
      await onRespond(payload)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('t3Session.requests.failed'))
    }
  }

  if (kind === 'approval') {
    const heading = pending ? t('t3Session.requests.approvalTitle') : t('t3Session.requests.resolved')
    const buttons = options?.length
      ? options.map(opt => ({ decision: opt.decision, label: opt.label || opt.decision }))
      : DEFAULT_APPROVAL_DECISIONS.map(opt => ({ decision: opt.decision, label: t(opt.labelKey) }))
    return (
      <div className={`rounded-xl border p-3 text-sm text-[color:var(--tx)] ${pending
        ? 'border-[color:var(--warning-border)] bg-[var(--warning-soft)]'
        : 'border-[color:var(--sep)] bg-[var(--panel)]'}`}>
        <div className={`mb-1.5 text-xs font-semibold ${pending ? 'text-[color:var(--warning-text)]' : 'text-[color:var(--tx2)]'}`}>
          {appName ? `${heading} · ${appName}` : heading}
        </div>
        {prompt ? <div className="mb-1.5 text-sm"><Markdown text={prompt} /></div> : null}
        {reason ? <p className="mb-2 text-xs text-[color:var(--tx2)]">{reason}</p> : null}
        {pending ? (
          <div className="mt-2 flex flex-col gap-2">
            <input
              type="text"
              value={feedback}
              disabled={busy}
              onChange={event => setFeedback(event.target.value)}
              placeholder={t('t3Session.requests.feedbackPlaceholder')}
              className="w-full rounded-lg border border-[color:var(--sep)] bg-[var(--panel)] px-2.5 py-1.5 text-xs text-[color:var(--tx)] placeholder-[var(--tx3)] focus:outline-none"
            />
            <div className="flex flex-wrap gap-2">
              {buttons.map(btn => (
                <Button compact
                  key={btn.decision}
                  type="button"
                  disabled={busy}
                  onClick={() => void submit({
                    kind: 'respond',
                    requestId,
                    decision: btn.decision as 'accept' | 'acceptForSession' | 'acceptAlways' | 'decline' | 'cancel',
                    ...(feedback.trim() ? { feedback: feedback.trim() } : {}),
                  })}
                  variant={btn.decision === 'decline' || btn.decision === 'cancel' ? 'secondary' : 'primary'}
                >
                  {btn.label}
                </Button>
              ))}
            </div>
          </div>
        ) : null}
        {error ? <p role="alert" className="mt-2 text-xs text-[color:var(--danger-text)]">{error}</p> : null}
      </div>
    )
  }

  if (kind === 'user_input' && questions?.length) {
    return (
      <div className="rounded-xl border border-[color:var(--accent)] bg-[var(--accent-soft)] p-3 text-sm text-[color:var(--tx)]">
        <div className="mb-2 flex items-center justify-between gap-2 text-xs font-semibold text-[color:var(--accent)]">
          <span>{t('t3Session.requests.questionTitle')}</span>
          {!pending ? <span className="text-[color:var(--tx2)]">{t('t3Session.requests.resolved')}</span> : null}
        </div>
        <div className="flex flex-col gap-3">
          {questions.map(q => (
            <div key={q.id} className="flex flex-col gap-1.5">
              {q.header ? <span className="text-[11px] font-semibold uppercase text-[color:var(--tx2)]">{q.header}</span> : null}
              <p className="text-sm text-[color:var(--tx)]">{q.question}</p>
              {pending && q.options?.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {q.options.map((opt, idx) => {
                    const value = opt.value ?? opt.label ?? String(idx)
                    const answer = answers[q.id]
                    const values = Array.isArray(answer) ? answer : []
                    const selected = q.multiSelect ? values.includes(value) : answer === value
                    return (
                      <button
                        key={value}
                        type="button"
                        disabled={busy}
                        aria-pressed={selected}
                        onClick={() => setAnswers(prev => ({ ...prev, [q.id]: q.multiSelect
                          ? selected ? values.filter(other => other !== value) : [...values, value]
                          : value }))}
                        className={`rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                          selected
                            ? 'border-[color:var(--accent)] bg-[var(--accent-soft)] text-[color:var(--tx)]'
                            : 'border-[color:var(--sep)] bg-[var(--panel-soft)] text-[color:var(--tx2)] hover:bg-[var(--overlay-weak)]'
                        }`}
                      >
                        {opt.label ?? value}
                      </button>
                    )
                  })}
                </div>
              ) : null}
              {pending && !(q.multiSelect && q.options?.length) ? (
                <input
                  type="text"
                  value={answers[q.id] ?? ''}
                  disabled={busy}
                  onChange={event => setAnswers(prev => ({ ...prev, [q.id]: event.target.value }))}
                  placeholder={t('t3Session.requests.answerPlaceholder')}
                  className="w-full rounded-lg border border-[color:var(--sep)] bg-[var(--panel)] px-2.5 py-1.5 text-xs text-[color:var(--tx)] placeholder-[var(--tx3)] focus:outline-none"
                />
              ) : null}
            </div>
          ))}
        </div>
        {pending ? (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button compact disabled={busy} variant="primary"
              onClick={() => void submit({ kind: 'respond', requestId, answers })}
            >
              {t('t3Session.requests.submit')}
            </Button>
            <Button compact disabled={busy} variant="secondary"
              onClick={() => void submit({ kind: 'dismiss', requestId })}
            >
              {t('t3Session.requests.dismiss')}
            </Button>
          </div>
        ) : null}
        {error ? <p role="alert" className="mt-2 text-xs text-[color:var(--danger-text)]">{error}</p> : null}
      </div>
    )
  }

  return (
    <div className="rounded-xl border border-[color:var(--sep)] bg-[var(--panel)] p-3 text-xs text-[color:var(--tx2)]">
      <span className="font-semibold text-[color:var(--tx)]">{label || t('t3Session.requests.secretTitle')}</span>
      {reason ? <p className="mt-1 text-[color:var(--tx2)]">{reason}</p> : null}
    </div>
  )
}
