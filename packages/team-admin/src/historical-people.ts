import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { readUoaHistoricalDisplay } from './uoa-profile-authority.js'
import { UoaRosterRejectedError } from './uoa-org-request.js'
import { UoaRosterIdentityError } from './uoa-org-roster.js'

export type HistoricalPerson = {
  id: string; displayName: string | null; avatarAvailable?: boolean
  avatarUrl?: string | null; avatarAttachmentId?: string | null
}
export type HistoricalPeopleViewer = {
  organizationId?: string; userId?: string; uoaIdentity?: UoaSessionIdentity
}
export type HistoricalPeopleDeps = { readDisplay?: typeof readUoaHistoricalDisplay }

export class HistoricalPeopleReadError extends Error {
  constructor(public readonly statusCode: 403 | 503) {
    super(statusCode === 403
      ? 'Sign in with UnlikeOtherAI to read these people.'
      : 'UnlikeOtherAI could not read these people. Please retry.')
    this.name = 'HistoricalPeopleReadError'
  }
}

export const neutralHistoricalPerson = (id: string): HistoricalPerson => ({
  id, displayName: null, avatarAvailable: false, avatarUrl: null, avatarAttachmentId: null,
})

/** Provenance comes from the admitted product record, never a caller-supplied org or latest account link. */
export const loadHistoricalPeople = async (
  prisma: PrismaClient,
  source: { organizationId: string; externalOrgId: string | null },
  userIds: readonly string[],
  viewer: HistoricalPeopleViewer,
  readRemote = true,
  deps: HistoricalPeopleDeps = {},
): Promise<Map<string, HistoricalPerson>> => {
  if (viewer.organizationId && viewer.organizationId !== source.organizationId) throw new HistoricalPeopleReadError(403)
  const ids = [...new Set(userIds)]
  const people = new Map(ids.map((id) => [id, neutralHistoricalPerson(id)]))
  if (ids.length === 0) return people
  if (source.externalOrgId === null) {
    const users = await prisma.user.findMany({ where: { id: { in: ids } },
      select: { id: true, uoaSub: true, displayName: true, avatarUrl: true, avatarAttachmentId: true } })
    for (const user of users) {
      if (user.uoaSub === null) people.set(user.id, { id: user.id, displayName: user.displayName,
        avatarUrl: user.avatarUrl ?? undefined, avatarAttachmentId: user.avatarAttachmentId ?? undefined })
    }
    return people
  }
  if (!source.externalOrgId) throw new HistoricalPeopleReadError(503)
  if (!readRemote || !viewer.userId) return people
  const identity = viewer.uoaIdentity
  if (!identity || identity.organizationId !== source.externalOrgId || identity.tokenVersion === null) {
    throw new HistoricalPeopleReadError(403)
  }
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set([...ids, viewer.userId])] } },
    select: { id: true, uoaSub: true } })
  if (users.find((user) => user.id === viewer.userId)?.uoaSub !== identity.subject) {
    throw new HistoricalPeopleReadError(403)
  }
  const bySubject = new Map<string, string[]>()
  for (const user of users) {
    if (!ids.includes(user.id) || !user.uoaSub) continue
    bySubject.set(user.uoaSub, [...(bySubject.get(user.uoaSub) ?? []), user.id])
  }
  const subjects = [...bySubject.keys()]
  const readDisplay = deps.readDisplay ?? readUoaHistoricalDisplay
  for (let offset = 0; offset < subjects.length; offset += 4) {
    await Promise.all(subjects.slice(offset, offset + 4).map(async (subject) => {
      try {
        const display = await readDisplay({ externalOrgId: source.externalOrgId!, subject, identity })
        if (display.id !== subject) throw new HistoricalPeopleReadError(503)
        for (const id of bySubject.get(subject) ?? []) people.set(id, {
          id, displayName: display.name, avatarAvailable: !display.deleted && Boolean(display.avatar_image_url),
          avatarUrl: null, avatarAttachmentId: null,
        })
      } catch (error) {
        if (error instanceof UoaRosterRejectedError && error.statusCode === 404) return
        if (error instanceof HistoricalPeopleReadError) throw error
        const refused = error instanceof UoaRosterIdentityError
          || error instanceof UoaRosterRejectedError && [401, 403].includes(error.statusCode)
        throw new HistoricalPeopleReadError(refused ? 403 : 503)
      }
    }))
  }
  return people
}

/** Read the binding only after the caller admitted the product record in this organization. */
export const readOrganizationPeople = async (
  prisma: PrismaClient, organizationId: string, ids: readonly string[], viewer: HistoricalPeopleViewer,
  deps: HistoricalPeopleDeps = {},
  readRemote = true,
): Promise<Map<string, HistoricalPerson>> => {
  if (ids.length === 0) return new Map()
  const organization = await prisma.organization.findUnique({ where: { id: organizationId },
    select: { externalOrgId: true } })
  if (!organization) throw new HistoricalPeopleReadError(503)
  return loadHistoricalPeople(prisma, { organizationId, externalOrgId: organization.externalOrgId },
    ids, viewer, readRemote, deps)
}
