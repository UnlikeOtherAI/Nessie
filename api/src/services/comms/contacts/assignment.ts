import { Prisma, type CommsContactIdentityAssignment, type CommsCrmAuthority } from '@prisma/client'
import type {
  AuthorizedActionContext, CommsContactAssignInput, CommsContactAssignResult,
  CommsContactAssignment, CommsContactAssignmentKey,
} from '@nessie/schemas'
import { ClientProfileMappingSchema } from '@nessie/schemas'
import { prepareCommsAgentEndpointAuthority } from '@nessie/team-admin'

import { loadVisibleCustomerAuthority } from '../customer-authority-access.js'
import { withCustomerAuthorityLock } from '@nessie/team-admin'
import { visibleCommsTeamIds } from '../access.js'
import { CustomerProviderError } from '@nessie/team-admin'
import { CrmRecordError } from '../crm-records/provider.js'
import { resolveCrmRecordProvider } from '../crm-records/resolution.js'
import { customerViewer } from '../customer-provider-resolution.js'
import { ContactActionError, contactChanged, contactMerged, contactNotFound } from './errors.js'
import type { ContactServiceDeps } from './deps.js'
import { pruneEvidenceForMovedIdentity } from './suggestion-rekey.js'

type Tx = Prisma.TransactionClient
export type ContactAssignmentAdmission = { kind: 'agent'; agentId: string; managerUserId: string }
type AgentStanding = Map<string, (tx: Tx) => Promise<boolean>>
type RecordTarget = { authority: CommsCrmAuthority; objectId: string; recordId: string;
  kind: CommsContactAssignmentKey['kind']; label: string }

const sameKey = (a: CommsContactAssignmentKey | null, b: CommsContactAssignmentKey | null) =>
  a === null || b === null ? a === b
    : a.kind === b.kind && a.provider === b.provider && a.objectId === b.objectId
      && a.recordId === b.recordId

const assignmentKey = (row: CommsContactIdentityAssignment & {
  authority: CommsCrmAuthority | null
} | null): CommsContactAssignmentKey | null =>
  row?.kind && row.authority && row.providerRecordId && row.objectId
    ? { kind: row.kind, provider: row.provider ?? row.authority.provider,
      objectId: row.objectId, recordId: row.providerRecordId }
    : null

const crmProviderFor = async (deps: ContactServiceDeps, actor: AuthorizedActionContext,
  authority: CommsCrmAuthority, kind: CommsContactAssignmentKey['kind'], objectId?: string) =>
  (deps.resolveRecordProvider ?? resolveCrmRecordProvider)({
    kind: kind === 'person' ? 'contacts' : kind === 'business' ? 'businesses' : 'objects',
    ...(kind === 'location' ? { objectId } : {}), authority,
    viewer: customerViewer(actor, actor.actionContext.requestId),
    secretResolver: deps.secretResolver, deepCrm: deps.deepCrm,
  })

