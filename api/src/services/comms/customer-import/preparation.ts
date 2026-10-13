import { createHash, randomUUID } from 'node:crypto'
import type { CommsCrmAuthority } from '@prisma/client'
import { COMMS_CUSTOMER_IMPORT_LIMITS, type AuthorizedActionContext, type CommsCustomerImportCreate,
  type CommsCustomerImportMapping, type CommsCustomerImportSelection } from '@nessie/schemas'
import { loadVisibleCustomerAuthority } from '../customer-authority-access.js'
import { emitAuditEvent } from '../../audit.js'
import { CustomerImportError } from './errors.js'
import { importNow, type CustomerImportDeps } from './deps.js'
import { stageImportSource } from './source-staging.js'
import { openImportStaging, sealImportStaging, selectedImportRows, type CustomerImportStaging } from './staging.js'
import { assertImportEditable, importAuditActor, loadCustomerImport, renewCustomerImportLease,
  requireImportHuman, saveCustomerImport, withCustomerImportLease } from './store.js'
import { readCustomerImport } from './view.js'
import { checkImportMapping, convertImportRows, importMappingHash } from './conversion.js'
import { suggestCustomerImportMapping } from './model.js'

const importProviderFor = async (
  deps: CustomerImportDeps, authority: CommsCrmAuthority, actor: AuthorizedActionContext,
) => {
  const provider = await deps.providerFor(authority, actor)
  if (!provider.import) throw new CustomerImportError(503, 'IMPORT_PROVIDER_UNAVAILABLE', 'This CRM provider cannot import spreadsheets.')
  return provider.import
}
export const createCustomerImport = async (
  deps: CustomerImportDeps, actor: AuthorizedActionContext, input: CommsCustomerImportCreate,
) => {
  requireImportHuman(actor)
  const authority = await loadVisibleCustomerAuthority(deps.prisma, actor, input.teamId)
  if (!authority) throw new CustomerImportError(404, 'CRM_SCOPE_NOT_FOUND', 'CRM scope not found.')
  const source = await stageImportSource(deps, actor, input)
  const id = randomUUID(), now = importNow(deps)
  const stage: CustomerImportStaging = { workbook: source.workbook, selection: null, properties: [], mappings: [],
    schemaHash: null, suggestion: { state: 'idle', code: null, message: null }, validation: null, propertyAttempts: [],
    remote: source.remote, included: null }
  await deps.prisma.commsCustomerImportBatch.create({ data: {
    id, organizationId: actor.tenant.organizationId, ownerSubject: actor.actor.actorId, teamId: input.teamId,
    authorityId: authority.id, authorityUpdatedAt: authority.updatedAt, provider: authority.provider,
    // Another service still has pages to give: nothing else may start until the read ends.
    state: source.remote?.cursor ? 'reading' : 'source',
    source: source.source, sourceHash: source.source.hash, sourceAttachmentId: source.attachmentId,
    sourceAttachmentFingerprint: source.attachmentFingerprint,
    stagingCiphertext: sealImportStaging(deps.encryption, id, stage),
    expiresAt: new Date(now.getTime() + COMMS_CUSTOMER_IMPORT_LIMITS.stagingHours * 3600000),
  } })
  await emitAuditEvent(deps.prisma, { actorContext: importAuditActor(actor, input.teamId), action: 'comms.customer_import.staged',
    resourceType: 'comms_customer_import', resourceId: id, outcome: 'success',
    metadata: { teamId: input.teamId, provider: authority.provider,
      sourceKind: source.source.kind, sourceVersionId: source.source.versionId } })
  return readCustomerImport(deps, actor, id)
}

export const previewCustomerImport = async (deps: CustomerImportDeps, actor: AuthorizedActionContext, id: string,
  selection?: CommsCustomerImportSelection) => {
  await withCustomerImportLease(deps, actor, id, async ({ batch, authority, leaseToken }) => {
    assertImportEditable(batch)
    const stage = openImportStaging(deps.encryption, batch)
    assertImportRead(stage)
    if (selection) stage.selection = selection
    if (!stage.selection) throw new CustomerImportError(400, 'IMPORT_SELECTION_REQUIRED', 'Choose a worksheet and header row.')
    const sheet = stage.workbook.find((sheet) => sheet.name === stage.selection?.sheet)
    const header = sheet?.rows.find((row) => row.ordinal === stage.selection?.headerRow)
    if (!sheet || !header) throw new CustomerImportError(400, 'INVALID_SELECTION', 'Choose an existing worksheet header row.')
    const rows = selectedImportRows(stage)
    if (!rows.length) throw new CustomerImportError(400, 'EMPTY_SELECTION', 'The worksheet has no rows after this header.')
    const provider = await importProviderFor(deps, authority, actor)
    const live = await provider.properties()
    stage.properties = live.properties; stage.schemaHash = live.schemaHash
    await loadCustomerImport(deps, actor, id)
    const proposed = await suggestCustomerImportMapping({ modelClient: deps.modelClient, actor,
      teamId: batch.teamId, rows, columns: Array.from({ length: sheet.columns }, (_, index) =>
        ({ index, header: String(header.values[index] ?? '') })), properties: live.properties })
    stage.mappings = proposed.mappings; stage.suggestion = proposed.suggestion; stage.validation = null
    // A new table or mapping is a new set of people: the earlier choice of rows no longer names them.
    stage.included = null
    // Source/mapping edits cannot erase a prior ambiguous property-write intent.
    await saveCustomerImport(deps, batch, leaseToken, stage, { state: 'mapping', totalRows: rows.length,
      mappingHash: null, schemaHash: live.schemaHash, noticeCode: null })
  })
  return readCustomerImport(deps, actor, id)
}

