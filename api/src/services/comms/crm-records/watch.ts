import { crmRecordWatchAgentWhere, syncCrmWatchTrigger } from '@nessie/team-admin'
import { captureSavedActorAuthority } from '@nessie/runtime'
import { CrmRecordWatchSchema, type AuthorizedActionContext, type CrmWatchWriteSchema } from '@nessie/schemas'
import type { CommsCrmRecordWatch } from '@prisma/client'
import type { z } from 'zod'
import { createCrmAuthorityAccess, readCrmRecordAnchor, type CrmProfileDeps } from './access.js'
import { CrmRecordError } from './provider.js'

type Scope = { provider: 'deepcrm' | 'hubspot'; teamId: string; objectId?: string; recordId: string }
const view = (watch: CommsCrmRecordWatch | null) => ({ watch: watch ? CrmRecordWatchSchema.parse({
  ...watch, checkedAt: watch.checkedAt?.toISOString() ?? null, matchedAt: watch.matchedAt?.toISOString() ?? null,
}) : null })

export const createCrmRecordWatchService = (deps: CrmProfileDeps) => {
  const access = createCrmAuthorityAccess(deps)
  const ready = async (actor: AuthorizedActionContext, scope: Scope) => {
    if (scope.provider !== 'deepcrm' || scope.teamId !== actor.tenant.teamId || actor.actor.actorType !== 'user')
      throw new CrmRecordError(404, 'CRM_SCOPE_NOT_FOUND')
    const authority = await access.authorityFor(actor, scope)
    const where = { organizationId: actor.tenant.organizationId, teamId: scope.teamId,
      userId: actor.actor.actorId, authorityId: authority.id, objectId: scope.objectId, recordId: scope.recordId }
    return { authority, where }
  }
  return {
    async targets(actor: AuthorizedActionContext, scope: Scope) {
      await ready(actor, scope)
      const agents = await deps.prisma.agent.findMany({
        where: crmRecordWatchAgentWhere(actor.tenant.organizationId, scope.teamId, actor.actor.actorId),
        select: { id: true },
      })
      return { agentIds: agents.map(agent => agent.id) }
    },
    async get(actor: AuthorizedActionContext, scope: Scope) {
      const { where } = await ready(actor, scope)
      const watch = await deps.prisma.commsCrmRecordWatch.findFirst({ where })
      // Existing preferences contain this person's settings and stable pointers only.
      // They remain readable for pausing during a DeepCRM outage.
      return view(watch)
    },
    async save(actor: AuthorizedActionContext, scope: Scope & { objectId: string },
      input: Omit<z.infer<typeof CrmWatchWriteSchema>, 'objectId'>) {
      const { authority, where } = await ready(actor, scope)
      if (input.enabled && (input.authorityVersion === undefined || input.schemaVersion === undefined))
        throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
      if (input.enabled) access.assertRevision(authority, input.authorityVersion!)
      let baseline: string | undefined
      if (input.enabled) {
        const provider = await access.providerFor(actor, authority)
        await readCrmRecordAnchor(provider, scope.objectId, scope.recordId, input.schemaVersion)
        if (!provider.changes) throw new CrmRecordError(409, 'CRM_UNAVAILABLE')
        baseline = (await provider.changes(scope.recordId)).next_cursor
      }
      const watch = await deps.prisma.$transaction(async tx => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`crm-watch:${where.userId}:${scope.recordId}`}, 0))`
        const previous = await tx.commsCrmRecordWatch.findFirst({ where })
        if ((previous?.revision ?? null) !== input.expectedRevision)
          throw new CrmRecordError(409, 'CRM_WATCH_CHANGED')
        if (!input.enabled && !previous) throw new CrmRecordError(404, 'CRM_WATCH_NOT_FOUND')
        if (input.enabled && !await tx.commsCrmAuthority.findFirst({ where: { id: authority.id,
          organizationId: where.organizationId, teamId: where.teamId, updatedAt: authority.updatedAt },
          select: { id: true } })) throw new CrmRecordError(409, 'CRM_AUTHORITY_CHANGED')
        const capture = await captureSavedActorAuthority(tx, { organizationId: where.organizationId,
          teamId: where.teamId, userId: where.userId }, actor)
        if (capture.decision.status !== 'allowed' || !capture.origin)
          throw new CrmRecordError(403, 'CRM_SCOPE_NOT_FOUND')
        if (input.target === 'agent' && input.enabled && !await tx.agent.findFirst({
          where: { id: input.agentId!, ...crmRecordWatchAgentWhere(where.organizationId, where.teamId, where.userId) },
          select: { id: true },
        })) throw new CrmRecordError(404, 'CRM_WATCH_AGENT_UNAVAILABLE')
        const data = { enabled: input.enabled, level: input.level, criteria: input.criteria,
          target: input.target, agentId: input.agentId, authorizerOrigin: capture.origin,
          health: 'ok', nextCheckAt: new Date(), ...(baseline === undefined ? {} : { cursor: baseline }) }
        const saved = previous ? await tx.commsCrmRecordWatch.update({ where: { id: previous.id },
          data: { ...data, revision: { increment: 1 } } })
          : await tx.commsCrmRecordWatch.create({
              data: { ...where, objectId: scope.objectId, ...data, cursor: baseline! },
            })
        await syncCrmWatchTrigger(tx, saved)
        return saved
      })
      return view(watch)
    },
  }
}
