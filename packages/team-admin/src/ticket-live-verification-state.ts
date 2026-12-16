import type { Prisma } from '@prisma/client'
import { LiveVerificationProofSchema, LiveVerificationTargetSchema } from '@nessie/schemas'
import { projectInTeamWhere } from './project-structure.js'

export const liveVerificationSandboxWhere = (teamId: string, projectId: string, boardId: string) => ({
  id: boardId, projectId, archivedAt: null, managedSourceId: null,
  project: { id: projectId, deletedAt: null, archivedAt: null, AND: [projectInTeamWhere(teamId)] },
}) satisfies Prisma.BoardWhereInput

export const readTicketVerification = async (db: Prisma.TransactionClient, taskId: string) => {
  const ticket = await db.task.findUnique({
    where: { id: taskId }, select: {
      id: true, projectId: true, organizationId: true, status: true, archivedAt: true,
      liveVerificationRequired: true, liveVerificationRevision: true, liveVerification: true,
      project: { select: { liveVerificationRequired: true, liveVerificationTarget: true,
        liveVerificationTargetRevision: true } },
    },
  })
  if (!ticket?.projectId || !ticket.project) return null
  const { project } = ticket
  const required = ticket.liveVerificationRequired || project.liveVerificationRequired
  if (!required) return null
  const target = LiveVerificationTargetSchema.safeParse(project.liveVerificationTarget).data
  const proof = LiveVerificationProofSchema.safeParse(ticket.liveVerification).data
  const current = proof?.projectId === ticket.projectId && proof.evalRevision === ticket.liveVerificationRevision
    && proof.targetRevision === project.liveVerificationTargetRevision
  return {
    ...ticket, projectId: ticket.projectId, target, targetRevision: project.liveVerificationTargetRevision,
    proof: current ? proof : undefined,
  }
}

export const isLiveCompletionDenied = async (db: Prisma.TransactionClient, taskId: string) => {
  const ticket = await readTicketVerification(db, taskId)
  return !!ticket && ticket.status !== 'done' && (!ticket.target || ticket.proof?.state !== 'verified')
}
