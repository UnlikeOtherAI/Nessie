import { canUseTeamSection } from '@nessie/db'
import type { AuthorizedActionContext, CrmRecord, FinanceClientCapabilities, FinanceClientRef,
  FinanceClientRole, FinanceClientRoleCapability, FinanceClientSearchQuery } from '@nessie/schemas'
import { FinanceClientRefSchema, FinanceClientSearchQuerySchema, FinanceClientCreateAdmissionQuerySchema,
  FinanceClientCreateAdmissionSchema, type FinanceClientCreateAdmissionQuery,
  type FinanceClientCreateAdmission } from '@nessie/schemas'
import { createCrmAuthorityAccess, readProfileMapping, type CrmProfileDeps } from '../comms/crm-records/access.js'
import { loadVisibleCustomerAuthority } from '../comms/customer-authority-access.js'
import { prepareFinanceHumanAuthority, requireFinanceHumanAccess } from '../finance-authority.js'
import { pairedFinanceCredentialId } from '../finance-paired-access.js'
import { financeClientBindingFor } from './binding.js'
import { canonicalFinanceCrmEndpoint, initializeFinanceClientNamespace,
  transitionFinanceClientNamespace } from './namespace.js'
import { FinanceClientError, financeClientFailure, financeClientAuthorityFailure } from './errors.js'
import { financeClientObjectId, readFinanceClientRole, projectFinanceClientRecord } from './roles.js'
import { financeClientCursorContext, readFinanceClientCursor, sealFinanceClientCursor } from './cursor.js'

/** P1 original-human reads only. Services and transactions enforce current selected-team membership.
 * No cache, CRM profile persistence, provider writes, financial facts or agent impersonation.
 */
