import type { Prisma } from '@prisma/client'
import { requireAdmittedTeamScope } from '@nessie/db'

export const commsMessageRequestKey = (clientRequestId: string) => {
  const original = requireAdmittedTeamScope()
  return { organizationId_teamId_clientRequestId: {
    organizationId: original.organizationId, teamId: original.teamId, clientRequestId,
  } } satisfies Prisma.CommsMessageWhereUniqueInput
}

export const commsMetaSendKey = (sendKey: string) => {
  const original = requireAdmittedTeamScope()
  return { organizationId_teamId_sendKey: {
    organizationId: original.organizationId, teamId: original.teamId, sendKey,
  } } satisfies Prisma.CommsMetaCommentWhereUniqueInput
}