const visibleTarget = async (deps: ContactServiceDeps, actor: AuthorizedActionContext,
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

const currentForIdentity = (tx: Tx, identityId: string) =>
  tx.commsContactIdentityAssignment.findFirst({
    where: { identityId, revokedAt: null }, include: { authority: true },
  })

/** Remote entitlement reads finish before the transaction locks any contact. */
const prepareAgentStanding = async (deps: ContactServiceDeps, actor: AuthorizedActionContext,
  admission: ContactAssignmentAdmission | undefined, teamId: string,
  contactIds: string[]): Promise<AgentStanding | undefined> => {
  if (!admission) return undefined
  const identities = await deps.prisma.commsContactIdentity.findMany({
    where: { contactId: { in: contactIds } },
    select: { streams: { select: { endpointId: true } } },
  })
  const endpointIds = [...new Set(identities.flatMap((identity) => identity.streams.map(
    (stream) => stream.endpointId)))]
  return new Map(await Promise.all(endpointIds.map(async (endpointId) => [endpointId,
    await prepareCommsAgentEndpointAuthority(deps.prisma, {
      endpointId, organizationId: actor.tenant.organizationId,
      teamId, agentId: admission.agentId,
    }, deps.sourceAuthority),
  ] as const)))
}

/** Recheck grants inside the same serialised mutation as the move. */
const requireContactManager = async (tx: Tx, actor: AuthorizedActionContext, contactIds: string[],
  admission?: ContactAssignmentAdmission, agentStanding?: AgentStanding) => {
  const identities = await tx.commsContactIdentity.findMany({
    where: { contactId: { in: contactIds } },
    select: { contactId: true, streams: { select: { endpoint: { select: { id: true, label: true } } } } },
  })
  const byContact = new Map<string, Map<string, string>>()
  for (const identity of identities) {
    const endpoints = byContact.get(identity.contactId) ?? new Map<string, string>()
    for (const { endpoint } of identity.streams) endpoints.set(endpoint.id, endpoint.label)
    byContact.set(identity.contactId, endpoints)
  }
  const allIds = [...new Set([...byContact.values()].flatMap((rows) => [...rows.keys()]))]
  if (allIds.length) {
    // A grant change waits until this assignment commits, so the manager and
    // agent role checks below describe the same mutation boundary.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM comms_endpoint_grants
      WHERE endpoint_id = ANY(${allIds}::uuid[]) ORDER BY id FOR UPDATE`)
    if (admission) await tx.$queryRaw(Prisma.sql`SELECT id FROM comms_endpoint_agent_access
      WHERE endpoint_id = ANY(${allIds}::uuid[]) AND agent_id = ${admission.agentId}::uuid
      ORDER BY id FOR UPDATE`)
  }
  const managed = new Set((await tx.commsEndpointGrant.findMany({
    where: { endpointId: { in: allIds }, userId: actor.actor.actorId, role: 'manager' },
    select: { endpointId: true },
  })).map((row) => row.endpointId))
  const missing = contactIds.flatMap((id) => [...(byContact.get(id) ?? [])]
    .filter(([endpointId]) => !managed.has(endpointId))
    .map(([id, label]) => ({ id, label })))
  if (contactIds.some((id) => (byContact.get(id)?.size ?? 0) === 0) || missing.length) {
    throw new ContactActionError(403, 'CONTACT_FORBIDDEN',
      'Only a manager of the contact’s channels can change this contact.', { endpoints: missing })
  }
  if (admission) {
    for (const endpointId of allIds) {
      const authorized = agentStanding?.get(endpointId)
      if (!authorized || !await authorized(tx)) {
        throw new ContactActionError(403, 'CONTACT_AGENT_FORBIDDEN',
          'This agent is not authorized on every affected channel')
      }
    }
  }
}

const attribution = (actor: AuthorizedActionContext, admission?: ContactAssignmentAdmission) => ({
  actorUserId: admission ? null : actor.actor.actorId,
  actorAgentId: admission?.agentId ?? null,
})

const activePersonLink = (tx: Tx, contactId: string, authorityId: string) =>
  tx.commsContactRecordLink.findFirst({
    where: { contactId, authorityId, revokedAt: null },
  })

const revokePersonLink = async (tx: Tx, contactId: string, authorityId: string,
  actor: AuthorizedActionContext, admission?: ContactAssignmentAdmission) => {
  const link = await activePersonLink(tx, contactId, authorityId)
  if (!link) return
  await tx.commsContactRecordLink.update({ where: { id: link.id },
    data: { revokedAt: new Date(), revokedReason: 'identity_reassigned' } })
  await tx.commsActivity.create({ data: {
    organizationId: actor.tenant.organizationId, contactId,
    ...attribution(actor, admission), kind: 'contact_record_unlinked',
    detail: { linkId: link.id, reason: 'identity_reassigned' },
  } })
}

/** One address or number changes target; other identities keep their owner. */
export const assignContactIdentity = async (
  deps: ContactServiceDeps, actor: AuthorizedActionContext,
  sourceContactId: string, identityId: string, input: CommsContactAssignInput,
  admission?: ContactAssignmentAdmission,
): Promise<CommsContactAssignResult> => {
  if (actor.actor.actorType !== 'user'
    || (admission && admission.managerUserId !== actor.actor.actorId)) throw contactNotFound()
  const source = await deps.prisma.commsContact.findFirst({
    where: { id: sourceContactId, organizationId: actor.tenant.organizationId,
      teamId: actor.tenant.teamId },
  })
  if (!source || !(await visibleCommsTeamIds(deps.prisma, actor)).includes(source.teamId)) {
    throw contactNotFound()
  }
  // The receipt is checked before the identity's current contact, so a retry
  // after a successful move does not repeat it or spuriously report 404.
  const replay = await deps.prisma.commsContactIdentityAssignment.findUnique({
    where: { requestId: input.requestId }, include: { authority: true },
  })
  if (replay) {
    if (replay.identityId !== identityId || replay.sourceContactId !== sourceContactId
      || replay.actorUserId !== (admission ? null : actor.actor.actorId)
      || replay.actorAgentId !== (admission?.agentId ?? null)
      || replay.sponsorUserId !== (admission?.managerUserId ?? null)
      || !sameKey(assignmentKey(replay), input.target)) {
      throw new ContactActionError(409, 'CONTACT_REQUEST_REUSED', 'This request ID belongs to another assignment')
    }
    return { contactId: replay.resultContactId, identityId,
      revision: replay.resultRevision,
      target: await assignmentView(deps, actor, replay) }
  }
  // Refuse an unauthorized write before asking the CRM whether a target
  // exists. The commit transaction below checks the grants again under lock.
  const preflightStanding = await prepareAgentStanding(deps, actor, admission, source.teamId, [source.id])
  await deps.prisma.$transaction((tx) => requireContactManager(tx, actor, [source.id],
    admission, preflightStanding))
  const target = input.target ? await visibleTarget(deps, actor, source.teamId, input.target) : null
  const authority = target?.authority ?? await loadVisibleCustomerAuthority(deps.prisma, actor, source.teamId)
  if (!authority) throw new ContactActionError(409, 'CRM_UNAVAILABLE', 'Choose a CRM for this team first')
  const possibleDestinations = admission && target?.kind === 'person'
    ? await deps.prisma.commsContactRecordLink.findMany({ where: {
      authorityId: authority.id, providerRecordId: target.recordId, revokedAt: null,
      contact: { organizationId: source.organizationId, teamId: source.teamId, mergedIntoId: null },
    }, select: { contactId: true }, take: 3 }) : []
  const commitStanding = await prepareAgentStanding(deps, actor, admission, source.teamId,
    [...new Set([source.id, ...possibleDestinations.map((row) => row.contactId)])])
  return withCustomerAuthorityLock(deps.prisma, source, async (tx) => {
    const committed = await tx.commsContactIdentityAssignment.findUnique({
      where: { requestId: input.requestId }, include: { authority: true },
    })
    if (committed) {
      if (committed.identityId !== identityId || committed.sourceContactId !== sourceContactId
        || committed.actorUserId !== (admission ? null : actor.actor.actorId)
        || committed.actorAgentId !== (admission?.agentId ?? null)
        || committed.sponsorUserId !== (admission?.managerUserId ?? null)
        || !sameKey(assignmentKey(committed), input.target)) {
        throw new ContactActionError(409, 'CONTACT_REQUEST_REUSED', 'This request ID belongs to another assignment')
      }
      return { contactId: committed.resultContactId, identityId,
        revision: committed.resultRevision, target: await assignmentView(deps, actor, committed) }
    }
    const currentAuthority = await tx.commsCrmAuthority.findUnique({ where: { id: authority.id } })
    if (!currentAuthority || currentAuthority.provider !== authority.provider
      || currentAuthority.connectionRef !== authority.connectionRef
      || currentAuthority.updatedAt.getTime() !== authority.updatedAt.getTime()) {
      throw new ContactActionError(409, 'CRM_AUTHORITY_CHANGED', 'CRM choice changed; search again')
    }
    await tx.$queryRaw(Prisma.sql`SELECT id FROM comms_contacts
      WHERE id = ${sourceContactId}::uuid FOR UPDATE`)
    await tx.$queryRaw(Prisma.sql`SELECT id FROM comms_contact_identities
      WHERE id = ${identityId}::uuid FOR UPDATE`)
    const live = await tx.commsContact.findUnique({ where: { id: sourceContactId } })
    const identity = await tx.commsContactIdentity.findUnique({ where: { id: identityId } })
    if (!live || !identity || identity.contactId !== live.id) throw contactNotFound()
    if (live.mergedIntoId) throw contactMerged(live.mergedIntoId)
    if (live.revision !== input.expectedRevision) throw contactChanged()
    const previous = await currentForIdentity(tx, identityId)
    const sourceLink = await activePersonLink(tx, live.id, authority.id)
    const inherited = !previous && sourceLink
      ? { kind: 'person' as const, provider: authority.provider, objectId: sourceLink.recordType,
        recordId: sourceLink.providerRecordId }
      : null
    const currentKey = previous ? assignmentKey(previous) : inherited
    if (!sameKey(currentKey, input.expectedTarget)) {
      throw new ContactActionError(409, 'CONTACT_ASSIGNMENT_CHANGED', 'Assignment changed; reload it')
    }
    if (sameKey(currentKey, input.target)) {
      await requireContactManager(tx, actor, [live.id], admission, commitStanding)
      return { contactId: live.id, identityId, revision: live.revision,
        target: target ? { kind: target.kind, provider: authority.provider, recordId: target.recordId,
          objectId: target.objectId, label: target.label, status: 'ready' as const } : null }
    }
    if (previous?.kind && previous.provider !== authority.provider && input.target) {
      throw new ContactActionError(409, 'CRM_AUTHORITY_CHANGED',
        'CRM choice changed; clear the old assignment before assigning a new record')
    }
    let destination = live
    let targetLink: Awaited<ReturnType<typeof activePersonLink>> = null
    if (target?.kind === 'person') {
      const candidates = await tx.commsContactRecordLink.findMany({
        where: { authorityId: authority.id, providerRecordId: target.recordId, revokedAt: null,
          contact: { organizationId: source.organizationId, teamId: source.teamId, mergedIntoId: null } },
        select: { contactId: true }, take: 3,
      })
      const ids = [...new Set(candidates.map((row) => row.contactId))]
      if (ids.length > 1) throw new ContactActionError(409, 'CONTACT_TARGET_AMBIGUOUS',
        'Several contacts use this CRM person; resolve the duplicates first')
      if (ids[0] && ids[0] !== live.id) {
        const found = await tx.commsContact.findUnique({ where: { id: ids[0] } })
        if (!found) throw contactChanged()
        destination = found
      }
    }
    await requireContactManager(tx, actor, [...new Set([live.id, destination.id])],
      admission, commitStanding)
    const count = await tx.commsContactIdentity.count({ where: { contactId: live.id } })
    const sourceMatches = target?.kind === 'person'
      && sourceLink?.providerRecordId === target.recordId
    // A different person link must not silently rename the siblings. An
    // unlinked multi-identity group is also isolated before receiving a name.
    const isolate = destination.id === live.id && count > 1 && !sourceMatches
    if (isolate) {
      destination = await tx.commsContact.create({ data: {
        organizationId: live.organizationId, teamId: live.teamId,
      } })
    }
    if (previous) await tx.commsContactIdentityAssignment.update({
      where: { id: previous.id }, data: { revokedAt: new Date() },
    })
    if (destination.id !== live.id) {
      await tx.commsContactIdentity.update({ where: { id: identityId },
        data: { contactId: destination.id, judgedAt: null } })
      await pruneEvidenceForMovedIdentity(tx, { contactId: live.id, identityId })
      await tx.commsActivity.createMany({ data: [live.id, destination.id].map((contactId) => ({
        organizationId: live.organizationId, contactId, ...attribution(actor, admission),
        kind: 'identity_moved' as const,
        detail: { identityId, fromContactId: live.id, toContactId: destination.id },
      })) })
      if (count === 1) {
        await revokePersonLink(tx, live.id, authority.id, actor, admission)
        await tx.commsContact.update({ where: { id: live.id },
          data: { mergedIntoId: destination.id } })
      }
    }
    if (destination.id === live.id && count === 1 && !target?.kind) {
      await revokePersonLink(tx, live.id, authority.id, actor, admission)
    }
    if (destination.id === live.id && count === 1 &&
      (target?.kind === 'business' || target?.kind === 'location')) {
      await revokePersonLink(tx, live.id, authority.id, actor, admission)
    }
    if (target?.kind === 'person') {
      targetLink = await activePersonLink(tx, destination.id, authority.id)
      if (targetLink && targetLink.providerRecordId !== target.recordId) {
        await revokePersonLink(tx, destination.id, authority.id, actor, admission)
        targetLink = null
      }
      if (!targetLink) {
        targetLink = await tx.commsContactRecordLink.create({ data: {
          contactId: destination.id, authorityId: authority.id,
          recordType: target.objectId, providerRecordId: target.recordId,
          source: 'manual', linkedByUserId: admission ? null : actor.actor.actorId,
        } })
        await tx.commsActivity.create({ data: {
          organizationId: live.organizationId, contactId: destination.id,
          ...attribution(actor, admission), kind: 'contact_record_linked',
          detail: { linkId: targetLink.id, via: 'identity_assignment' },
        } })
      }
    }
    const sourceUpdated = await tx.commsContact.update({ where: { id: live.id },
      data: { revision: { increment: 1 } } })
    const resultContact = destination.id === live.id ? sourceUpdated
      : isolate ? destination : await tx.commsContact.update({ where: { id: destination.id },
        data: { revision: { increment: 1 } } })
    await tx.commsContactIdentityAssignment.create({ data: {
      identityId, authorityId: target ? authority.id : null, kind: target?.kind ?? null,
      provider: target ? authority.provider : null,
      objectId: target?.objectId ?? null, providerRecordId: target?.recordId ?? null,
      requestId: input.requestId, sourceContactId: live.id,
      resultContactId: destination.id, resultRevision: resultContact.revision,
      ...attribution(actor, admission), sponsorUserId: admission?.managerUserId ?? null,
    } })
    await tx.commsActivity.create({ data: {
      organizationId: live.organizationId, contactId: destination.id,
      ...attribution(actor, admission), kind: 'identity_assigned',
      detail: { identityId, fromContactId: live.id, toContactId: destination.id,
        previousKind: previous?.kind ?? null, kind: target?.kind ?? null,
        objectId: target?.objectId ?? null, requestId: input.requestId },
    } })
    return { contactId: destination.id, identityId, revision: resultContact.revision,
      target: target ? { kind: target.kind, provider: authority.provider, recordId: target.recordId,
        objectId: target.objectId, label: target.label, status: 'ready' as const } : null }
  })
}

/** Names are read from the live CRM for this viewer, never from local history. */
export const assignmentView = async (deps: ContactServiceDeps, actor: AuthorizedActionContext,
  row: CommsContactIdentityAssignment & { authority: CommsCrmAuthority | null },
): Promise<CommsContactAssignment | null> => {
  if (!row.kind || !row.authority || !row.providerRecordId || !row.objectId) return null
  const base = { kind: row.kind, provider: row.provider ?? row.authority.provider,
    recordId: row.providerRecordId, objectId: row.objectId }
  if (row.authority.teamId !== actor.tenant.teamId) return { ...base, label: null, status: 'restricted' }
  if (row.provider !== row.authority.provider) return { ...base, label: null, status: 'unavailable' }
  try {
    const provider = await crmProviderFor(deps, actor, row.authority, row.kind, row.objectId)
    const schema = await provider.schema()
    if (schema.objectId !== row.objectId) return { ...base, label: null, status: 'unavailable' }
    const record = await provider.get(row.providerRecordId)
    return record ? { ...base, label: record.displayName, status: 'ready' }
      : { ...base, label: null, status: 'restricted' }
  } catch (error) {
    if (error instanceof CustomerProviderError) {
      return { ...base, label: null,
        status: error.code === 'UNAUTHORIZED' ? 'restricted' : 'unavailable' }
    }
    if (error instanceof CrmRecordError) {
      return { ...base, label: null, status: error.status === 404 || error.status === 403
        ? 'restricted' : 'unavailable' }
    }
    return { ...base, label: null, status: 'unavailable' }
  }
}

export const identityAssignmentViews = async (deps: ContactServiceDeps,
  actor: AuthorizedActionContext, identityIds: string[]) => {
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
      const provider = await crmProviderFor(deps, actor, link.authority, 'person')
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

export const listIdentitiesForTarget = async (deps: ContactServiceDeps,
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