export const createFinanceClientService = (deps: CrmProfileDeps) => {
  const access = createCrmAuthorityAccess(deps)
  const endpoint = () => canonicalFinanceCrmEndpoint(deps.deepCrm.mcpUrl)
  // Reads can establish reference metadata. Refresh the same original before any effect locks.
  const withAuthority = async <T>(source: AuthorizedActionContext,
    work: (actor: AuthorizedActionContext) => Promise<T>): Promise<T> => {
    try {
      const prepared = await prepareFinanceHumanAuthority(source, true, financeClientAuthorityFailure)
      const actor = await requireFinanceHumanAccess(deps.prisma, prepared, financeClientAuthorityFailure)
      let result: T
      try { result = await work(actor) }
      catch (error) { await requireFinanceHumanAccess(deps.prisma, actor, financeClientAuthorityFailure); throw error }
      await requireFinanceHumanAccess(deps.prisma, actor, financeClientAuthorityFailure)
      return result
    } catch (error) { throw financeClientFailure(error) }
  }
  const authorityFor = async (actor: AuthorizedActionContext) => {
    const canonical = await requireFinanceHumanAccess(deps.prisma, actor, financeClientAuthorityFailure)
    if (!await canUseTeamSection(deps.prisma, canonical, 'comms')) return financeClientAuthorityFailure('denied')
    const teamId = canonical.tenant.teamId!
    const authority = await loadVisibleCustomerAuthority(deps.prisma, canonical, teamId, async tx => {
      await requireFinanceHumanAccess(tx, actor, financeClientAuthorityFailure)
    })
    if (!authority) throw new FinanceClientError(404, 'not_found', 'FINANCE_CLIENT_SCOPE_NOT_FOUND')
    if (authority.provider !== 'deepcrm')
      throw new FinanceClientError(409, 'unsupported', 'FINANCE_CLIENT_PROVIDER_UNSUPPORTED')
    const team = await deps.prisma.team.findFirst({ where: { id: teamId,
      project: { organizationId: actor.tenant.organizationId } },
      select: { externalOrgId: true, externalTeamId: true } })
    const identity = actor.actionContext.uoaIdentity
    if (!team?.externalOrgId || !team.externalTeamId || authority.externalOrgId !== team.externalOrgId
      || authority.externalTeamId !== team.externalTeamId || !identity || identity.tokenVersion === null
      || identity.organizationId !== team.externalOrgId || identity.teamId !== team.externalTeamId)
      throw new FinanceClientError(403, 'denied', 'FINANCE_CLIENT_NAMESPACE_UNPROVEN')
    return authority
  }
  const prepare = async (actor: AuthorizedActionContext, expectedId?: string) => {
    const authority = await authorityFor(actor)
    // This canonical factory binds the actual current viewer, not a stored sync/service identity.
    const provider = await access.providerFor(actor, authority)
    const targetEndpoint = endpoint()
    await initializeFinanceClientNamespace(deps.prisma, targetEndpoint, actor)
    const binding = await financeClientBindingFor(deps.prisma, authority, targetEndpoint, actor, expectedId)
    const catalog = await provider.catalog()
    const recordsState = catalog.capabilities.records.state
    if (recordsState !== 'ready') throw new FinanceClientError(recordsState === 'unauthorized' ? 403
      : recordsState === 'unavailable' ? 503 : 409, recordsState === 'unauthorized' ? 'denied' : recordsState,
    'FINANCE_CLIENT_RECORDS_UNSUPPORTED')
    const mapping = readProfileMapping(authority)
    if (authority.profileModel !== null && !mapping)
      throw new FinanceClientError(409, 'schema_mismatch', 'FINANCE_CLIENT_SCHEMA_MISMATCH')
    return { authority, provider, binding, catalog, mapping, targetEndpoint }
  }
  type Prepared = Awaited<ReturnType<typeof prepare>>
  const provenance = (scope: Prepared) => ({ source: 'deepcrm' as const,
    authorityVersion: scope.authority.updatedAt.toISOString(), catalogSchemaVersion: scope.catalog.schemaVersion,
    observedAt: new Date().toISOString(), visibility: 'current_viewer' as const,
    financialRecords: 'unavailable' as const })
  const finishRead = async (actor: AuthorizedActionContext, scope: Prepared) => {
    await requireFinanceHumanAccess(deps.prisma, actor, financeClientAuthorityFailure)
    const catalog = await scope.provider.catalog()
    // Local authority/binding observations follow remote I/O, including a held final catalog read.
    const current = await authorityFor(actor)
    await financeClientBindingFor(deps.prisma, current, scope.targetEndpoint, actor,
      scope.binding.authorityBindingId)
    if (current.updatedAt.getTime() !== scope.authority.updatedAt.getTime()
      || catalog.schemaVersion !== scope.catalog.schemaVersion)
      throw new FinanceClientError(409, 'source_changed', 'FINANCE_CLIENT_SOURCE_CHANGED')
  }
  const readRole = async (scope: Prepared, role: FinanceClientRole) => readFinanceClientRole(scope.provider,
    scope.catalog, financeClientObjectId(role, scope.authority, scope.mapping, scope.catalog))
  return {
    async capabilities(source: AuthorizedActionContext): Promise<FinanceClientCapabilities> {
      try { return await withAuthority(source, async actor => {
        const scope = await prepare(actor)
        const roles: FinanceClientRoleCapability[] = []
        for (const role of ['business', 'person'] as const) {
          try {
            const { object, schema } = await readRole(scope, role)
            roles.push({ state: 'ready', role, nativeObjectId: schema.objectId, objectType: schema.objectType,
              label: object.label, schemaVersion: schema.schemaVersion })
          } catch (error) { const failure = financeClientFailure(error)
            roles.push({ state: failure.state, role, code: failure.code }) }
        }
        await finishRead(actor, scope)
        return { state: 'ready' as const, binding: scope.binding, roles, provenance: provenance(scope) }
      }) } catch (error) {
        const failure = financeClientFailure(error)
        return { state: failure.state, code: failure.code,
          ...(failure.namespaceId ? { namespaceId: failure.namespaceId } : {}) }
      }
    },
    async createAdmission(source: AuthorizedActionContext,
      input: FinanceClientCreateAdmissionQuery): Promise<FinanceClientCreateAdmission> {
      return withAuthority(source, async actor => {
        const query = FinanceClientCreateAdmissionQuerySchema.parse(input)
        const scope = await prepare(actor, query.authorityBindingId)
        // Never dispatch admission for an arbitrary object, even one visible in this team's catalog.
        const objectId = financeClientObjectId(query.role, scope.authority, scope.mapping, scope.catalog)
        if (objectId !== query.nativeObjectId)
          throw new FinanceClientError(409, 'source_changed', 'FINANCE_CLIENT_OBJECT_CHANGED')
        const { schema, records } = await readRole(scope, query.role)
        const observe = async () => {
          if (!records.createAdmission)
            throw new FinanceClientError(409, 'unsupported', 'FINANCE_CLIENT_CREATE_ADMISSION_UNSUPPORTED')
          return records.createAdmission()
        }
        await requireFinanceHumanAccess(deps.prisma, actor, financeClientAuthorityFailure)
        let admission: Awaited<ReturnType<typeof observe>>
        try { admission = await observe() }
        catch (error) { await finishRead(actor, scope); throw error }
        await requireFinanceHumanAccess(deps.prisma, actor, financeClientAuthorityFailure)
        if (admission.objectId !== schema.objectId
          || String(admission.schemaVersion) !== scope.catalog.schemaVersion)
          throw new FinanceClientError(409, 'source_changed', 'FINANCE_CLIENT_SOURCE_CHANGED')
        // A new record reader observes schema again; the original reader memoises its first schema.
        const current = await readRole(scope, query.role)
        if (current.schema.objectId !== schema.objectId || current.schema.objectType !== schema.objectType
          || current.schema.schemaVersion !== schema.schemaVersion)
          throw new FinanceClientError(409, 'source_changed', 'FINANCE_CLIENT_SOURCE_CHANGED')
        await finishRead(actor, scope)
        return FinanceClientCreateAdmissionSchema.parse({ binding: scope.binding,
          principalId: actor.actor.actorId, role: query.role, nativeObjectId: schema.objectId,
          objectType: schema.objectType, schemaVersion: schema.schemaVersion,
          nativeSchemaVersion: admission.schemaVersion, create: admission.create,
          observedAt: admission.observedAt, provenance: provenance(scope) })
      })
    },
    async search(source: AuthorizedActionContext, input: FinanceClientSearchQuery) {
      return withAuthority(source, async actor => {
        const query = FinanceClientSearchQuerySchema.parse(input)
        const scope = await prepare(actor, query.authorityBindingId)
        const { schema, records } = await readRole(scope, query.role)
        const context = financeClientCursorContext(actor, scope.binding, query,
          scope.authority.updatedAt.toISOString(), schema.schemaVersion)
        const cursor = readFinanceClientCursor(deps.encryptionKeyRing, query.cursor, context)
        const page = await records.list({ query: query.query, cursor, limit: query.limit })
        if (page.records.length > query.limit
          || new Set(page.records.map(record => record.id)).size !== page.records.length)
          throw new FinanceClientError(502, 'schema_mismatch', 'FINANCE_CLIENT_INVALID_PAGE')
        await finishRead(actor, scope)
        return { binding: scope.binding,
          records: page.records.map(record => projectFinanceClientRecord(scope.binding, query.role, schema, record)),
          nextCursor: sealFinanceClientCursor(deps.encryptionKeyRing, page.nextCursor, context),
          coverage: page.nextCursor === null ? 'exhausted' as const : 'page' as const, provenance: provenance(scope) }
      })
    },
    async resolve(source: AuthorizedActionContext, input: FinanceClientRef) {
      return withAuthority(source, async actor => {
        const reference = FinanceClientRefSchema.parse(input)
        // Validate route scope before authority/namespace lookup or any foreign provider call.
        if (reference.organizationId !== actor.tenant.organizationId || reference.teamId !== actor.tenant.teamId)
          throw new FinanceClientError(404, 'not_found', 'FINANCE_CLIENT_SCOPE_NOT_FOUND')
        const scope = await prepare(actor, reference.authorityBindingId)
        const role = (['business', 'person'] as const).find(candidate => {
          try { return financeClientObjectId(candidate, scope.authority, scope.mapping, scope.catalog)
            === reference.nativeObjectId } catch (error) {
            if (error instanceof FinanceClientError && error.state === 'unconfigured') return false
            throw error
          }
        })
        if (!role) throw new FinanceClientError(409, 'unsupported', 'FINANCE_CLIENT_ROLE_UNSUPPORTED')
        const { schema, records } = await readRole(scope, role)
        let record: CrmRecord
        try { record = await records.get(reference.nativeRecordId) }
        catch (error) {
          const failure = financeClientFailure(error)
          // Hidden and missing records share one non-enumerating response.
          if (failure.state === 'not_found' || failure.state === 'denied')
            throw new FinanceClientError(404, 'not_found', 'FINANCE_CLIENT_NOT_FOUND')
          throw failure
        }
        if (record.id !== reference.nativeRecordId)
          throw new FinanceClientError(409, 'source_changed', 'FINANCE_CLIENT_RECORD_CHANGED')
        await finishRead(actor, scope)
        return { client: projectFinanceClientRecord(scope.binding, role, schema, record),
          binding: scope.binding, provenance: provenance(scope) }
      })
    },
    async transitionNamespace(source: AuthorizedActionContext,
      input: { endpoint: string; expectedNamespaceId: string }) {
      if (pairedFinanceCredentialId(source))
        throw new FinanceClientError(403, 'denied', 'FINANCE_CLIENT_PERSON_REQUIRED')
      return withAuthority(source, actor => transitionFinanceClientNamespace(deps.prisma, input, actor))
    },
  }
}
