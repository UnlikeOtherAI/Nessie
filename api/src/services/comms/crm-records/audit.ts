import type { PrismaClient, CommsCrmAuthority } from '@prisma/client'
import { TeamIdSchema, type AuthorizedActionContext, type AuditAction } from '@nessie/schemas'
import { emitAuditEvent } from '../../audit.js'

/** Only structural references enter the product audit; CRM values remain upstream. */
export const auditCrmStructure = (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  authority: CommsCrmAuthority,
  action: AuditAction,
  metadata: Record<string, unknown>,
) =>
  emitAuditEvent(prisma, {
    actorContext: { ...actor, tenant: { ...actor.tenant, teamId: TeamIdSchema.parse(authority.teamId) } },
    action,
    resourceType: 'crm_authority',
    resourceId: authority.id,
    outcome: 'success',
    metadata: { provider: authority.provider, teamId: authority.teamId, ...metadata },
  })
