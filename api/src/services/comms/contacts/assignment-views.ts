import type { CommsContactIdentityAssignment as AssignmentRow, CommsCrmAuthority } from '@prisma/client'
import type { AuthorizedActionContext, CommsContactAssignment } from '@nessie/schemas'
import type { ContactServiceDeps } from './deps.js'
import { CrmRecordError } from '../crm-records/provider.js'
import { CustomerProviderError } from '../customer-provider.js'
import { contactRecordProvider } from './record-provider.js'

/** Resolve the current CRM view of one assigned identity for this viewer. */
export const assignmentView = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  row: AssignmentRow & { authority: CommsCrmAuthority | null },
): Promise<CommsContactAssignment | null> => {
  if (!row.kind || !row.authority || !row.providerRecordId || !row.objectId) return null
  const base = { kind: row.kind, provider: row.provider ?? row.authority.provider,
    recordId: row.providerRecordId, objectId: row.objectId }
  if (row.authority.teamId !== actor.tenant.teamId) return { ...base, label: null, status: 'restricted' }
  if (row.provider !== row.authority.provider) return { ...base, label: null, status: 'unavailable' }
  try {
    const provider = await contactRecordProvider(deps, actor, row.authority, row.kind, row.objectId)
    const schema = await provider.schema()
    if (schema.objectId !== row.objectId) return { ...base, label: null, status: 'unavailable' }
    const record = await provider.get(row.providerRecordId)
    return record ? { ...base, label: record.displayName, status: 'ready' }
      : { ...base, label: null, status: 'restricted' }
  } catch (error) {
    if (error instanceof CustomerProviderError) return { ...base, label: null,
      status: error.code === 'UNAUTHORIZED' ? 'restricted' : 'unavailable' }
    if (error instanceof CrmRecordError) return { ...base, label: null,
      status: error.status === 404 || error.status === 403 ? 'restricted' : 'unavailable' }
    return { ...base, label: null, status: 'unavailable' }
  }
}

/** Read current per-identity assignments, falling back to legacy contact links. */
export const identityAssignmentViews = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  identityIds: string[],
) => {
  if (identityIds.length === 0) return new Map<string, CommsContactAssignment | null>()
  const [rows, identities] = await Promise.all([
    deps.prisma.commsContactIdentityAssignment.findMany({
      where: { identityId: { in: identityIds }, revokedAt: null }, include: { authority: true },
    }),
    deps.prisma.commsContactIdentity.findMany({ where: { id: { in: identityIds } },
      select: { id: true, contactId: true } }),
  ])
  const views = new Map<string, CommsContactAssignment | null>(await Promise.all(rows.map(async (row) =>
    [row.identityId, await assignmentView(deps, actor, row)] as const)))
  const missing = identities.filter((row) => !views.has(row.id))
  if (missing.length === 0) return views
  const links = await deps.prisma.commsContactRecordLink.findMany({
    where: { contactId: { in: missing.map((row) => row.contactId) }, revokedAt: null,
      authority: { teamId: actor.tenant.teamId, organizationId: actor.tenant.organizationId } },
    include: { authority: true }, orderBy: { linkedAt: 'desc' },
  })
  const byContact = new Map(links.map((link) => [link.contactId, link]))
  const inherited = new Map<string, CommsContactAssignment | null>()
  for (const { contactId } of missing) {
    if (inherited.has(contactId)) continue
    const link = byContact.get(contactId)
    if (!link) { inherited.set(contactId, null); continue }
    const base = { kind: 'person' as const, provider: link.authority.provider,
      recordId: link.providerRecordId, objectId: link.recordType }
    try {
      const provider = await contactRecordProvider(deps, actor, link.authority, 'person')
      const record = await provider.get(link.providerRecordId)
      inherited.set(contactId, record
        ? { ...base, label: record.displayName, status: 'ready' }
        : { ...base, label: null, status: 'restricted' })
    } catch (error) {
      inherited.set(contactId, { ...base, label: null,
        status: error instanceof CrmRecordError && (error.status === 403 || error.status === 404)
          ? 'restricted' : error instanceof CustomerProviderError && error.code === 'UNAUTHORIZED'
            ? 'restricted' : 'unavailable' })
    }
  }
  for (const row of missing) views.set(row.id, inherited.get(row.contactId) ?? null)
  return views
}
