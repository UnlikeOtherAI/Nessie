import type { RunStageAttempt, RunStageTiming } from '../../../facades/usage/types'

/**
 * The Run details Timing section's rows, in the order the run lived them:
 * picked up, deciding who answers, waiting to start, getting ready, each model
 * call, and saving and sending the reply. Words are translation keys in the
 * `operations` namespace; a value that is itself a key is translated first.
 */
export type RunTimingText = { key: string; values?: Record<string, string | { key: string }> }

export type RunTimingLine = {
  id: string
  label: RunTimingText
  details: RunTimingText[]
  /** A main call's bounded prompt sections: the memory block against its budget, then each section. */
  group?: { label: RunTimingText; rows: RunTimingText[] }
  durationMs: number
}

/** The sections the run's memory budget touches, as the worker labels them (`PROMPT_SECTION_LABELS`). */
const MEMORY_SECTIONS = ['memory_cards', 'memory_procedures', 'memory_thoughts', 'memory_learned'] as const
const PROMPT_SECTIONS = [...MEMORY_SECTIONS, 'todo_facts', 'admitted_checkpoint'] as const

const promptSectionGroup = (attempt: RunStageAttempt, format: RunTimingFormat): RunTimingLine['group'] => {
  if (attempt.memoryBudgetTokens === undefined) return undefined
  const tokens = attempt.promptTokensByAdapter ?? {}
  const memory = MEMORY_SECTIONS.reduce((sum, section) => sum + (tokens[section] ?? 0), 0)
  return {
    label: { key: 'runTiming.memory.total',
      values: { budget: format.count(attempt.memoryBudgetTokens), tokens: format.count(memory) } },
    rows: PROMPT_SECTIONS.map((section) => ({
      key: `runTiming.memory.section.${section}`, values: { tokens: format.count(tokens[section] ?? 0) },
    })),
  }
}

export type RunTimingFormat = {
  duration: (ms: number) => string
  count: (value: number) => string
}

const span = (from: number, to: number): number => Math.max(0, Math.round(to - from))

/** "850 ms", "1.2 s", "2 min": a stage's length in the reader's own number format. */
export const formatStageDuration = (ms: number, locale: string): string => {
  const unit = (value: number, name: 'millisecond' | 'second' | 'minute', digits = 0) => new Intl.NumberFormat(
    locale, { maximumFractionDigits: digits, style: 'unit', unit: name, unitDisplay: 'narrow' },
  ).format(value)
  if (ms < 1000) return unit(Math.round(ms), 'millisecond')
  if (ms < 60_000) return unit(ms / 1000, 'second', 1)
  return unit(ms / 60_000, 'minute', 1)
}

const callLine = (attempt: RunStageAttempt, index: number, format: RunTimingFormat): RunTimingLine => {
  const details: RunTimingText[] = [
    { key: 'runTiming.startedAt', values: { at: format.duration(Math.max(0, attempt.dispatchedMs)) } },
  ]
  const pickedUpMs = attempt.leasedMs ?? attempt.acceptedMs
  if (pickedUpMs !== undefined) {
    details.push({
      key: 'runTiming.computerTook',
      values: { wait: format.duration(span(attempt.dispatchedMs, pickedUpMs)) },
    })
  }
  if (attempt.firstFrameMs !== undefined) {
    details.push({
      key: 'runTiming.firstOutput',
      values: { wait: format.duration(span(attempt.acceptedMs ?? attempt.dispatchedMs, attempt.firstFrameMs)) },
    })
  }
  if (attempt.generationMs !== undefined) {
    details.push({ key: 'runTiming.modelTime', values: { time: format.duration(attempt.generationMs) } })
  }
  const promptTokens = Object.values(attempt.promptTokensByAdapter ?? {}).reduce((sum, value) => sum + value, 0)
  if (promptTokens > 0) {
    details.push({ key: 'runTiming.promptTokens', values: { tokens: format.count(promptTokens) } })
  }
  const group = promptSectionGroup(attempt, format)
  return {
    id: `call-${index}`,
    label: {
      key: `runTiming.call.${attempt.purpose ?? 'unfinished'}`,
      values: { lane: { key: `runTiming.lane.${attempt.lane}` } },
    },
    details,
    ...(group ? { group } : {}),
    durationMs: span(attempt.dispatchedMs, attempt.resultMs),
  }
}

export const runTimingLines = (stages: RunStageTiming, format: RunTimingFormat): RunTimingLine[] => {
  const line = (id: string, from: number, to: number): RunTimingLine =>
    ({ id, label: { key: `runTiming.stage.${id}` }, details: [], durationMs: span(from, to) })
  const lines: RunTimingLine[] = []
  const runCreatedMs = stages.runCreatedMs ?? stages.decidedMs
  if (stages.decideClaimedMs !== undefined) {
    lines.push(line('pickedUp', 0, stages.decideClaimedMs))
    lines.push(line('deciding', stages.decideClaimedMs, runCreatedMs ?? stages.decideClaimedMs))
  }
  lines.push(line('queued', runCreatedMs ?? 0, stages.runClaimedMs))
  if (stages.setupDoneMs !== undefined) lines.push(line('setup', stages.runClaimedMs, stages.setupDoneMs))
  stages.attempts.forEach((attempt, index) => lines.push(callLine(attempt, index, format)))
  if (stages.deliveryUnmeasured) return lines
  const lastStep = Math.max(
    stages.runClaimedMs,
    stages.setupDoneMs ?? stages.runClaimedMs,
    ...stages.attempts.map((attempt) => attempt.resultMs),
  )
  lines.push(line('delivering', lastStep, stages.deliveredMs))
  return lines
}
