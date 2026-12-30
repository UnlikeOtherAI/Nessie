import type { DevThreadLink, Prisma } from '@prisma/client'
import { DevT3GroupStateSchema, type T3SessionRow, type T3ThreadOrganize, type T3ThreadOrganizeError,
  type T3ThreadOrganizeResult } from '@nessie/schemas'
import { DevT3Error, DevT3Refusal, t3WorkInFlight, type DevT3Client } from './dev-t3-client.js'
import { observeDevThread } from './dev-thread-log.js'

type Page = Awaited<ReturnType<DevT3Client['read']>>

export const t3ThreadWorking = (thread: Page['thread']) =>
  ['preparing', 'queued', 'starting', 'running', 'waiting'].includes(thread.status)
    || Boolean(thread.activeRunId) || t3WorkInFlight(thread)

export function devT3OrganizeError(error: unknown, sent = false): T3ThreadOrganizeError {
  if (error instanceof DevT3Refusal) {
    switch (error.code) {
      case 'groups_unsupported': case 'groups_disabled': case 'organize_unsupported': case 'access_too_low':
        return error.code
      case 'runtime_mode_escalation_denied': case 'interaction_mode_escalation_denied':
      case 'capability_denied': return 'access_too_low'
      case 'thread_not_writable': return 'denied'
      case 'thread_not_found': return 'gone'
      default: return 'refused'
    }
  }
  if (error instanceof DevT3Error) return error.state === 'signed_out' ? 'denied' : sent ? 'unknown' : 'offline'
  throw error
}

/** Only the bounded mutation belongs inside the locked authority transaction. */
export async function applyDevT3Organize(client: DevT3Client, input: T3ThreadOrganize, page: Page,
  link: DevThreadLink): Promise<T3ThreadOrganizeError | null> {
  const { thread } = page
  if (thread.projectId !== link.remoteProjectId) return 'gone'
  if (thread.readOnly) return 'access_too_low'
  try { await client.organizeThread(thread.threadId, input, thread.group); return null }
  catch (error) { return devT3OrganizeError(error, true) }
}

export async function readBackDevT3Organize(
  db: Prisma.TransactionClient, client: DevT3Client, input: T3ThreadOrganize,
  link: DevThreadLink, failure: T3ThreadOrganizeError | null, previous?: T3SessionRow,
  normalize?: (page: Page) => Promise<Page>,
): Promise<T3ThreadOrganizeResult> {
  const threadId = link.threadId
  if (!threadId) return { ok: false, code: 'gone' }
  try {
    const rawNext = await client.read(threadId, { limit: 1 }, 50, 8_000)
    if (rawNext.thread.projectId !== link.remoteProjectId) return { ok: false, code: failure ?? 'unknown' }
    const next = normalize ? await normalize(rawNext) : rawNext
    const observedAt = new Date().toISOString()
    // The caller read its link before the change. Another change of group may have been decided since.
    const saved = await db.devThreadLink.findUnique({ where: { id: link.id }, select: { groupState: true } })
    const { snapshot: state, groupState } = observeDevThread({ ...link, ...saved }, next)
    const pinned = Boolean(next.thread.pinned)
    if (input.action === 'pin' || input.action === 'unpin') state.organizeState.pinned = pinned
    // Somebody took the session out of its group on purpose. The project default leaves it alone from now on.
    const slept = !failure && (input.action === 'snooze' || input.action === 'unsnooze')
    const decided = input.action === 'ungroup' && !failure && !next.thread.group
      ? { choice: 'none' as const }
      : groupState ?? (slept ? DevT3GroupStateSchema.safeParse(saved?.groupState).data : undefined)
    // Whoever snoozes or wakes the session now means it, also while this Computer does not show its group.
    if (slept && decided?.choice === 'grouped') { delete decided.wake; delete decided.checkedAt }
    if (slept && decided?.choice === 'wanted') delete decided.asked
    await db.devThreadLink.updateMany({ where: { id: link.id, threadId, credentialDigest: link.credentialDigest,
      teamId: link.teamId, organizationId: link.organizationId }, data: {
      ...state, ...(decided ? { groupState: decided } : {}), title: link.title } })
    const row = { ...previous, ...state.organizeState, id: threadId,
      title: (previous?.title ?? link.title).slice(0, 280), updatedAt: next.thread.updatedAt,
      ...(input.action === 'pin' || input.action === 'unpin' ? { pinned, pinnedAt: pinned ? observedAt : null } : {}),
      running: t3ThreadWorking(next.thread), section: undefined,
    }
    return failure ? { ok: false, code: failure, row } : { ok: true, observedAt, row }
  } catch (error) {
    if (error instanceof DevT3Error || error instanceof DevT3Refusal) return { ok: false, code: failure ?? 'unknown' }
    throw error
  }
}
