import type { AgentStoreFindingDetail, AgentStoreRequirement } from '@nessie/schemas'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pill, type PillTone } from '../../../primitives/Pill'
import { useStoreDates } from '../agent-store-dates'
import { findingSentenceKey } from './publish-view'

type PublishFindingRowProps = {
  /** Null on a reviewer's reading: a reviewer decides the submission, not a finding. */
  actions: {
    busy: boolean
    canExclude: boolean
    onDecide: (keep: boolean) => void
    onEdit: () => void
    onExclude: () => void
  } | null
  finding: AgentStoreFindingDetail
  /** The item's text, for the flagged passage. */
  text: string
}

const REQUIREMENT_TONE: Record<AgentStoreRequirement, PillTone> = {
  decide: 'warning',
  fix: 'danger',
  note: 'muted',
}

/** The passage a finding is about, with a little of what surrounds it. */
const passage = (text: string, start: number, end: number): string => {
  const from = Math.max(0, start - 80)
  const to = Math.min(text.length, end + 80)
  return `${from > 0 ? '…' : ''}${text.slice(from, to)}${to < text.length ? '…' : ''}`
}

/**
 * One finding as a fact: what it requires, the product's own sentence for its
 * kind, and where. The flagged passage and a model's reason sit behind folds
 * as escaped plain text — a finding's explanation is never the model's words
 * in the product's voice, and opening one can render nothing hidden.
 */
export const PublishFindingRow = ({ actions, finding, text }: PublishFindingRowProps) => {
  const { t } = useTranslation('agentStore')
  const dates = useStoreDates()
  const id = useId()
  const [passageOpen, setPassageOpen] = useState(false)
  const [reasonOpen, setReasonOpen] = useState(false)
  // A decision is offered only once the person has looked at what they are deciding.
  const [seen, setSeen] = useState(false)
  const requirementLabel: Record<AgentStoreRequirement, string> = {
    decide: t('publish.requirementDecide'),
    fix: t('publish.requirementFix'),
    note: t('publish.requirementNote'),
  }
  const kept = finding.decision

  return (
    <li
      className="grid gap-2 py-3"
      data-detector={finding.detector}
      data-requirement={finding.requirement}
      data-testid={`publish-finding-${finding.id}`}
    >
      <div className="flex flex-wrap items-start gap-2">
        <Pill tone={REQUIREMENT_TONE[finding.requirement]} uppercase={false}>
          {requirementLabel[finding.requirement]}
        </Pill>
        <p className="min-w-0 flex-1 text-sm text-[color:var(--tx)]">
          {/* Without actions this is a reviewer's reading, for whom the organisation is the publisher's. */}
          {t(`finding.${findingSentenceKey(finding.detector, actions ? 'publisher' : 'reviewer')}`, {
            match: finding.match ?? '',
          })}
          <span className="text-[color:var(--tx3)]"> · {t('publish.line', { line: finding.line })}</span>
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          aria-controls={`${id}-passage`}
          aria-expanded={passageOpen}
          className="admin-button admin-button-compact admin-button-secondary"
          data-testid="publish-finding-passage-toggle"
          onClick={() => {
            setPassageOpen((current) => !current)
            setSeen(true)
          }}
          type="button"
        >
          {passageOpen ? t('publish.hidePassage') : t('publish.showPassage')}
        </button>
        {finding.rationale ? (
          <button
            aria-controls={`${id}-reason`}
            aria-expanded={reasonOpen}
            className="admin-button admin-button-compact admin-button-secondary"
            data-testid="publish-finding-reason-toggle"
            onClick={() => setReasonOpen((current) => !current)}
            type="button"
          >
            {t('publish.whyFlagged')}
          </button>
        ) : null}
        {actions && finding.requirement === 'fix' ? (
          <>
            <button
              className="admin-button admin-button-compact admin-button-secondary"
              data-testid="publish-finding-edit"
              disabled={actions.busy}
              onClick={actions.onEdit}
              type="button"
            >
              {t('publish.editText')}
            </button>
            {actions.canExclude ? (
              <button
                className="admin-button admin-button-compact admin-button-secondary"
                data-testid="publish-finding-exclude"
                disabled={actions.busy}
                onClick={actions.onExclude}
                type="button"
              >
                {t('publish.leaveItemOut')}
              </button>
            ) : null}
          </>
        ) : null}
        {actions && finding.requirement === 'decide' && !kept ? (
          <>
            <button
              aria-describedby={seen ? undefined : `${id}-keep-help`}
              className="admin-button admin-button-compact admin-button-primary"
              data-testid="publish-finding-keep"
              disabled={!seen || actions.busy}
              onClick={() => actions.onDecide(true)}
              type="button"
            >
              {t('publish.keep')}
            </button>
            {!seen ? (
              <span className="text-xs text-[color:var(--tx3)]" id={`${id}-keep-help`}>{t('publish.keepHelp')}</span>
            ) : null}
          </>
        ) : null}
        {kept ? (
          <span
            className="inline-flex items-center gap-2 text-xs text-[color:var(--tx3)]"
            data-testid="publish-finding-kept"
          >
            {kept.byViewer
              ? t('publish.keptByYou', { date: dates.date(kept.keptAt) })
              : t('publish.keptBySomeone', { date: dates.date(kept.keptAt) })}
            {actions ? (
              <button
                className="admin-button admin-button-compact admin-button-secondary"
                data-testid="publish-finding-undo"
                disabled={actions.busy}
                onClick={() => actions.onDecide(false)}
                type="button"
              >
                {t('publish.undo')}
              </button>
            ) : null}
          </span>
        ) : null}
      </div>

      {passageOpen ? (
        <pre
          className={[
            'whitespace-pre-wrap break-words rounded-[var(--radius-md)] border border-[color:var(--sep)]',
            'bg-[color:var(--overlay-weak)] p-2 font-mono text-[12px] leading-5 text-[color:var(--tx)]',
          ].join(' ')}
          data-testid="publish-finding-passage"
          id={`${id}-passage`}
        >
          {passage(text, finding.start, finding.end)}
        </pre>
      ) : null}
      {reasonOpen && finding.rationale ? (
        <pre
          className={[
            'whitespace-pre-wrap break-words rounded-[var(--radius-md)] border border-[color:var(--sep)]',
            'p-2 font-mono text-[12px] leading-5 text-[color:var(--tx2)]',
          ].join(' ')}
          data-testid="publish-finding-reason"
          id={`${id}-reason`}
        >
          {finding.rationale}
        </pre>
      ) : null}
    </li>
  )
}
