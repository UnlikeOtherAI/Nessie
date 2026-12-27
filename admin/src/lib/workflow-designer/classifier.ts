import {
  WORKFLOW_CLASSIFIER_DEFAULT_THRESHOLD,
  WORKFLOW_CLASSIFIER_KINDS,
  WORKFLOW_CLASSIFIER_NO,
  WORKFLOW_CLASSIFIER_UNSURE,
  WORKFLOW_CLASSIFIER_YES,
  WORKFLOW_CLASSIFY_STEP_TYPE,
  listWorkflowClassifierOutcomes,
  listWorkflowClassifierPorts,
  type WorkflowClassifierKind,
} from '@nessie/schemas'

import i18n from '../../i18n/i18n'
import { isRecord } from './json'
import type { WorkflowCanvasNode, WorkflowConnection } from './types'

/**
 * The designer's view of a classify step. The step's contract — which
 * outcomes exist, what the decision model is asked — is `@nessie/schemas`
 * `workflow-classifier.ts`; this file only reads a config a person is still
 * typing into and writes the edits the inspector makes.
 */

/** Every classifier node has one source: the step type itself. */
export const CLASSIFIER_SOURCE_ID = WORKFLOW_CLASSIFY_STEP_TYPE

export type ClassifierOption = { description: string; id: string; label: string }
export type ClassifierBand = { from: number; id: string; label: string }

