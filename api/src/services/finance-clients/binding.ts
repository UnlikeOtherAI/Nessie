import { createHash } from 'node:crypto'
import { Prisma, type CommsCrmAuthority, type PrismaClient } from '@prisma/client'
import { withCustomerAuthorityLock } from '@nessie/team-admin'
import type { AuthorizedActionContext, FinanceClientBinding } from '@nessie/schemas'
import { requireFinanceHumanAccess } from '../finance-authority.js'
import { FinanceClientError, financeClientAuthorityFailure } from './errors.js'
import { lockFinanceClientNamespace, readFinanceClientNamespace } from './namespace.js'

/** Exact namespace inputs only. Mapping, schema, token and cache revisions are deliberately absent. */
export const financeClientNamespaceHash = (authority: CommsCrmAuthority, namespaceId: string) =>
  createHash('sha256').update(JSON.stringify([authority.id, authority.organizationId, authority.teamId,
    authority.provider, authority.connectionRef, authority.providerAccountId,
    authority.externalOrgId, authority.externalTeamId, namespaceId])).digest('hex')
/** Internal metadata writer: caller must prepare this original human outside locks. No machine bypass. */
export const financeClientBindingFor = async (prisma: PrismaClient, authority: CommsCrmAuthority,
  endpoint: string, actor: AuthorizedActionContext, expectedId?: string): Promise<FinanceClientBinding> =>
  withCustomerAuthorityLock(prisma,
  { organizationId: authority.organizationId, teamId: authority.teamId }, async tx => {
    await lockFinanceClientNamespace(tx, true)
    // Direct writers take the row lock too; a replacement cannot race generation creation.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM comms_crm_authorities WHERE id = ${authority.id}::uuid FOR SHARE`)
    await requireFinanceHumanAccess(tx, actor, financeClientAuthorityFailure)
    if (actor.tenant.organizationId !== authority.organizationId || actor.tenant.teamId !== authority.teamId)
      throw new FinanceClientError(404, 'not_found', 'FINANCE_CLIENT_SCOPE_NOT_FOUND')
    const namespace = await readFinanceClientNamespace(tx, endpoint)
    const current = await tx.commsCrmAuthority.findUnique({ where: { id: authority.id } })
    const namespaceHash = financeClientNamespaceHash(authority, namespace.namespaceId)
    if (!current || financeClientNamespaceHash(current, namespace.namespaceId) !== namespaceHash)
      throw new FinanceClientError(409, 'binding_changed', 'FINANCE_CLIENT_BINDING_CHANGED')
    const where = { organizationId: authority.organizationId, teamId: authority.teamId, retiredAt: null }
    let binding = await tx.financeClientBinding.findFirst({ where })
    await requireFinanceHumanAccess(tx, actor, financeClientAuthorityFailure)
    if (binding && (binding.namespaceHash !== namespaceHash || binding.endpointNamespaceId !== namespace.namespaceId)) {
      await tx.financeClientBinding.update({ where: { id: binding.id }, data: { retiredAt: new Date() } })
      binding = null
    }
    // Exact cold links cannot manufacture replacement metadata or select the current generation.
    if (expectedId && (!binding || binding.id !== expectedId))
      throw new FinanceClientError(409, 'binding_changed', 'FINANCE_CLIENT_BINDING_CHANGED')
    binding ??= await tx.financeClientBinding.create({ data: { ...where, authorityId: authority.id,
      endpointNamespaceId: namespace.namespaceId, namespaceHash } })
    await requireFinanceHumanAccess(tx, actor, financeClientAuthorityFailure)
    return { organizationId: authority.organizationId, teamId: authority.teamId, provider: 'deepcrm' as const,
      authorityBindingId: binding.id, authorityId: authority.id, namespaceId: namespace.namespaceId }
  })
