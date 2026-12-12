import type { CommsContactIdentity, CommsContactIdentityAssignment, CommsCrmAuthority } from '@prisma/client'
import { ClientProfileMappingSchema, type AuthorizedActionContext,
  type CommsContactAssignment, type CommsContactAssignmentKey } from '@nessie/schemas'
import { CustomerProviderError } from '@nessie/team-admin'

import { visibleCommsTeamIds } from '../access.js'
import { loadVisibleCustomerAuthority } from '../customer-authority-access.js'
import { CrmRecordError } from '../crm-records/provider.js'
import { resolveCrmRecordProvider } from '../crm-records/resolution.js'
import type { ContactServiceDeps } from './deps.js'
import { contactNotFound } from './errors.js'
import { contactViewer } from './record-reader.js'

export type AssignmentReadDeps = Pick<ContactServiceDeps,
  'prisma' | 'secretResolver' | 'deepCrm' | 'resolveRecordProvider'>
type AssignmentRow = CommsContactIdentityAssignment & { authority: CommsCrmAuthority | null }

type RecordTarget = { authority: CommsCrmAuthority; objectId: string; recordId: string;
  kind: CommsContactAssignmentKey['kind']; label: string }

export const assignmentKey = (row: AssignmentRow): CommsContactAssignmentKey | null =>
  row.kind && row.authority && row.providerRecordId && row.objectId
    ? { kind: row.kind, provider: row.provider ?? row.authority.provider,
      objectId: row.objectId, recordId: row.providerRecordId }
    : null

const crmProviderFor = async (deps: AssignmentReadDeps, actor: AuthorizedActionContext,
  authority: CommsCrmAuthority, kind: CommsContactAssignmentKey['kind'], objectId?: string) =>
  (deps.resolveRecordProvider ?? resolveCrmRecordProvider)({
    kind: kind === 'person' ? 'contacts' : kind === 'business' ? 'businesses' : 'objects',
    ...(kind === 'location' ? { objectId } : {}), authority,
    viewer: contactViewer(actor),
    secretResolver: deps.secretResolver, deepCrm: deps.deepCrm,
  })

export const visibleTarget = async (deps: AssignmentReadDeps, actor: AuthorizedActionContext,
  teamId: string, key: CommsContactAssignmentKey): Promise<RecordTarget> => {
  const authority = await loadVisibleCustomerAuthority(deps.prisma, actor, teamId)
  if (!authority || authority.provider !== key.provider) throw contactNotFound()
  if (key.kind === 'location') {
    const mapping = ClientProfileMappingSchema.safeParse(authority.profileModel)
    if (!mapping.success || mapping.data.objects.location !== key.objectId) {
      throw new CrmRecordError(404, 'CRM_OBJECT_NOT_FOUND')
    }
  }
  const provider = await crmProviderFor(deps, actor, authority, key.kind, key.objectId)
  const schema = await provider.schema()
  if (schema.objectId !== key.objectId) throw new CrmRecordError(404, 'CRM_OBJECT_NOT_FOUND')
  const record = await provider.get(key.recordId)
  if (!record?.id || !record.displayName) throw new CrmRecordError(404, 'CRM_RECORD_NOT_FOUND')
  if (record.id !== key.recordId) throw new CrmRecordError(409, 'CRM_RECORD_CHANGED')
  return { authority, objectId: schema.objectId, recordId: record.id,
    kind: key.kind, label: record.displayName }
}

const failedReadStatus = (error: unknown): 'restricted' | 'unavailable' => {
  if (error instanceof CustomerProviderError && error.code === 'UNAUTHORIZED') return 'restricted'
  if (error instanceof CrmRecordError && (error.status === 403 || error.status === 404)) return 'restricted'
  return 'unavailable'
}

/** Names are read from the live CRM for this viewer, never from local history. */
export const assignmentView = async (deps: AssignmentReadDeps, actor: AuthorizedActionContext,
  row: AssignmentRow,
): Promise<CommsContactAssignment | null> => {
  const base = assignmentKey(row)
  if (!base || !row.authority) return null
  if (row.authority.teamId !== actor.tenant.teamId) return { ...base, label: null, status: 'restricted' }
  if (row.provider !== row.authority.provider) return { ...base, label: null, status: 'unavailable' }
  try {
    const provider = await crmProviderFor(deps, actor, row.authority, base.kind, base.objectId)
    const schema = await provider.schema()
    if (schema.objectId !== base.objectId) return { ...base, label: null, status: 'unavailable' }
    const record = await provider.get(base.recordId)
    return record ? { ...base, label: record.displayName, status: 'ready' }
      : { ...base, label: null, status: 'restricted' }
  } catch (error) {
    return { ...base, label: null, status: failedReadStatus(error) }
  }
}

export const identityAssignmentViews = async (deps: AssignmentReadDeps,
  actor: AuthorizedActionContext, identities: readonly Pick<CommsContactIdentity, 'id' | 'contactId'>[]) => {
  if (identities.length === 0) return new Map<string, CommsContactAssignment | null>()
  const rows = await deps.prisma.commsContactIdentityAssignment.findMany({
    where: { identityId: { in: identities.map((row) => row.id) }, revokedAt: null },
    include: { authority: true },
  })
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
      const provider = await crmProviderFor(deps, actor, link.authority, 'person')
      const record = await provider.get(link.providerRecordId)
      inherited.set(contactId, record
        ? { ...base, label: record.displayName, status: 'ready' }
        : { ...base, label: null, status: 'restricted' })
    } catch (error) {
      inherited.set(contactId, { ...base, label: null, status: failedReadStatus(error) })
    }
  }
  for (const row of missing) views.set(row.id, inherited.get(row.contactId) ?? null)
  return views
}

export const listIdentitiesForTarget = async (deps: AssignmentReadDeps,
  actor: AuthorizedActionContext, teamId: string, key: CommsContactAssignmentKey) => {
  if (actor.tenant.teamId !== teamId || !(await visibleCommsTeamIds(deps.prisma, actor)).includes(teamId)) {
    throw contactNotFound()
  }
  const target = await visibleTarget(deps, actor, teamId, key)
  const rows = await deps.prisma.commsContactIdentityAssignment.findMany({
    where: { authorityId: target.authority.id, kind: key.kind, provider: key.provider,
      objectId: target.objectId, providerRecordId: target.recordId, revokedAt: null,
      identity: { organizationId: actor.tenant.organizationId, teamId } },
    include: { identity: true }, orderBy: { assignedAt: 'desc' },
  })
  const legacyLinks = key.kind === 'person' ? await deps.prisma.commsContactRecordLink.findMany({
    where: { authorityId: target.authority.id, providerRecordId: target.recordId,
      revokedAt: null, contact: { organizationId: actor.tenant.organizationId, teamId,
        mergedIntoId: null } }, select: { contactId: true },
  }) : []
  const legacy = legacyLinks.length ? await deps.prisma.commsContactIdentity.findMany({
    where: { contactId: { in: legacyLinks.map((link) => link.contactId) },
      assignments: { none: { revokedAt: null } } },
  }) : []
  const identities = [...rows.map((row) => row.identity), ...legacy]
  return { identities: identities.map((identity) => ({ id: identity.id,
    contactId: identity.contactId, provider: identity.provider,
    senderKey: identity.senderKey, senderLabel: identity.senderLabel })) }
}