export type ClassifierDraft = {
  bands: ClassifierBand[]
  instructions: string
  kind: WorkflowClassifierKind
  levels: string[]
  minimumConfidence: number
  noMeans: string
  options: ClassifierOption[]
  source: string
  stopOutcomes: string[]
  threshold: number
  yesMeans: string
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const whole = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

export const readClassifierKind = (config: Record<string, unknown>): WorkflowClassifierKind =>
  (WORKFLOW_CLASSIFIER_KINDS as readonly string[]).includes(text(config.kind))
    ? (config.kind as WorkflowClassifierKind)
    : 'choice'

/** A half-edited config, normalised so the inspector always has a value to show. */
export const readClassifierDraft = (config: Record<string, unknown>): ClassifierDraft => ({
  bands: list(config.bands).flatMap((entry) =>
    isRecord(entry) ? [{ from: whole(entry.from, 0), id: text(entry.id), label: text(entry.label) }] : []),
  instructions: text(config.instructions),
  kind: readClassifierKind(config),
  levels: list(config.levels).map(text),
  minimumConfidence: whole(config.minimumConfidence, 0),
  noMeans: text(config.noMeans),
  options: list(config.options).flatMap((entry) =>
    isRecord(entry)
      ? [{ description: text(entry.description), id: text(entry.id), label: text(entry.label) }]
      : []),
  source: text(config.source),
  stopOutcomes: list(config.stopOutcomes).filter((id): id is string => typeof id === 'string'),
  threshold: whole(config.threshold, WORKFLOW_CLASSIFIER_DEFAULT_THRESHOLD),
  yesMeans: text(config.yesMeans),
})

const translate = (key: string, options?: Record<string, unknown>): string =>
  i18n.t(`classify.${key}`, { ns: 'workflows', ...options })

/** The first unused id of the form `<prefix>-<n>`; an outcome keeps its id through renames. */
export const nextOutcomeId = (taken: string[], prefix: string): string => {
  let index = 1
  while (taken.includes(`${prefix}-${index}`)) index += 1
  return `${prefix}-${index}`
}

/** A removed row frees its id, but another row can still have the suggested name. */
export const nextOutcomeName = (rows: { label: string }[], numbered: (index: number) => string): string => {
  const names = new Set(rows.map(row => row.label.trim()))
  let index = rows.length + 1
  let name = numbered(index)
  // N existing names can occupy at most N consecutive numbered suggestions.
  while (index <= rows.length + names.size && names.has(name.trim())) name = numbered(++index)
  return name
}

/** Split the last range with an unused whole-number start, keeping existing paths and cutoffs. */
export const addClassifierBand = (bands: ClassifierBand[], label: string): ClassifierBand[] => {
  const id = nextOutcomeId(bands.map(band => band.id), 'band')
  for (let index = bands.length - 1; index >= 0; index -= 1) {
    const start = bands[index]!.from
    const end = bands[index + 1]?.from ?? 100
    if (end - start <= 1) continue
    const fresh = { from: Math.round((start + end) / 2), id, label }
    return [...bands.slice(0, index + 1), fresh, ...bands.slice(index + 1)]
  }
  return [{ from: 0, id, label }, ...bands]
}

/** The first start is fixed in the inspector, including after its predecessor is removed. */
export const removeClassifierBand = (bands: ClassifierBand[], index: number): ClassifierBand[] => {
  const remaining = bands.filter((_, current) => current !== index)
  if (remaining[0]) remaining[0] = { ...remaining[0], from: 0 }
  return remaining
}

/** The keys that belong to one answer type; switching type clears the others'. */
const KIND_KEYS = [
  'bands', 'levels', 'minimumConfidence', 'noMeans', 'options', 'stopOutcomes', 'threshold', 'yesMeans',
] as const

/**
 * A starting configuration for an answer type, named in the author's language
 * because the names are what the classifier is asked by and what the card shows.
 */
export const buildClassifierPreset = (kind: WorkflowClassifierKind): Record<string, unknown> => {
  if (kind === 'yes_no') {
    // A gate: yes continues, no ends the workflow there.
    return { kind, stopOutcomes: [WORKFLOW_CLASSIFIER_NO] }
  }
  if (kind === 'score') {
    return {
      bands: [
        { from: 0, id: 'band-1', label: translate('presetBandLow') },
        { from: 50, id: 'band-2', label: translate('presetBandHigh') },
      ],
      kind,
      levels: [translate('presetLevelLow'), translate('presetLevelHigh')],
    }
  }
  return {
    kind: 'choice',
    options: [1, 2].map((index) => ({
      id: `option-${index}`,
      label: translate('presetOption', { index }),
    })),
  }
}

/** The patch that turns a config into another answer type, keeping the question and source. */
export const switchClassifierKindPatch = (kind: WorkflowClassifierKind): Record<string, unknown> => ({
  ...Object.fromEntries(KIND_KEYS.map((key) => [key, undefined])),
  ...buildClassifierPreset(kind),
})

/** The patch that makes an outcome continue or stop. An empty list is dropped from the config. */
export const outcomeStopsPatch = (
  draft: ClassifierDraft,
  outcomeId: string,
  stops: boolean,
): Record<string, unknown> => {
  const remaining = draft.stopOutcomes.filter((id) => id !== outcomeId)
  const next = stops ? [...remaining, outcomeId] : remaining
  return { stopOutcomes: next.length > 0 ? next : undefined }
}

/** Removing an outcome also forgets that it stopped, so a reused id starts clean. */
export const withoutStopped = (draft: ClassifierDraft, outcomeId: string): string[] | undefined => {
  const next = draft.stopOutcomes.filter((id) => id !== outcomeId)
  return next.length > 0 ? next : undefined
}

/** The name a fixed outcome is shown by; an author's outcome shows the name they typed. */
export const classifierOutcomeLabel = (
  outcome: { id: string; label: string },
  kind: WorkflowClassifierKind,
): string => {
  if (kind === 'yes_no' && outcome.id === WORKFLOW_CLASSIFIER_YES) return translate('yes')
  if (kind === 'yes_no' && outcome.id === WORKFLOW_CLASSIFIER_NO) return translate('no')
  if (kind === 'choice' && outcome.id === WORKFLOW_CLASSIFIER_UNSURE) return translate('unsure')
  return outcome.label
}

/**
 * What the save would refuse, as translation keys under `classify.problem`.
 * The server's validator is the authority; this only says so before the save.
 */
export const classifierConfigProblems = (config: Record<string, unknown>): string[] => {
  const draft = readClassifierDraft(config)
  const problems: string[] = []
  if (!draft.instructions.trim()) problems.push('instructions')
  const named = draft.kind === 'choice' ? draft.options : draft.kind === 'score' ? draft.bands : []
  if (named.some((entry) => !entry.label.trim())) problems.push('outcomeNames')
  const labels = named.map((entry) => entry.label.trim()).filter(Boolean)
  if (draft.kind === 'choice' && new Set(labels).size !== labels.length) problems.push('duplicateNames')
  if (draft.kind === 'score') {
    if (draft.levels.some((level) => !level.trim())) problems.push('levels')
    const ascends = draft.bands.every((band, index) =>
      index === 0 ? band.from === 0 : band.from > draft.bands[index - 1]!.from)
    if (!ascends) problems.push('bandOrder')
  }
  if (listWorkflowClassifierPorts(config).length === 0 && listWorkflowClassifierOutcomes(config).length > 0) {
    problems.push('pathOut')
  }
  return problems
}

/**
 * Connections that still leave a connector their node has. Editing a
 * classifier can remove an outcome or make it stop; the connection that left
 * it goes with it rather than lingering as a line from nowhere.
 */
export const pruneClassifierConnections = (
  nodes: WorkflowCanvasNode[],
  connections: WorkflowConnection[],
): WorkflowConnection[] => {
  const portsByNodeId = new Map(
    nodes
      .filter((node) => node.type === 'classifier')
      .map((node) => [node.id, new Set(listWorkflowClassifierPorts(node.config).map((port) => port.id))]),
  )
  const kept = connections.filter((connection) => {
    const ports = portsByNodeId.get(connection.fromNodeId)
    return !ports || (connection.fromPort !== undefined && ports.has(connection.fromPort))
  })
  return kept.length === connections.length ? connections : kept
}