export const mapCustomerImport = async (deps: CustomerImportDeps, actor: AuthorizedActionContext, id: string,
  mappings: CommsCustomerImportMapping[]) => {
  await withCustomerImportLease(deps, actor, id, async ({ batch, authority, leaseToken }) => {
    assertImportEditable(batch)
    const stage = openImportStaging(deps.encryption, batch)
    const sheet = stage.workbook.find((sheet) => sheet.name === stage.selection?.sheet)
    if (!sheet) throw new CustomerImportError(409, 'IMPORT_SELECTION_REQUIRED', 'Choose the worksheet and header first.')
    const live = await (await importProviderFor(deps, authority, actor)).properties()
    stage.properties = live.properties; stage.schemaHash = live.schemaHash
    checkImportMapping(mappings, live.properties, sheet.columns, batch.provider)
    stage.mappings = mappings; stage.validation = null; stage.included = null
    await saveCustomerImport(deps, batch, leaseToken, stage, { state: 'mapping', totalRows: selectedImportRows(stage).length,
      mappingHash: importMappingHash(mappings), schemaHash: live.schemaHash, noticeCode: null })
  })
  return readCustomerImport(deps, actor, id)
}

/** Complete dry-run conversion is local after a live schema read: no mutation probes or property writes. */
export const validateCustomerImport = async (deps: CustomerImportDeps, actor: AuthorizedActionContext, id: string) => {
  await withCustomerImportLease(deps, actor, id, async ({ batch, authority, leaseToken }) => {
    assertImportEditable(batch)
    const stage = openImportStaging(deps.encryption, batch)
    if (!batch.mappingHash) throw new CustomerImportError(409, 'IMPORT_MAPPING_REQUIRED', 'Save the column mapping first.')
    const live = await (await importProviderFor(deps, authority, actor)).properties()
    if (live.schemaHash !== batch.schemaHash) throw new CustomerImportError(409, 'SCHEMA_CHANGED', 'The CRM schema changed. Review the mapping again.')
    const rows = selectedImportRows(stage)
    const converted = convertImportRows({ rows, mappings: stage.mappings, properties: live.properties })
    stage.validation = rows.map((row) => {
      const result = converted.get(row.ordinal)!
      return 'values' in result ? { ordinal: row.ordinal, outcome: 'pending' as const, code: null, reason: null,
        propertyKey: null, recordKey: null, retryEligible: false } : result
    })
    await saveCustomerImport(deps, batch, leaseToken, stage, { noticeCode: null })
  })
  return readCustomerImport(deps, actor, id)
}

