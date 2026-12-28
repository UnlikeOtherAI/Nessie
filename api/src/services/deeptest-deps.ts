import {
  isUoaGuestRole,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import type { EncryptionKeyRing, UoaOrgRequestDeps } from '@nessie/runtime'
import { selectedTeamIdOf } from '@nessie/db'
import { publishTaskUpdated, taskTeamScope, type LivePersonDisplayResolver } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'

import type { DeepTestServiceDeps } from './deeptest-access.js'
import { listTeamMembers, withUoaRosterSubjectAssertion } from './uoa-org-roster.js'

type ProjectCheck = (actorContext: AuthorizedActionContext, projectId: string) => Promise<boolean>

/** What the server gives DeepTest's services, whichever door the call came through. */
export type DeepTestServerDeps = {
  prisma: PrismaClient
  encryptionKeyRing: EncryptionKeyRing
  personDisplays: LivePersonDisplayResolver
  uoaDeepTestCompliance?: DeepTestServiceDeps['uoaCompliance']
  deepTestIdentity?: DeepTestServiceDeps['deepTestIdentity']
  deepTestClient?: DeepTestServiceDeps['deepTestClient']
  uoaAssuranceResolver?: UoaOrgRequestDeps['assuranceResolver']
  isProjectAccessibleToActor: ProjectCheck
  canActorModifyProject: ProjectCheck
  realtime?: Parameters<typeof publishTaskUpdated>[0] | null
}

export const deepTestServiceDeps = (
  deps: DeepTestServerDeps,
  actorContext: AuthorizedActionContext,
): DeepTestServiceDeps => ({
  prisma: deps.prisma,
  encryptionKeyRing: deps.encryptionKeyRing,
  personDisplays: deps.personDisplays,
  uoaCompliance: deps.uoaDeepTestCompliance ?? null,
  deepTestIdentity: deps.deepTestIdentity ?? null,
  deepTestClient: deps.deepTestClient ?? null,
  projectAccess: async (projectId) => {
    const [read, change] = await Promise.all([
      deps.isProjectAccessibleToActor(actorContext, projectId),
      deps.canActorModifyProject(actorContext, projectId),
    ])
    return { read, change: read && change }
  },
  announceTicket: async (taskId, status) => {
    if (!deps.realtime) return
    await publishTaskUpdated(deps.realtime, [await taskTeamScope(deps.prisma, {
      organizationId: actorContext.tenant.organizationId,
      taskId,
      fallbackTeamId: selectedTeamIdOf(actorContext.tenant),
    })], taskId, status)
  },
  resolveSelectedTeamSubjects: async (ctx) => {
    const team = {
      externalOrgId: ctx.externalOrgId,
      externalTeamId: ctx.externalTeamId,
      id: ctx.teamId,
      name: '',
      organizationId: ctx.organizationId,
    }
    const rosterDeps = await withUoaRosterSubjectAssertion(
      team,
      {
        ...(ctx.uoaIdentity.assuranceCredentialId
          ? { assuranceCredentialId: ctx.uoaIdentity.assuranceCredentialId }
          : {}),
        organizationId: ctx.externalOrgId,
        subject: ctx.uoaIdentity.subject,
        teamId: ctx.externalTeamId,
        tokenVersion: ctx.uoaIdentity.tokenVersion,
      },
      { assuranceResolver: deps.uoaAssuranceResolver },
    )
    const allowed = new Set<string>()
    let cursor: string | undefined
    for (let pageIndex = 0; pageIndex < 20; pageIndex += 1) {
      const page = await listTeamMembers(team, { limit: 100, status: 'ACTIVE', cursor }, rosterDeps)
      for (const item of page.items) {
        if (!isUoaGuestRole(item.teamRole)) allowed.add(item.uoaSub)
      }
      if (!page.meta.hasMore || !page.meta.nextCursor) break
      cursor = page.meta.nextCursor
    }
    return allowed
  },
})
