import { FinanceNativeIdSchema,
  type FinanceNativeAllocationSource, type FinanceClientRef, type FinanceNativeEvent } from '@nessie/schemas'
import { FinanceNativeTransportDocumentsSchema, FinanceNativeTransportSnapshotSchema } from '@nessie/schemas/finance-native-transport'
import { SettlementContextSchema, SettlementSourceReadSchema, SettlementInvoiceReadSchema,
  SettlementInventorySchema, SettlementDetailSchema, SettlementPointSchema, type SettlementFilter,
  type SettlementContext, type SettlementPoint,
  type SettlementSourceRead } from './contracts'

export const snapshotOfPoint = (point: SettlementPoint) => ({ ledgerId: point.ledgerId,
  throughSequence: point.throughSequence, knownThrough: point.knownThrough, effectiveThrough: point.effectiveThrough })
const nativeLedgerId = (authority: { ledger: { kind: string; ledgerId?: string } }) =>
  authority.ledger.kind === 'native' ? authority.ledger.ledgerId : undefined
export const settlementSourceId = (source: FinanceNativeAllocationSource) =>
  source.kind === 'settlement' ? source.settlementId : source.creditId
export const sameSettlementParty = (left: FinanceClientRef, right: FinanceClientRef) =>
  left.provider === right.provider && left.organizationId === right.organizationId && left.teamId === right.teamId
  && left.authorityBindingId === right.authorityBindingId && left.nativeObjectId === right.nativeObjectId
  && left.nativeRecordId === right.nativeRecordId