export const confirmCustomerImport = async (deps: CustomerImportDeps, actor: AuthorizedActionContext, id: string) => {
  await withCustomerImportLease(deps, actor, id, async ({ batch, authority, leaseToken }) => {
    assertImportEditable(batch)
    const stage = openImportStaging(deps.encryption, batch)
    if (!batch.mappingHash || importMappingHash(stage.mappings) !== batch.mappingHash) {
      throw new CustomerImportError(409, 'IMPORT_MAPPING_REQUIRED', 'Save the column mapping first.')
    }
    const provider = await importProviderFor(deps, authority, actor)
    let live = await provider.properties()
    const newMappings = stage.mappings.filter((mapping) => mapping.destination.kind === 'new')
    const original = stage.properties.filter((property) => !newMappings.some((mapping) =>
      mapping.destination.kind !== 'ignore' && property.key === mapping.destination.key))
    const checkLiveSchema = () => {
      const liveOriginal = live.properties.filter((property) => !newMappings.some((mapping) =>
        mapping.destination.kind !== 'ignore' && property.key === mapping.destination.key))
      if (JSON.stringify(original) !== JSON.stringify(liveOriginal)
        || (!newMappings.length && live.schemaHash !== stage.schemaHash)) {
        throw new CustomerImportError(409, 'SCHEMA_CHANGED', 'The CRM schema changed. Review the mapping again.')
      }
      for (const mapping of newMappings) {
        if (mapping.destination.kind !== 'new') continue
        const destination = mapping.destination
        const exists = live.properties.find((property) => property.key === destination.key)
        if (exists && (exists.type !== 'text' || !exists.writable || exists.multi || exists.label !== destination.label)) {
          throw new CustomerImportError(409, 'PROPERTY_CONFLICT', 'The requested property exists with a different definition.')
        }
      }
      const prepared = stage.mappings.map((mapping) => {
        const destination = mapping.destination
        return destination.kind === 'new' && live.properties.some((property) => property.key === destination.key)
          ? { column: mapping.column, destination: { kind: 'existing' as const, key: destination.key } } : mapping
      })
      const sheet = stage.workbook.find((entry) => entry.name === stage.selection?.sheet)
      checkImportMapping(prepared, live.properties, sheet?.columns ?? 0, batch.provider)
    }
    checkLiveSchema()
    for (const mapping of newMappings) {
      if (mapping.destination.kind !== 'new') continue
      await loadCustomerImport(deps, actor, id)
      await renewCustomerImportLease(deps, id, leaseToken)
      const { key, label } = mapping.destination
      const exists = live.properties.find((property) => property.key === key)
      if (exists) {
        if (exists.type !== 'text' || !exists.writable || exists.multi || exists.label !== label) {
          throw new CustomerImportError(409, 'PROPERTY_CONFLICT', 'The requested property exists with a different definition.')
        }
        continue
      }
      if (stage.propertyAttempts.includes(key)) {
        await saveCustomerImport(deps, batch, leaseToken, stage, { state: 'blocked', noticeCode: 'PROPERTY_WRITE_UNCERTAIN' })
        return
      }
      stage.propertyAttempts.push(key)
      await saveCustomerImport(deps, batch, leaseToken, stage, { state: 'mapping' })
      try {
        const outcome = await provider.defineTextProperty({ key, label })
        if (outcome.state !== 'done') {
          // A definite refusal permits another explicit confirm after CRM permissions/input are resolved.
          stage.propertyAttempts = stage.propertyAttempts.filter((attempt) => attempt !== key)
          await saveCustomerImport(deps, batch, leaseToken, stage, { state: outcome.state, noticeCode: outcome.code })
          return
        }
      } catch {
        await saveCustomerImport(deps, batch, leaseToken, stage, { state: 'blocked', noticeCode: 'PROPERTY_WRITE_UNCERTAIN' })
        return
      }
      live = await provider.properties()
      checkLiveSchema()
      if (!live.properties.some((property) => property.key === key && property.type === 'text' && property.writable)) {
        await saveCustomerImport(deps, batch, leaseToken, stage, { state: 'blocked', noticeCode: 'PROPERTY_WRITE_UNCERTAIN' })
        return
      }
    }
    stage.mappings = stage.mappings.map((mapping) => mapping.destination.kind === 'new'
      ? { column: mapping.column, destination: { kind: 'existing' as const, key: mapping.destination.key } } : mapping)
    checkLiveSchema()
    stage.properties = live.properties; stage.schemaHash = live.schemaHash; stage.validation = null
    const hash = importMappingHash(stage.mappings)
    await saveCustomerImport(deps, batch, leaseToken, stage, { state: 'ready', schemaHash: live.schemaHash,
      mappingHash: hash, noticeCode: null })
    await emitAuditEvent(deps.prisma, { actorContext: importAuditActor(actor, batch.teamId), action: 'comms.customer_import.confirmed',
      resourceType: 'comms_customer_import', resourceId: id, outcome: 'success',
      metadata: { teamId: batch.teamId, totalRows: batch.totalRows, newProperties: newMappings.length,
        mappingHash: hash, sourceHash: batch.sourceHash } })
  })
  return readCustomerImport(deps, actor, id)
}

export const cancelCustomerImport = async (deps: CustomerImportDeps, actor: AuthorizedActionContext, id: string) => {
  await withCustomerImportLease(deps, actor, id, async ({ batch, leaseToken }) => {
    await saveCustomerImport(deps, batch, leaseToken, null, { state: 'cancelled', noticeCode: 'IMPORT_CANCELLED' })
    await emitAuditEvent(deps.prisma, { actorContext: importAuditActor(actor, batch.teamId), action: 'comms.customer_import.cancelled',
      resourceType: 'comms_customer_import', resourceId: id, outcome: 'success', metadata: { totalRows: batch.totalRows } })
  })
  return readCustomerImport(deps, actor, id)
}

/** Nothing reads a table another service is still filling. */
export function assertImportRead(stage: CustomerImportStaging): void {
  if (stage.remote?.cursor) {
    throw new CustomerImportError(409, 'IMPORT_STILL_READING', 'The source is still being read. Continue reading first.')
  }
}

export const importArgumentsHash = (values: Record<string, unknown>): string =>
  createHash('sha256').update(JSON.stringify(values)).digest('hex')
