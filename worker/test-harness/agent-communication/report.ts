/** Evidence output: one JSON line per reply as it lands, and a summary table at the end. */
import { appendFileSync, writeFileSync } from 'node:fs'
import type { CaseResult } from './types.js'

export const REPLAY_CAVEAT = 'Replay keeps the work fixed: it shows how the reply changes, '
  + 'and says nothing about whether the agent would have worked differently.'

export type Reporter = {
  line(result: CaseResult): void
  text(text: string): void
}

export const createReporter = (outPath: string | null): Reporter => {
  if (outPath) writeFileSync(outPath, '')
  const emit = (text: string) => {
    console.log(text)
    if (outPath) appendFileSync(outPath, `${text}\n`)
  }
  return { line: result => emit(JSON.stringify(result)), text: emit }
}

const cell = (value: string, width: number): string =>
  value.length > width ? `${value.slice(0, width - 1)}…` : value.padEnd(width)

const passLabel = (result: CaseResult): string => result.pass === null ? 'n/a' : result.pass ? 'pass' : 'FAIL'

const outcomeLabel = (result: CaseResult): string => {
  if (result.outcome.kind === 'tool_call') return `tool call: ${result.outcome.toolCalls.map(c => c.name).join(', ')}`
  if (result.outcome.kind === 'error') return `error: ${result.outcome.message}`
  if (result.outcome.kind === 'empty') return 'empty reply'
  if (result.judge.status === 'graded') return result.judge.grade.notes
  if (result.judge.status === 'unavailable') return `grade unavailable: ${result.judge.error}`
  return result.judge.reason
}

/** Fixed-width table a person can read in a terminal or paste into a report. */
export const summaryTable = (results: readonly CaseResult[]): string => {
  const header = ['case', 'variant', '#', 'pass', 'chars', 'bare ids', 'op names', 'shape', 'notes']
  const widths = [26, 10, 2, 4, 5, 8, 8, 9, 0]
  const rows = results.map(result => [
    result.case, result.variant, String(result.repeat), passLabel(result),
    String(result.measurements?.characters ?? '-'),
    String(result.measurements?.bareIdentifiers.length ?? '-'),
    String(result.measurements?.operationNames.length ?? '-'),
    result.judge.status === 'graded' ? result.judge.grade.shape : '-',
    outcomeLabel(result).replace(/\s+/gu, ' '),
  ])
  const render = (row: string[]) => row.map((value, index) =>
    widths[index] ? cell(value, widths[index]!) : value).join(' | ')
  const passed = results.filter(result => result.pass === true).length
  const graded = results.filter(result => result.pass !== null).length
  return [
    render(header),
    widths.map(width => '-'.repeat(width || 5)).join('-|-'),
    ...rows.map(render),
    '',
    `${passed} of ${graded} graded replies pass. Grades come from a model and can be wrong; read the replies.`,
    ...(results.some(result => result.mode === 'replay') ? [REPLAY_CAVEAT] : []),
  ].join('\n')
}
