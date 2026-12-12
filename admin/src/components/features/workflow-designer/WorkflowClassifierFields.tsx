import {
  WORKFLOW_CLASSIFIER_KINDS,
  WORKFLOW_CLASSIFIER_LIMITS,
  WORKFLOW_CLASSIFIER_NO,
  WORKFLOW_CLASSIFIER_UNSURE,
  WORKFLOW_CLASSIFIER_YES,
  listWorkflowClassifierOutcomes,
  type WorkflowClassifierKind,
} from '@nessie/schemas'
import { faPlus, faTrashCan } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import {
  classifierConfigProblems,
  nextOutcomeId,
  outcomeStopsPatch,
  readClassifierDraft,
  switchClassifierKindPatch,
  withoutStopped,
  type ClassifierDraft,
} from '../../../lib/workflow-designer/classifier'
import { Notice } from '../../primitives/Notice'
import { TabBar } from '../../primitives/TabBar'

/**
 * The classifier's inspector: the question, the answer type, what the
 * classifier reads, and the outcomes — each of which either continues along its own
 * connector on the card or stops the workflow there.
 */

type WorkflowClassifierFieldsProps = {
  config: Record<string, unknown>
  onConfigPatch: (patch: Record<string, unknown>) => void
}

// The step settings sit on the designer's light whiteboard surface, so these
// take that surface's own ink tokens — the same as `WorkflowNodeConfigFields`.
const fieldLabelClass =
  'text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--muted)]'

// One outcome's fields. The panel is a flat column: a divider, never a box.
const outcomeGroupClass = 'grid gap-2 border-t border-[var(--line)] pt-3'

const inputClass =
  'w-full rounded-lg border border-[var(--line)] bg-[var(--surface-inverse)] px-2.5 py-1.5 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]'

// A number that is at most three digits does not need the panel's width.
const narrowInputClass = inputClass.replace('w-full', 'w-20')

const helpClass = 'text-xs leading-5 text-[var(--muted)]'

const iconButtonClass =
  'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--line)] text-[var(--muted)] transition-colors hover:text-[var(--danger-text)] disabled:cursor-not-allowed disabled:opacity-40'

const addButtonClass =
  'inline-flex items-center gap-1.5 justify-self-start rounded-lg border border-[var(--line)] px-2.5 py-1.5 text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-inverse-2)] disabled:cursor-not-allowed disabled:opacity-40'

const Field = ({ children, help, label }: { children: ReactNode; help?: string; label: string }) => (
  <label className="grid gap-1.5">
    <span className={fieldLabelClass}>{label}</span>
    {children}
    {help ? <span className={helpClass}>{help}</span> : null}
  </label>
)

const clampWhole = (raw: string, min: number, max: number): number => {
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) ? Math.min(Math.max(parsed, min), max) : min
}

/** Whether an outcome continues along its connector or ends the workflow. */
const OutcomeThen = ({
  draft,
  label,
  onConfigPatch,
  outcomeId,
}: {
  draft: ClassifierDraft
  label: string
  onConfigPatch: (patch: Record<string, unknown>) => void
  outcomeId: string
}) => {
  const { t } = useTranslation('workflows')
  return (
    <select
      aria-label={t('classify.thenFor', { outcome: label })}
      className={`${inputClass} admin-select`}
      onChange={(event) => onConfigPatch(outcomeStopsPatch(draft, outcomeId, event.target.value === 'stop'))}
      value={draft.stopOutcomes.includes(outcomeId) ? 'stop' : 'continue'}
    >
      <option value="continue">{t('classify.thenContinue')}</option>
      <option value="stop">{t('classify.thenStop')}</option>
    </select>
  )
}

