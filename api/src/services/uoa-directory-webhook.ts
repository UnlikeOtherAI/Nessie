import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { invalidateUoaLiveCaches } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import { teamScope } from '@nessie/team-admin'
import type { WsScope } from '@nessie/schemas'

export const UoaDirectoryEventSchema = z.object({
  id: z.string().uuid(), version: z.literal(1), type: z.literal('person.changed'),
  occurredAt: z.string().datetime(), domain: z.string().min(1).max(253),
  organizationId: z.string().min(1).max(200), teamId: z.string().min(1).max(200),
  subject: z.string().min(1).max(200),
}).strict()
export type UoaDirectoryEvent = z.infer<typeof UoaDirectoryEventSchema>

/** Verify the original bytes before JSON parsing; old and future signatures fail closed. */
export const verifyUoaDirectorySignature = (input: {
  rawBody: Buffer; timestamp: unknown; signature: unknown; secret: string; now?: number
}): boolean => {
  if (input.secret.length < 32 || typeof input.timestamp !== 'string'
    || typeof input.signature !== 'string' || !/^\d{10}$/.test(input.timestamp)
    || !/^[a-f0-9]{64}$/.test(input.signature)) return false
  const seconds = Number(input.timestamp)
  if (Math.abs((input.now ?? Date.now()) / 1_000 - seconds) > 300) return false
  const expected = createHmac('sha256', input.secret).update(`${input.timestamp}.`).update(input.rawBody).digest()
  return timingSafeEqual(expected, Buffer.from(input.signature, 'hex'))
}

type DirectoryPublisher = {
  publishWs(scopes: WsScope[], message: {
    event: string; data: unknown; ts: string; idempotencyKey: string
  }): Promise<unknown>
  publishUoaChange(organizationId: string | null): Promise<void>
}

/** Exact reference event; each reader independently resolves the current UOA record. */
export const acceptUoaDirectoryEvent = async (
  input: { event: UoaDirectoryEvent; domain: string; prisma: PrismaClient; realtime: DirectoryPublisher },
): Promise<void> => {
  if (input.event.domain !== input.domain) throw new Error('UOA_DIRECTORY_DOMAIN_MISMATCH')
  invalidateUoaLiveCaches(input.event.organizationId)
  // Other processes hold decisions for up to thirty minutes; tell them too.
  await input.realtime.publishUoaChange(input.event.organizationId).catch(() => undefined)
  const teams = await input.prisma.team.findMany({ where: {
    externalOrgId: input.event.organizationId, externalTeamId: input.event.teamId,
    project: { organization: { externalOrgId: input.event.organizationId } },
  }, select: { id: true, project: { select: { organizationId: true } } } })
  for (const team of teams) {
    await input.realtime.publishWs([teamScope(team.project.organizationId, team.id)], {
      event: 'directory.updated', data: { kind: 'person', id: input.event.subject },
      ts: input.event.occurredAt,
      idempotencyKey: `uoa-directory:${input.event.id}:${team.id}`,
    })
  }
}
