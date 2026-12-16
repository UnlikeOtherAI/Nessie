import type { Prisma } from '@prisma/client'
import { LiveVerificationAuthoritySchema, LiveVerificationProofSchema, LiveVerificationTargetSchema } from '@nessie/schemas'
import { projectInTeamWhere, projectOwningTeamId } from './project-structure.js'

export const liveVerificationSandboxWhere = (teamId: string, projectId: string, boardId: string) => ({
  id: boardId, projectId, archivedAt: null, managedSourceId: null,
  project: { id: projectId, deletedAt: null, archivedAt: null, AND: [projectInTeamWhere(teamId)] },
}) satisfies Prisma.BoardWhereInput

export const readTicketVerification = async (db: Prisma.TransactionClient, taskId: string) => {
  const ticket = await db.task.findUnique({
    where: { id: taskId }, select: {
      id: true, projectId: true, organizationId: true, status: true, archivedAt: true,
      liveVerificationRequired: true, liveVerificationRevision: true, liveVerification: true,
      liveVerificationAuthority: true,
      project: { select: { liveVerificationRequired: true, liveVerificationTarget: true,
        liveVerificationTargetRevision: true, archivedAt: true, deletedAt: true } },
    },
  })
  if (!ticket?.projectId || !ticket.project) return null
  const { project } = ticket
  const required = ticket.liveVerificationRequired || project.liveVerificationRequired
  if (!required) return null
  let target = project.archivedAt || project.deletedAt
    ? undefined : LiveVerificationTargetSchema.safeParse(project.liveVerificationTarget).data
  if (target?.sandbox) {
    const teamId = await projectOwningTeamId(db, ticket.projectId)
    if (!teamId || !await db.board.count({ where: liveVerificationSandboxWhere(
      teamId, target.sandbox.projectId, target.sandbox.boardId,
    ) })) target = undefined
  }
  const proof = LiveVerificationProofSchema.safeParse(ticket.liveVerification).data
  const authority = LiveVerificationAuthoritySchema.safeParse(ticket.liveVerificationAuthority).data
  const current = proof?.projectId === ticket.projectId && proof.evalRevision === ticket.liveVerificationRevision
    && proof.targetRevision === project.liveVerificationTargetRevision
  return {
    ...ticket, projectId: ticket.projectId, target, targetRevision: project.liveVerificationTargetRevision,
    authority: authority?.projectId === ticket.projectId ? authority : undefined,
    proof: current ? proof : undefined,
  }
}

export const isLiveCompletionDenied = async (db: Prisma.TransactionClient, taskId: string) => {
  const ticket = await readTicketVerification(db, taskId)
  return !!ticket && ticket.status !== 'done' && (!ticket.target || ticket.proof?.state !== 'verified')
}
