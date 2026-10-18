import type { Prisma, PrismaClient } from '@prisma/client'
import { commsEndpointAuthorityBindingAllowed, prepareCommsSourceAuthority,
  readCommsQuestionAuthoritySource, type CommsSourceAuthorityDeps } from '@nessie/team-admin'

/** Reading a released answer keeps the answerer's source distinct from the responder's grant. */
export const prepareClientsAnswerSource = async (
  prisma: PrismaClient, input: { questionId: string; organizationId: string; teamId: string },
  deps: CommsSourceAuthorityDeps,
): Promise<((tx: Prisma.TransactionClient) => Promise<boolean>) | null> => {
  const question = await prisma.commsQuestion.findFirst({ where: { id: input.questionId,
    conversation: { organizationId: input.organizationId }, answeredAt: { not: null }, answerNoteId: { not: null } } })
  if (!question?.answerNoteId) return null
  const note = await prisma.commsMessage.findFirst({ where: { id: question.answerNoteId,
    conversationId: question.conversationId, kind: 'note', authorUserId: { not: null } }, select: { authorUserId: true } })
  if (!note?.authorUserId) return null
  const source = readCommsQuestionAuthoritySource(question.answerAuthorizationOrigin)
  const consume = await prepareCommsSourceAuthority(prisma, { organizationId: input.organizationId,
    teamId: input.teamId, userId: note.authorUserId }, source.originalAnswerer, deps)
  return async tx => {
    const current = await tx.commsQuestion.findFirst({ where: { id: question.id,
      answerNoteId: question.answerNoteId, answeredAt: { not: null },
      conversation: { organizationId: input.organizationId } } })
    if (!current || !await commsEndpointAuthorityBindingAllowed(tx, { endpointId: current.endpointId,
      agentId: current.agentId, organizationId: input.organizationId, teamId: input.teamId,
      expectedBinding: source.endpointAuthority })) return false
    const original = readCommsQuestionAuthoritySource(current.answerAuthorizationOrigin)
    if (JSON.stringify(original.endpointAuthority) !== JSON.stringify(source.endpointAuthority)) return false
    await consume(tx, original.originalAnswerer)
    return true
  }
}
