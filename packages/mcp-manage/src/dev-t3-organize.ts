import type { DevThreadLink, Prisma } from '@prisma/client'
import type { T3SessionRow, T3ThreadOrganize, T3ThreadOrganizeResult } from '@nessie/schemas'
import { DevT3Error, DevT3Refusal, type DevT3Client } from './dev-t3-client.js'
import { observeDevThread } from './dev-thread-log.js'

type Page = Awaited<ReturnType<DevT3Client['read']>>

export const t3ThreadWorking = (thread: Page['thread']) =>
  ['preparing', 'queued', 'starting', 'running', 'waiting'].includes(thread.status)
    || Boolean(thread.activeRunId)

export async function changeDevT3Thread(db: Prisma.TransactionClient, client: DevT3Client, input: T3ThreadOrganize,
  page: Page, link: DevThreadLink, previous?: T3SessionRow): Promise<T3ThreadOrganizeResult> {
  const { thread } = page
  if (thread.readOnly || thread.projectId !== link.remoteProjectId) return { ok: false, code: 'gone' }
  try {
    await client.organizeThread(thread.threadId, input, thread.group?.id)
    const next = await client.read(thread.threadId, { limit: 1 }, 50)
    if (next.thread.projectId !== thread.projectId) return { ok: false, code: 'unknown' }
    const observedAt = new Date().toISOString()
    const state = observeDevThread(link, next).snapshot
    const pinned = Boolean(next.thread.pinned)
    if (input.action === 'pin' || input.action === 'unpin') state.organizeState.pinned = pinned
    await db.devThreadLink.updateMany({ where: { id: link.id, threadId: thread.threadId,
      teamId: link.teamId, organizationId: link.organizationId }, data: { ...state, title: link.title } })
    return { ok: true, observedAt, row: { ...previous, ...state.organizeState, id: thread.threadId,
      title: (previous?.title ?? link.title).slice(0, 280), updatedAt: next.thread.updatedAt,
      ...(input.action === 'pin' || input.action === 'unpin' ? { pinned, pinnedAt: pinned ? observedAt : null } : {}),
      running: t3ThreadWorking(next.thread),
      // Drop the old shelf hint. Current state determines the new shelf.
      section: undefined,
    } }
  } catch (error) {
    if (error instanceof DevT3Refusal) {
      switch (error.code) {
        case 'groups_unsupported': case 'organize_unsupported': return { ok: false, code: error.code }
        case 'capability_denied': case 'thread_not_writable': return { ok: false, code: 'denied' }
        case 'thread_not_found': return { ok: false, code: 'gone' }
        default: return { ok: false, code: 'refused' }
      }
    }
    if (error instanceof DevT3Error) return { ok: false, code: 'unknown' }
    throw error
  }
}
