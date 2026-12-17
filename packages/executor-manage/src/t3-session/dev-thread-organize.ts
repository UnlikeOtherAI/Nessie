import type { DevThreadLink, Prisma } from '@prisma/client'
import { projectInTeamWhere } from '@nessie/db'
import type { T3ThreadOrganize, T3ThreadOrganizeResult } from '@nessie/schemas'

type Link = Pick<DevThreadLink, 'id' | 'organizationId' | 'teamId' | 'projectId' | 'taskId' | 'role'>
type Failure = Extract<T3ThreadOrganizeResult, { ok: false }>

export const retiresT3Thread = (input: T3ThreadOrganize) =>
  input.action === 'settle' || input.action === 'archive'

export const t3TicketHoldSentence = (ticket: string) =>
  `It is the main session for ${ticket}, which is still in progress or in review. Finish the ticket first.`

export const t3OrganizeFailureText = (failure: Failure) => {
  switch (failure.code) {
    case 'ticket_hold': return t3TicketHoldSentence(failure.ticketHold?.key ?? 'this ticket')
    case 'working': return 'Still working'
    case 'groups_unsupported': return "Thread Groups are unsupported by this computer's T3 Code version or are turned off on that computer."
    case 'organize_unsupported': return "This computer's T3 Code version does not support organizing sessions."
    case 'unknown': return 'The change may still have gone through. Read the session again to check.'
    case 'offline': return 'The computer is offline. Try again when it is back online.'
    case 'refused': return 'T3 Code refused the change.'
    default: return 'No access to this ticket session.'
  }
}

export async function t3TicketOrganizePolicy(db: Prisma.TransactionClient, link: Link) {
  const scope = { organizationId: link.organizationId, teamId: link.teamId, taskId: link.taskId,
    projectId: link.projectId }
  const [task, writer] = await Promise.all([
    db.task.findFirst({ where: { id: link.taskId, organizationId: link.organizationId, projectId: link.projectId,
      project: { is: { ...projectInTeamWhere(link.teamId), deletedAt: null } } },
    select: { title: true, status: true, externalLink: { select: { externalKey: true } } } }),
    db.devTicketWriter.findFirst({ where: { id: link.id, ...scope, source: 't3' },
      select: { releasedAt: true, withdrawnAt: true, workId: true, workUnitId: true } }),
  ])
  const primary = link.role === 'implementer'
  const retired = Boolean(writer?.releasedAt || writer?.withdrawnAt)
  const active = primary && !retired
  const hold = task && active && (task.status === 'in_progress' || task.status === 'review')
    ? { taskId: link.taskId, key: task.externalLink?.externalKey || task.title || link.taskId } : null
  return { task, writer, hold, retired }
}

export function checkT3Organize(
  input: T3ThreadOrganize, policy: Awaited<ReturnType<typeof t3TicketOrganizePolicy>> | null, working: boolean,
): Failure | null {
  if (!retiresT3Thread(input)) return null
  if (policy?.hold) return { ok: false, code: 'ticket_hold', ticketHold: policy.hold }
  if (working) return { ok: false, code: 'working' }
  return null
}
