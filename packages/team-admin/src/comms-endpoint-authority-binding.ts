import type { Prisma } from '@prisma/client'
import { z } from 'zod'

/** Stable product pointers only. The referenced source must still pass original custody admission. */
export const CommsEndpointAuthorityBindingSchema = z.object({
  endpointId: z.string().uuid(), organizationId: z.string().uuid(), teamId: z.string().uuid(),
  agentId: z.string().uuid(), accessId: z.string().uuid(), grantRevision: z.number().int().nonnegative(),
  provider: z.enum(['email', 'sms', 'facebook', 'instagram', 'web', 'apple_business']),
  monitorRevision: z.number().int().nonnegative().nullable(),
  mailboxId: z.string().uuid().nullable(), mailboxRevision: z.number().int().nonnegative().nullable(),
}).strict()
export type CommsEndpointAuthorityBinding = z.infer<typeof CommsEndpointAuthorityBindingSchema>

export const parseCommsEndpointAuthorityBinding = (value: unknown): CommsEndpointAuthorityBinding | null => {
  const parsed = CommsEndpointAuthorityBindingSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

export const readCommsEndpointAuthorityBinding = async (
  db: Pick<Prisma.TransactionClient, 'commsEndpointAgentAccess'>, input: { endpointId: string; agentId: string },
): Promise<CommsEndpointAuthorityBinding | null> => {
  const row = await db.commsEndpointAgentAccess.findUnique({ where: { endpointId_agentId: {
    endpointId: input.endpointId, agentId: input.agentId } }, select: {
    id: true, agentId: true, questionRevision: true, organizationId: true,
    endpoint: { select: { id: true, organizationId: true, teamId: true, provider: true,
      monitorAuthorityRevision: true, mailboxConnectionId: true,
    mailboxConnection: { select: { ownershipRevision: true } } } },
  } })
  if (!row || row.organizationId !== row.endpoint.organizationId) return null
  return parseCommsEndpointAuthorityBinding({ endpointId: row.endpoint.id, organizationId: row.organizationId,
    teamId: row.endpoint.teamId, agentId: row.agentId, accessId: row.id, grantRevision: row.questionRevision,
    provider: row.endpoint.provider,
    monitorRevision: row.endpoint.provider === 'email' ? row.endpoint.monitorAuthorityRevision : null,
    mailboxId: row.endpoint.mailboxConnectionId,
    mailboxRevision: row.endpoint.mailboxConnection?.ownershipRevision ?? null })
}

export const matchesCommsEndpointAuthorityBinding = (expected: CommsEndpointAuthorityBinding,
    current: unknown): boolean => {
  const parsed = parseCommsEndpointAuthorityBinding(current)
  return parsed !== null && JSON.stringify(expected) === JSON.stringify(parsed)
}

/** A missing pin is allowed only for legacy local work, never a bound wake or question. */
export const commsEndpointAuthorityBindingAllowed = async (
  db: Pick<Prisma.TransactionClient, 'commsEndpointAgentAccess' | 'organization'>,
  input: { endpointId: string; agentId: string; organizationId: string; teamId: string;
    expectedBinding?: CommsEndpointAuthorityBinding | null },
): Promise<boolean> => {
  if (input.expectedBinding === undefined) return true
  if (input.expectedBinding === null) {
    const organization = await db.organization.findUnique({ where: { id: input.organizationId },
      select: { externalOrgId: true } })
    return organization !== null && organization.externalOrgId === null
  }
  const expected = input.expectedBinding
  return expected.endpointId === input.endpointId && expected.agentId === input.agentId
    && expected.organizationId === input.organizationId && expected.teamId === input.teamId
    && matchesCommsEndpointAuthorityBinding(expected, await readCommsEndpointAuthorityBinding(db, input))
}
