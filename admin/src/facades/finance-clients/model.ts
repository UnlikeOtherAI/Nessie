import type { FinanceClientBinding, FinanceClientRef, FinanceClientRoleCapability,
  FinanceClientCapabilities, FinanceClientPage, FinanceClientResolution, FinanceClientRole } from '@nessie/schemas'
import { FinanceClientRefSchema } from '@nessie/schemas'

export const financeClientPath = (ref: FinanceClientRef): string =>
  '/finance/live/clients/' + [ref.provider, ref.teamId, ref.authorityBindingId,
    ref.nativeObjectId, ref.nativeRecordId].map(encodeURIComponent).join('/')

/** Organisation is authenticated context. A copied binding is never replaced with the current one. */
export const financeRouteReference = (
  params: Record<string, string | undefined>, organizationId?: string, selectedTeamId?: string,
): FinanceClientRef | null => {
  if (!selectedTeamId || params.teamId !== selectedTeamId) return null
  const result = FinanceClientRefSchema.safeParse({ organizationId, teamId: params.teamId,
    provider: params.provider, authorityBindingId: params.bindingId,
    nativeObjectId: params.objectId, nativeRecordId: params.recordId })
  return result.success ? result.data : null
}

export const sameFinanceReference = (a: FinanceClientRef, b: FinanceClientRef): boolean =>
  a.organizationId === b.organizationId && a.teamId === b.teamId && a.provider === b.provider
  && a.authorityBindingId === b.authorityBindingId && a.nativeObjectId === b.nativeObjectId
  && a.nativeRecordId === b.nativeRecordId

export const sameFinanceBinding = (a: FinanceClientBinding, b: FinanceClientBinding): boolean =>
  a.organizationId === b.organizationId && a.teamId === b.teamId && a.provider === b.provider
  && a.authorityBindingId === b.authorityBindingId && a.authorityId === b.authorityId && a.namespaceId === b.namespaceId

export const referenceFromCrm = (binding: FinanceClientBinding, roles: FinanceClientRoleCapability[],
  crm: { provider: string; teamId: string; authorityId?: string; objectId: string; recordId: string },
): FinanceClientRef | null => binding.provider === crm.provider && binding.teamId === crm.teamId
  && binding.authorityId === crm.authorityId
  && roles.some(role => role.state === 'ready' && role.nativeObjectId === crm.objectId)
  ? { organizationId: binding.organizationId, teamId: binding.teamId, provider: binding.provider,
      authorityBindingId: binding.authorityBindingId, nativeObjectId: crm.objectId, nativeRecordId: crm.recordId }
  : null

export const FINANCE_CLIENT_LEASE_MS = 30_000
export const financeLeaseValid = (receivedAt: number, now: number, minimum: number): boolean =>
  receivedAt >= minimum && now >= receivedAt && now - receivedAt < FINANCE_CLIENT_LEASE_MS

type Ready = Extract<FinanceClientCapabilities, { state: 'ready' }>

const currentDirectory = (source: Ready, result: FinanceClientPage | FinanceClientResolution) =>
  sameFinanceBinding(result.binding, source.binding)
  && result.provenance.authorityVersion === source.provenance.authorityVersion
  && result.provenance.catalogSchemaVersion === source.provenance.catalogSchemaVersion

const currentRecord = (source: Ready, client: FinanceClientResolution['client']) => {
  const reference = client.reference
  const role = source.roles.find(item => item.state === 'ready' && item.nativeObjectId === reference.nativeObjectId)
  return reference.organizationId === source.binding.organizationId && reference.teamId === source.binding.teamId
    && reference.provider === source.binding.provider
    && reference.authorityBindingId === source.binding.authorityBindingId
    && role?.state === 'ready' && role.role === client.role && role.schemaVersion === client.schemaVersion
}

/** A changed directory is neither a pending read nor a successful empty search. */
export const currentFinanceClientPage = (role: FinanceClientRole, source: Ready, page: FinanceClientPage): boolean =>
  currentDirectory(source, page) && page.records.every(record => record.role === role && currentRecord(source, record))

/** Shared admission check for current CRM presentation; saved document names never enter it. */
export const currentFinanceClient = (reference: FinanceClientRef,
  source: Ready, resolved: FinanceClientResolution): boolean =>
  currentDirectory(source, resolved) && sameFinanceReference(resolved.client.reference, reference)
    && currentRecord(source, resolved.client)