const ChoiceFields = ({ draft, onConfigPatch }: { draft: ClassifierDraft; onConfigPatch: WorkflowClassifierFieldsProps['onConfigPatch'] }) => {
  const { t } = useTranslation('workflows')
  const setOption = (index: number, change: Partial<ClassifierDraft['options'][number]>) =>
    onConfigPatch({
      options: draft.options.map((option, current) => (current === index ? { ...option, ...change } : option)),
    })
  return (
    <>
      <div className="grid gap-2">
        <span className={fieldLabelClass}>{t('classify.outcomes')}</span>
        {draft.options.map((option, index) => (
          <div
            className={outcomeGroupClass}
            data-classifier-outcome={option.id}
            key={option.id || index}
          >
            <div className="flex items-center gap-2">
              <input
                aria-label={t('classify.outcomeName', { index: index + 1 })}
                className={inputClass}
                maxLength={WORKFLOW_CLASSIFIER_LIMITS.outcomeLabel}
                onChange={(event) => setOption(index, { label: event.target.value })}
                placeholder={t('classify.outcomeNamePlaceholder')}
                value={option.label}
              />
              <button
                aria-label={t('classify.removeOutcome', { outcome: option.label || index + 1 })}
                className={iconButtonClass}
                disabled={draft.options.length <= WORKFLOW_CLASSIFIER_LIMITS.minOptions}
                onClick={() => onConfigPatch({
                  options: draft.options.filter((_, current) => current !== index),
                  stopOutcomes: withoutStopped(draft, option.id),
                })}
                type="button"
              >
                <FontAwesomeIcon className="text-[12px]" icon={faTrashCan} />
              </button>
            </div>
            <textarea
              aria-label={t('classify.outcomeWhen', { outcome: option.label || index + 1 })}
              className={`${inputClass} min-h-14 resize-y`}
              maxLength={WORKFLOW_CLASSIFIER_LIMITS.description}
              onChange={(event) => setOption(index, { description: event.target.value })}
              placeholder={t('classify.outcomeWhenPlaceholder')}
              value={option.description}
            />
            <OutcomeThen
              draft={draft}
              label={option.label || String(index + 1)}
              onConfigPatch={onConfigPatch}
              outcomeId={option.id}
            />
          </div>
        ))}
        <button
          className={addButtonClass}
          disabled={draft.options.length >= WORKFLOW_CLASSIFIER_LIMITS.maxOptions}
          onClick={() => onConfigPatch({
            options: [
              ...draft.options,
              {
                id: nextOutcomeId(draft.options.map((option) => option.id), 'option'),
                label: t('classify.presetOption', { index: draft.options.length + 1 }),
              },
            ],
          })}
          type="button"
        >
          <FontAwesomeIcon className="text-[10px]" icon={faPlus} />
          {t('classify.addOutcome')}
        </button>
      </div>

      <Field help={t('classify.minimumConfidenceHelp')} label={t('classify.minimumConfidence')}>
        <input
          className={inputClass}
          max={100}
          min={0}
          onChange={(event) => {
            const value = clampWhole(event.target.value, 0, 100)
            onConfigPatch({
              minimumConfidence: value > 0 ? value : undefined,
              // The Not sure outcome goes with the threshold that creates it.
              ...(value > 0 ? {} : { stopOutcomes: withoutStopped(draft, WORKFLOW_CLASSIFIER_UNSURE) }),
            })
          }}
          type="number"
          value={draft.minimumConfidence}
        />
      </Field>
      {draft.minimumConfidence > 0 ? (
        <Field label={t('classify.whenUnsure')}>
          <OutcomeThen
            draft={draft}
            label={t('classify.unsure')}
            onConfigPatch={onConfigPatch}
            outcomeId={WORKFLOW_CLASSIFIER_UNSURE}
          />
        </Field>
      ) : null}
    </>
  )
}

