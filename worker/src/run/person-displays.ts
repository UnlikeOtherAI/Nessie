import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { UoaRosterIdentityError, type LivePersonDisplayResolver } from '@nessie/team-admin'
import { HumanAuthorityDeferredError } from './human-authority.js'
import { RunAuthorityUnavailableError } from './run-live-authority.js'
import { resolveRunTeamId } from './pa-tools/access.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

export type WorkerPersonReader = (userIds: readonly string[]) => Promise<ReadonlyMap<string, string | null>>

/** Display only: the run's admission remains responsible for authority. */
export const createWorkerPersonReader = (prisma: PrismaClient,
  input: { actorContext: AuthorizedActionContext; organizationId: string; teamId: string },
  displays?: LivePersonDisplayResolver,
): WorkerPersonReader => async userIds => {
  const ids = [...new Set(userIds)]
  if (!ids.length) return new Map()
  if (!displays) throw new RunAuthorityUnavailableError()
  const actor = input.actorContext
  const identity = actor.actionContext.uoaIdentity
  const organization = await prisma.organization.findUnique({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  if (!organization || actor.tenant.organizationId !== input.organizationId
    || (actor.tenant.teamId ?? actor.actionContext.teamId) !== input.teamId) {
    throw new HumanAuthorityDeferredError('denied')
  }
  // A machine purpose conveys no person's directory credentials. Its transcript
  // can identify product authors by reference without acquiring their profile.
  if (organization.externalOrgId && !identity && actor.actor.actorType !== 'user'
    && !actor.actionContext.effectiveUserId) return new Map(ids.map(id => [id, null]))
  try {
    const people = await displays.resolve(prisma, { organizationId: input.organizationId,
      teamId: input.teamId, userIds: ids, identity })
    return new Map(people.map(person => [person.userId, person.displayName]))
  } catch (error) {
    if (error instanceof UoaRosterIdentityError) throw new HumanAuthorityDeferredError('denied')
    throw new RunAuthorityUnavailableError()
  }
}

export const toolPersonReader = (context: Pick<BuiltinToolRuntimeContext,
  'actorContext' | 'prisma' | 'channel' | 'personDisplays'>): WorkerPersonReader =>
  createWorkerPersonReader(context.prisma, { actorContext: context.actorContext,
    organizationId: context.channel.organizationId, teamId: resolveRunTeamId(context) }, context.personDisplays)
