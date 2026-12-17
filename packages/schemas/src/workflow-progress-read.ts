import { WorkflowMonitorSchema, type WorkflowGraphV2 } from './workflow-v2.js'
import { redactDetectedSecrets } from './secret-scan.js'

type ProgressMonitor = WorkflowGraphV2['monitors'][number]
type Entry = { type: string; position: number; title: string | null; text: string | null }
type Page = { nextPosition: number | null; items: Entry[] }
export const progressCriteria = {
  progress: 'Productive work, a normal test or build, or too little information to judge.',
  shell_poll_loop: 'Repeated shell polling without a change of state or an effective wait.',
  cascading_builds: 'Repeated full repository builds when a focused check would answer the question.',
  rabbit_hole: 'Activity is repeatedly following an unrelated line of investigation without progress on the stated task.',
}
export type ProgressConcern = Exclude<keyof typeof progressCriteria, 'progress'> | 'stall'

/** There is no backwards scan, continuation callback, command sender or tool authority here. */
export async function inspectProgress(input: {
  monitor: ProgressMonitor
  afterPosition: number | null
  latest: number
  read: (query: { limit: number; afterPosition: number }, chars: number) => Promise<Page>
  assess: (data: { type: string; text: string }[]) => Promise<ProgressConcern | null>
}) {
  const { tailMessages, maxCharsPerMessage, afterPosition = 0 } = WorkflowMonitorSchema.parse(input.monitor)
  const cursor = Math.max(afterPosition, input.afterPosition ?? 0)
  if (cursor >= input.latest) return { afterPosition: cursor,
    concern: input.afterPosition === null || cursor > input.latest ? null : 'stall' as const }
  const start = Math.max(cursor, input.latest - tailMessages)
  const page = await input.read({ afterPosition: start, limit: tailMessages }, maxCharsPerMessage)
  const delta = page.items.filter(item => item.position > start && item.position <= input.latest)
    .slice(-tailMessages).filter(item => ['command_execution', 'tool_call', 'assistant_message'].includes(item.type))
    .map(item => ({ type: item.type, text: redactDetectedSecrets([item.title, item.text].filter(Boolean)
      .join(' ')).slice(0, maxCharsPerMessage) }))
  const position = Math.max(cursor, Math.min(input.latest, page.nextPosition ?? start))
  return { afterPosition: position, concern: delta.length && position > start ? await input.assess(delta) : null }
}