const YesNoFields = ({ draft, onConfigPatch }: { draft: ClassifierDraft; onConfigPatch: WorkflowClassifierFieldsProps['onConfigPatch'] }) => {
  const { t } = useTranslation('workflows')
  return (
    <>
      <Field help={t('classify.thresholdHelp')} label={t('classify.threshold')}>
        <input
          className={inputClass}
          max={99}
          min={1}
          onChange={(event) => onConfigPatch({ threshold: clampWhole(event.target.value, 1, 99) })}
          type="number"
          value={draft.threshold}
        />
      </Field>
      <Field label={t('classify.yesMeans')}>
        <input
          className={inputClass}
          maxLength={WORKFLOW_CLASSIFIER_LIMITS.description}
          onChange={(event) => onConfigPatch({ yesMeans: event.target.value })}
          placeholder={t('classify.yesMeansPlaceholder')}
          value={draft.yesMeans}
        />
      </Field>
      <Field label={t('classify.noMeans')}>
        <input
          className={inputClass}
          maxLength={WORKFLOW_CLASSIFIER_LIMITS.description}
          onChange={(event) => onConfigPatch({ noMeans: event.target.value })}
          placeholder={t('classify.noMeansPlaceholder')}
          value={draft.noMeans}
        />
      </Field>
      <Field label={t('classify.whenYes')}>
        <OutcomeThen draft={draft} label={t('classify.yes')} onConfigPatch={onConfigPatch} outcomeId={WORKFLOW_CLASSIFIER_YES} />
      </Field>
      <Field label={t('classify.whenNo')}>
        <OutcomeThen draft={draft} label={t('classify.no')} onConfigPatch={onConfigPatch} outcomeId={WORKFLOW_CLASSIFIER_NO} />
      </Field>
    </>
  )
}

const ScoreFields = ({ draft, onConfigPatch }: { draft: ClassifierDraft; onConfigPatch: WorkflowClassifierFieldsProps['onConfigPatch'] }) => {
  const { t } = useTranslation('workflows')
  const setBand = (index: number, change: Partial<ClassifierDraft['bands'][number]>) =>
    onConfigPatch({
      bands: draft.bands.map((band, current) => (current === index ? { ...band, ...change } : band)),
    })
  return (
    <>
      <div className="grid gap-2">
        <span className={fieldLabelClass}>{t('classify.levels')}</span>
        <span className={helpClass}>{t('classify.levelsHelp')}</span>
        {draft.levels.map((level, index) => (
          <div className="flex items-center gap-2" key={index}>
            <span className="w-4 shrink-0 text-center text-xs text-[var(--muted)]">{index + 1}</span>
            <input
              aria-label={t('classify.levelName', { index: index + 1 })}
              className={inputClass}
              maxLength={200}
              onChange={(event) => onConfigPatch({
                levels: draft.levels.map((current, position) => (position === index ? event.target.value : current)),
              })}
              value={level}
            />
            <button
              aria-label={t('classify.removeLevel', { index: index + 1 })}
              className={iconButtonClass}
              disabled={draft.levels.length <= WORKFLOW_CLASSIFIER_LIMITS.minLevels}
              onClick={() => onConfigPatch({ levels: draft.levels.filter((_, position) => position !== index) })}
              type="button"
            >
              <FontAwesomeIcon className="text-[12px]" icon={faTrashCan} />
            </button>
          </div>
        ))}
        <button
          className={addButtonClass}
          disabled={draft.levels.length >= WORKFLOW_CLASSIFIER_LIMITS.maxLevels}
          onClick={() => onConfigPatch({ levels: [...draft.levels, ''] })}
          type="button"
        >
          <FontAwesomeIcon className="text-[10px]" icon={faPlus} />
          {t('classify.addLevel')}
        </button>
      </div>

      <div className="grid gap-2">
        <span className={fieldLabelClass}>{t('classify.bands')}</span>
        <span className={helpClass}>{t('classify.bandsHelp')}</span>
        {draft.bands.map((band, index) => (
          <div
            className={outcomeGroupClass}
            data-classifier-outcome={band.id}
            key={band.id || index}
          >
            <div className="flex items-center gap-2">
              <input
                aria-label={t('classify.bandName', { index: index + 1 })}
                className={inputClass}
                maxLength={WORKFLOW_CLASSIFIER_LIMITS.outcomeLabel}
                onChange={(event) => setBand(index, { label: event.target.value })}
                value={band.label}
              />
              <button
                aria-label={t('classify.removeOutcome', { outcome: band.label || index + 1 })}
                className={iconButtonClass}
                disabled={draft.bands.length <= 1}
                onClick={() => onConfigPatch({
                  bands: draft.bands.filter((_, current) => current !== index),
                  stopOutcomes: withoutStopped(draft, band.id),
                })}
                type="button"
              >
                <FontAwesomeIcon className="text-[12px]" icon={faTrashCan} />
              </button>
            </div>
            <div className="flex items-center gap-2">
              <span className="shrink-0 text-xs text-[var(--muted)]">{t('classify.bandFrom')}</span>
              <input
                aria-label={t('classify.bandFromFor', { outcome: band.label || index + 1 })}
                className={narrowInputClass}
                // The first range always starts the scale.
                disabled={index === 0}
                max={99}
                min={0}
                onChange={(event) => setBand(index, { from: clampWhole(event.target.value, 0, 99) })}
                type="number"
                value={band.from}
              />
              <span className="whitespace-nowrap text-xs text-[var(--muted)]">
                {t('classify.bandUpTo', { value: draft.bands[index + 1]?.from ?? 100 })}
              </span>
            </div>
            <OutcomeThen
              draft={draft}
              label={band.label || String(index + 1)}
              onConfigPatch={onConfigPatch}
              outcomeId={band.id}
            />
          </div>
        ))}
        <button
          className={addButtonClass}
          disabled={draft.bands.length >= WORKFLOW_CLASSIFIER_LIMITS.maxBands}
          onClick={() => {
            const last = draft.bands[draft.bands.length - 1]
            onConfigPatch({
              bands: [
                ...draft.bands,
                {
                  from: last ? Math.min(99, Math.round((last.from + 100) / 2)) : 0,
                  id: nextOutcomeId(draft.bands.map((band) => band.id), 'band'),
                  label: t('classify.presetBand', { index: draft.bands.length + 1 }),
                },
              ],
            })
          }}
          type="button"
        >
          <FontAwesomeIcon className="text-[10px]" icon={faPlus} />
          {t('classify.addBand')}
        </button>
      </div>
    </>
  )
}

