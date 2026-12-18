import { WorkflowMonitorSchema, type WorkflowGraphV2 } from './workflow-v2.js'

type ProgressMonitor = WorkflowGraphV2['monitors'][number]
type Entry = { position: number; updatedAt: string }
type Page = { nextPosition: number | null; items: Entry[] }
export const TICKET_WRITER_QUIET_MS = 15 * 60_000

/**
 * An unchanged cursor starts a clock, never a model call. After the full
 * interval, confirm the tail once: T3 can update an item in place without
 * advancing its position. No message content enters the decision or receipt.
 */
export async function inspectProgress(input: {
  monitor?: ProgressMonitor
  previous?: { afterPosition: number; checkedAt: Date; concern: string | null }
  latest: number
  updatedAt: string
  now: number
  read: (query: { limit: number; afterPosition: number }, chars: number) => Promise<Page>
}) {
  const monitor = input.monitor && WorkflowMonitorSchema.parse(input.monitor)
  const { previous, latest, now } = input
  const floor = monitor?.afterPosition ?? 0
  if (latest < floor || previous && latest < previous.afterPosition) return null
  const moved = { afterPosition: latest, concern: null }
  if (!previous || latest > previous.afterPosition || Date.parse(input.updatedAt) > previous.checkedAt.getTime()) {
    return moved
  }
  const minimum = Math.max(TICKET_WRITER_QUIET_MS, (monitor?.intervalSeconds ?? 0) * 1000)
  if (previous.concern === 'stall' || now - previous.checkedAt.getTime() < minimum) return null
  const limit = monitor?.tailMessages ?? 4
  const page = await input.read({ afterPosition: Math.max(floor, latest - limit), limit },
    monitor?.maxCharsPerMessage ?? 50)
  if ((page.nextPosition ?? 0) > latest || page.items.some(item =>
    item.position > latest || Date.parse(item.updatedAt) > previous.checkedAt.getTime())) return moved
  return { afterPosition: latest, concern: 'stall' as const }
}