export const assertSettlementPoint = (point: SettlementPoint, context: SettlementContext) => {
  if (point.ledgerId !== context.ledgerId || point.organizationId !== context.organizationId
    || point.teamId !== context.teamId) throw new Error('Settlement read scope mismatch')
}
export const readSettlementContext = (value: unknown, organizationId: string, teamId: string) => {
  const context = SettlementContextSchema.parse(value)
  if (context.organizationId !== organizationId || context.teamId !== teamId
    || (context.issuer && (context.issuer.organizationId !== organizationId || context.issuer.teamId !== teamId)))
    throw new Error('Settlement context scope mismatch')
  return context
}
const assertWindow = (event: FinanceNativeEvent, point: SettlementPoint) => {
  if (event.ledgerId !== point.ledgerId || BigInt(event.sequence) > BigInt(point.throughSequence)
    || event.knownAt > point.knownThrough || event.effectiveAt > point.effectiveThrough)
    throw new Error('Settlement event outside the selected boundary')
}
const assertHistory = (data: { allocations: SettlementSourceRead['allocations'];
  refunds?: SettlementSourceRead['refunds'] }, point: SettlementPoint) => {
  for (const row of data.allocations) {
    assertWindow(row.event, point)
    if (row.value.ledgerId !== point.ledgerId || row.value.operationId !== row.event.operationId)
      throw new Error('Allocation history scope mismatch')
    if (row.reversal) {
      assertWindow(row.reversal.event, point)
      if (row.reversal.value.allocationId !== row.value.id
        || row.reversal.value.operationId !== row.reversal.event.operationId
        || BigInt(row.reversal.event.sequence) <= BigInt(row.event.sequence))
        throw new Error('Allocation reversal lineage mismatch')
    }
  }
  for (const row of data.refunds ?? []) {
    assertWindow(row.event, point)
    if (row.value.ledgerId !== point.ledgerId || row.value.operationId !== row.event.operationId)
      throw new Error('Refund history scope mismatch')
  }
}
export const readSettlementInventory = (value: unknown, context: SettlementContext,
  filter?: SettlementFilter | null) => {
  const page = SettlementInventorySchema.parse(value)
  assertSettlementPoint(page.snapshot, context)
  if (page.settlements.some(row => nativeLedgerId(row.value.authority) !== context.ledgerId
    || row.value.authority.issuer.organizationId !== context.organizationId
    || row.value.authority.issuer.teamId !== context.teamId || row.event.ledgerId !== context.ledgerId))
    throw new Error('Settlement inventory scope mismatch')
  if (JSON.stringify(page.snapshot) !== JSON.stringify(page.coverage.point))
    throw new Error('Settlement coverage boundary mismatch')
  if ((page.pageCoverage === 'page') !== Boolean(page.nextCursor)) throw new Error('Settlement page coverage mismatch')
  if (filter !== undefined && ((filter === null && page.filter !== null)
    || (filter && (!page.filter || !sameSettlementParty(page.filter.client, filter.client)
      || page.settlements.some(row => !sameSettlementParty(row.value.economicDebtor, filter.client))))))
    throw new Error('Settlement filter mismatch')
  for (const row of page.settlements) {
    assertWindow(row.event, page.snapshot)
    if (row.value.operationId !== row.event.operationId) throw new Error('Settlement event mismatch')
  }
  return page
}
export const readSettlementDetail = (value: unknown, context: SettlementContext, settlementId: string) => {
  const data = SettlementDetailSchema.parse(value)
  assertSettlementPoint(data.snapshot, context)
  assertWindow(data.settlement.event, data.snapshot)
  const row = data.settlement
  if (row.value.id !== settlementId || nativeLedgerId(row.value.authority) !== context.ledgerId
    || row.value.authority.issuer.organizationId !== context.organizationId
    || row.value.authority.issuer.teamId !== context.teamId || row.value.operationId !== row.event.operationId
    || JSON.stringify(data.snapshot) !== JSON.stringify(data.coverage.point))
    throw new Error('Settlement detail scope mismatch')
  return data
}
export const readSettlementSource = (value: unknown, context: SettlementContext,
  source: FinanceNativeAllocationSource, point?: SettlementPoint) => {
  const data = SettlementSourceReadSchema.parse(value)
  assertSettlementPoint(data.coverage.point, context)
  const record = data.record.value
  const anchor = data.compatibility
  assertWindow(data.record.event, data.coverage.point)
  assertHistory(data, data.coverage.point)
  const original = 'money' in record ? record.money
    : { amount: record.calculation.grossAmount, currency: record.calculation.currency }
  if (record.id !== settlementSourceId(source) || data.capacity.source.kind !== source.kind
    || settlementSourceId(data.capacity.source) !== record.id
    || (source.kind === 'credit' && (!('kind' in record) || record.kind !== 'credit'))
    || (source.kind === 'settlement' && 'kind' in record)
    || nativeLedgerId(record.authority) !== context.ledgerId
    || record.authority.issuer.organizationId !== context.organizationId
    || record.authority.issuer.teamId !== context.teamId
    || !sameSettlementParty(record.economicDebtor, anchor.economicDebtor)
    || anchor.authority.issuer.issuerId !== record.authority.issuer.issuerId
    || nativeLedgerId(anchor.authority) !== context.ledgerId
    || data.record.event.operationId !== record.operationId
    || data.capacity.original.currency !== anchor.currency
    || data.capacity.original.currency !== original.currency || data.capacity.original.amount !== original.amount
    || [...data.allocations, ...data.refunds].some(row => row.value.source.kind !== source.kind
      || settlementSourceId(row.value.source) !== record.id)
    || data.capacity.throughSequence !== data.coverage.point.throughSequence
    || (point && JSON.stringify(data.coverage.point) !== JSON.stringify(point)))
    throw new Error('Settlement source mismatch')
  return data
}
export const readSettlementInvoice = (value: unknown, context: SettlementContext, invoiceId: string,
  source: SettlementSourceRead) => {
  const data = SettlementInvoiceReadSchema.parse(value)
  const document = data.document.value
  assertWindow(data.document.event, data.coverage.point)
  assertHistory(data, data.coverage.point)
  assertSettlementPoint(data.coverage.point, context)
  if (document.kind !== 'invoice' || document.id !== invoiceId || data.balance.invoiceId !== invoiceId
    || nativeLedgerId(document.authority) !== context.ledgerId
    || document.authority.issuer.issuerId !== source.compatibility.authority.issuer.issuerId
    || document.authority.issuer.organizationId !== context.organizationId
    || document.authority.issuer.teamId !== context.teamId
    || data.document.event.operationId !== document.operationId
    || data.balance.throughSequence !== data.coverage.point.throughSequence
    || data.balance.gross.amount !== document.calculation.grossAmount
    || data.balance.gross.currency !== document.calculation.currency
    || data.allocations.some(row => row.value.invoiceId !== invoiceId)
    || data.balance.outstanding.currency !== source.compatibility.currency
    || !sameSettlementParty(document.economicDebtor, source.compatibility.economicDebtor)
    || JSON.stringify(data.coverage.point) !== JSON.stringify(source.coverage.point))
    throw new Error('Settlement destination mismatch')
  return data
}
export const readSettlementDocuments = (value: unknown, context: SettlementContext,
  source: SettlementSourceRead, kind: 'invoice' | 'credit') => {
  const page = FinanceNativeTransportDocumentsSchema.parse(value)
  const point = SettlementPointSchema.parse(page.snapshot)
  assertSettlementPoint(point, context)
  if (JSON.stringify(point) !== JSON.stringify(source.coverage.point) || page.page.documents.length > 100)
    throw new Error('Settlement document boundary mismatch')
  if (!page.filter || page.filter.basis !== 'economic_debtor'
    || !sameSettlementParty(page.filter.client, source.compatibility.economicDebtor)
    || JSON.stringify(page.coverage.point) !== JSON.stringify(point)
    || page.page.throughSequence !== point.throughSequence) throw new Error('Document filter mismatch')
  const documents = page.page.documents
  if (documents.some(item => item.kind !== kind || nativeLedgerId(item.authority) !== context.ledgerId
    || !sameSettlementParty(item.economicDebtor, source.compatibility.economicDebtor)))
    throw new Error('Settlement document scope mismatch')
  return { documents, nextCursor: page.nextCursor, point }
}
export const settlementPath = (id: string) => '/finance/live/settlements/'
  + encodeURIComponent(FinanceNativeIdSchema.parse(id))