export const WorkflowClassifierFields = ({ config, onConfigPatch }: WorkflowClassifierFieldsProps) => {
  const { t } = useTranslation('workflows')
  const draft = readClassifierDraft(config)
  const outcomes = listWorkflowClassifierOutcomes(config)
  const continuing = outcomes.filter((outcome) => !outcome.stops).length
  const problems = classifierConfigProblems(config)

  return (
    <div className="grid gap-4">
      <Field label={t('classify.question')}>
        <textarea
          className={`${inputClass} min-h-20 resize-y`}
          maxLength={WORKFLOW_CLASSIFIER_LIMITS.instructions}
          onChange={(event) => onConfigPatch({ instructions: event.target.value })}
          placeholder={t('classify.questionPlaceholder')}
          value={draft.instructions}
        />
      </Field>

      <div className="grid gap-1.5">
        <span className={fieldLabelClass}>{t('classify.answerType')}</span>
        <TabBar<WorkflowClassifierKind>
          ariaLabel={t('classify.answerType')}
          fullWidth
          items={WORKFLOW_CLASSIFIER_KINDS.map((kind) => ({
            label: t(`classify.kind.${kind}`),
            testId: `classifier-kind-${kind}`,
            value: kind,
          }))}
          onChange={(kind) => {
            if (kind !== draft.kind) onConfigPatch(switchClassifierKindPatch(kind))
          }}
          role="radiogroup"
          size="sm"
          value={draft.kind}
        />
        <span className={helpClass}>{t(`classify.kindHelp.${draft.kind}`)}</span>
      </div>

      <Field help={t('classify.sourceHelp')} label={t('classify.source')}>
        <input
          className={inputClass}
          onChange={(event) => onConfigPatch({ source: event.target.value })}
          placeholder="{{steps.<id>.output}}"
          value={draft.source}
        />
      </Field>

      {draft.kind === 'choice' ? <ChoiceFields draft={draft} onConfigPatch={onConfigPatch} /> : null}
      {draft.kind === 'yes_no' ? <YesNoFields draft={draft} onConfigPatch={onConfigPatch} /> : null}
      {draft.kind === 'score' ? <ScoreFields draft={draft} onConfigPatch={onConfigPatch} /> : null}

      <div className={helpClass} data-testid="classifier-paths-summary">
        {t('classify.pathsSummary', { count: continuing })}
        {outcomes.length > continuing ? ` · ${t('classify.stopsSummary', { count: outcomes.length - continuing })}` : ''}
      </div>

      {problems.map((problem) => (
        <Notice key={problem} size="sm" tone="warning">
          {t(`classify.problem.${problem}`)}
        </Notice>
      ))}
    </div>
  )
}
