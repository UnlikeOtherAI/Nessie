import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { readUoaPersonDisplays } from './uoa-person-display.js'

/** The admitted reader of an already entitled set of product-human references. */
export type PersonDisplayContext = {
  organizationId: string
  teamId?: string | null
  identity?: UoaSessionIdentity
}

/**
 * Local profiles belong only to an unbound install. UOA names require the
 * original reader's current selected-team authority; a background job cannot
 * turn its database access into permission to read the IdP directory.
 */
export const readPersonDisplayNames = async (
  prisma: PrismaClient,
  input: PersonDisplayContext & { userIds: readonly string[] },
  deps: { readUoa?: typeof readUoaPersonDisplays } = {},
): Promise<Map<string, string>> => {
  const userIds = [...new Set(input.userIds)]
  if (!userIds.length) return new Map()
  const organization = await prisma.organization.findUnique({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  if (!organization) return new Map()
  if (!organization.externalOrgId) {
    const rows = await prisma.user.findMany({ where: { id: { in: userIds }, uoaSub: null },
      select: { id: true, displayName: true } })
    return new Map(rows.flatMap((row) => row.displayName ? [[row.id, row.displayName] as const] : []))
  }
  if (!input.identity || !input.teamId) return new Map()
  const people = await (deps.readUoa ?? readUoaPersonDisplays)(prisma, {
    organizationId: input.organizationId, teamId: input.teamId, userIds, identity: input.identity,
  })
  return new Map([...people].flatMap(([id, person]) => person.displayName ? [[id, person.displayName] as const] : []))
}
