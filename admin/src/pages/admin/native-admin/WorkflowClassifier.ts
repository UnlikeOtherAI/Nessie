import {
  WORKFLOW_CLASSIFIER_KINDS, WORKFLOW_CLASSIFIER_LIMITS as limits, WORKFLOW_CLASSIFIER_NO,
  WORKFLOW_CLASSIFIER_UNSURE, WORKFLOW_CLASSIFIER_YES, listWorkflowClassifierOutcomes,
} from '@nessie/schemas'
import type { TFunction } from 'i18next'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import {
  classifierConfigProblems, nextOutcomeId, outcomeStopsPatch, readClassifierDraft,
  switchClassifierKindPatch, withoutStopped,
} from '../../../lib/workflow-designer/classifier'
import { pick, textField } from './AdminFields'

type Config = Record<string, unknown>
export function classifierFields(t: TFunction<'workflows'>, config: Config, patch: (change: Config) => void,
  projected = false): AdminItem[] {
  const draft = readClassifierDraft(config)
  const { options, levels, bands } = draft
  const items: AdminItem[] = [
    textField('instructions', t('classify.question'), draft.instructions, instructions => patch({ instructions }),
      { kind: 'area', placeholder: t('classify.questionPlaceholder') }),
    pick('answer-type', t('classify.answerType'), draft.kind, WORKFLOW_CLASSIFIER_KINDS.map(value =>
      ({ value, label: t('classify.kind.' + value) })), kind => {
      if (draft.kind !== kind) patch(switchClassifierKindPatch(kind))
    }),
    { id: 'kind-help', kind: 'notice', label: t('classify.kindHelp.' + draft.kind) },
  ]
  if (!projected) items.push(textField('source', t('classify.source'), draft.source, source => patch({ source }),
    { detail: t('classify.sourceHelp') }))
  const percent = (id: string, label: string, value: number, min: number, max: number, set: (n: number) => void) =>
    pick(id, label, String(value), Array.from({ length: max - min + 1 }, (_, index) =>
      ({ value: String(index + min), label: (index + min) + '%' })), next => set(Number(next)))
  function outcome(id: string, name: string) {
    items.push(pick('then-' + id, t('classify.thenFor', { outcome: name }),
      draft.stopOutcomes.includes(id) ? 'stop' : 'continue', [
        { value: 'continue', label: t('classify.thenContinue') }, { value: 'stop', label: t('classify.thenStop') },
      ], next => patch(outcomeStopsPatch(draft, id, next === 'stop'))))
  }
  if (draft.kind === 'choice') {
    options.forEach((option, index) => {
      const update = (change: Partial<typeof option>) => patch({ options: options.map((entry, position) =>
        position === index ? { ...entry, ...change } : entry) })
      const name = option.label || String(index + 1)
      items.push(textField('option-' + option.id, t('classify.outcomeName', { index: index + 1 }),
        option.label, label => update({ label }), { limit: limits.outcomeLabel }),
      textField('when-' + option.id, t('classify.outcomeWhen', { outcome: name }), option.description,
        description => update({ description }), { limit: limits.description, placeholder: t('classify.outcomeWhenPlaceholder') }))
      outcome(option.id, name)
      items.push({ id: 'delete-' + option.id, kind: 'button', label: t('classify.removeOutcome', { outcome: name }),
        danger: true, disabled: options.length <= limits.minOptions, run: () => patch({
          options: options.filter(entry => entry !== option), stopOutcomes: withoutStopped(draft, option.id),
        }) })
    })
    items.push({ id: 'add-choice', kind: 'button', label: t('classify.addOutcome'),
      disabled: options.length >= limits.maxOptions, run: () => patch({ options: [...options, {
        description: '', id: nextOutcomeId(options.map(option => option.id), 'option'),
        label: t('classify.presetOption', { index: options.length + 1 }),
      }] }) },
    percent('confidence', t('classify.minimumConfidence'), draft.minimumConfidence, 0, 100,
      minimumConfidence => patch({ minimumConfidence, ...(minimumConfidence > 0 ? {}
        : { stopOutcomes: withoutStopped(draft, WORKFLOW_CLASSIFIER_UNSURE) }) })),
    { id: 'confidence-help', kind: 'notice', label: t('classify.minimumConfidenceHelp') })
    if (draft.minimumConfidence > 0) outcome(WORKFLOW_CLASSIFIER_UNSURE, t('classify.unsure'))
  } else if (draft.kind === 'yes_no') {
    items.push(percent('threshold', t('classify.threshold'), draft.threshold, 1, 99, threshold => patch({ threshold })),
      { id: 'threshold-help', kind: 'notice', label: t('classify.thresholdHelp') },
      ...(['yesMeans', 'noMeans'] as const).map(key => textField(key, t('classify.' + key), draft[key],
        value => patch({ [key]: value }), { limit: limits.description, placeholder: t('classify.' + key + 'Placeholder') })))
    outcome(WORKFLOW_CLASSIFIER_YES, t('classify.yes'))
    outcome(WORKFLOW_CLASSIFIER_NO, t('classify.no'))
  } else {
    items.push({ id: 'levels', kind: 'notice', label: t('classify.levelsHelp') })
    levels.forEach((level, index) => items.push(
      textField('level-' + levels.length + '-' + index, t('classify.levelName', { index: index + 1 }),
        level, next => patch({ levels: levels.map((value, i) => i === index ? next : value) })),
      { id: 'delete-level-' + index, kind: 'button', label: t('classify.removeLevel', { index: index + 1 }),
        disabled: levels.length <= limits.minLevels, danger: true,
        run: () => patch({ levels: levels.filter((_, i) => i !== index) }) }))
    items.push({ id: 'add-level', kind: 'button', label: t('classify.addLevel'),
      disabled: levels.length >= limits.maxLevels, run: () => patch({ levels: [...levels, ''] }) },
    { id: 'bands', kind: 'notice', label: t('classify.bandsHelp') })
    bands.forEach((band, index) => {
      const update = (change: Partial<typeof band>) => patch({ bands: bands.map((entry, position) =>
        position === index ? { ...entry, ...change } : entry) })
      const name = band.label || String(index + 1)
      items.push(textField('band-' + band.id, t('classify.bandName', { index: index + 1 }),
        band.label, label => update({ label }), { limit: limits.outcomeLabel }))
      if (index) items.push(percent('from-' + band.id, t('classify.bandFromFor', { outcome: name }),
        band.from, 0, 99, from => update({ from })))
      items.push({ id: 'until-' + band.id, kind: 'row', label: t('classify.bandFrom') + ' ' + band.from,
        detail: t('classify.bandUpTo', { value: bands[index + 1]?.from ?? 100 }) })
      outcome(band.id, name)
      items.push({ id: 'delete-' + band.id, kind: 'button', label: t('classify.removeOutcome', { outcome: name }),
        danger: true, disabled: bands.length <= 1, run: () => patch({
          bands: bands.filter(entry => entry !== band).map((entry, i) => i ? entry : { ...entry, from: 0 }),
          stopOutcomes: withoutStopped(draft, band.id),
        }) })
    })
    const last = bands[bands.length - 1]
    items.push({ id: 'add-band', kind: 'button', label: t('classify.addBand'), disabled: bands.length >= limits.maxBands,
      run: () => patch({ bands: [...bands, { from: last ? Math.min(99, Math.round((last.from + 100) / 2)) : 0,
        id: nextOutcomeId(bands.map(band => band.id), 'band'), label: t('classify.presetBand', { index: bands.length + 1 }),
      }] }) })
  }
  const outcomes = listWorkflowClassifierOutcomes(config)
  const count = outcomes.filter(entry => !entry.stops).length
  items.push({ id: 'paths', kind: 'row', label: t('classify.pathsSummary', { count }),
    detail: count < outcomes.length ? t('classify.stopsSummary', { count: outcomes.length - count }) : undefined })
  for (const problem of classifierConfigProblems(config)) items.push({
    id: 'problem-' + problem, kind: 'notice', tone: 'warning', label: t('classify.problem.' + problem),
  })
  return items
}