const inventoryLocationKeys = ['settlementTrail', 'settlementThrough', 'settlementKnown', 'settlementEffective'] as const
export const readSettlementInventoryLocation = (params: URLSearchParams, ledgerId: string) => {
  try {
    if (inventoryLocationKeys.some(key => params.getAll(key).length > 1)) return null
    const trail: unknown = JSON.parse(params.get('settlementTrail') ?? '[]')
    if (!Array.isArray(trail) || trail.length > 256 || trail.some(item => typeof item !== 'string'
      || item.length < 1 || item.length > 4096)) return null
    const supplied = inventoryLocationKeys.slice(1).map(key => params.get(key))
    if (supplied.some(Boolean) && !supplied.every(Boolean)) return null
    if (trail.length && !supplied.every(Boolean)) return null
    const snapshot = FinanceNativeTransportSnapshotSchema.parse({ ledgerId, ...(supplied.every(Boolean)
      ? { throughSequence: supplied[0], knownThrough: supplied[1], effectiveThrough: supplied[2] } : {}) })
    return { trail: trail as string[], snapshot }
  } catch { return null }
}
export const writeSettlementInventoryLocation = (params: URLSearchParams, trail: string[], point?: SettlementPoint) => {
  const next = new URLSearchParams(params)
  for (const key of inventoryLocationKeys) next.delete(key)
  if (point) {
    next.set('settlementTrail', JSON.stringify(trail)); next.set('settlementThrough', point.throughSequence)
    next.set('settlementKnown', point.knownThrough); next.set('settlementEffective', point.effectiveThrough)
  }
  return next
}
