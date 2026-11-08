import assert from 'node:assert/strict'
import test from 'node:test'
import {
  FINANCE_CAPABILITY_IDS, FinanceCapabilityAvailabilitySchema, FinanceCapabilityManifestSchema,
  FinanceDataStateSchema, FinanceSourceDisclosureSchema, createFinanceFoundationManifest,
  isFinanceCapabilityAvailable, isFinanceCashAmountAvailable, recordFinanceSourceDisclosure,
} from '../finance-capabilities.js'

const manifest = () => createFinanceFoundationManifest({
  organizationId: '00000000-0000-4000-8000-000000000001', teamId: '00000000-0000-4000-8000-000000000002',
  evaluatedAt: '2026-11-08T00:00:00.000Z', issuerReadiness: { status: 'unconfigured', reasons: ['issuer_not_configured'] },
})
const available = { status: 'available' } as const

test('foundation inventory enables no operation or financial effect', () => {
  const base = manifest()
  assert.deepEqual(Object.keys(base.capabilities), [...FINANCE_CAPABILITY_IDS])
  for (const capability of FINANCE_CAPABILITY_IDS) assert.equal(isFinanceCapabilityAvailable(base, capability), false)
  assert.deepEqual(base.capabilities.native_issue, {
    status: 'unavailable', reasons: ['ruleset_not_established', 'correction_path_not_ready'],
  })
  assert.equal(base.capabilities.payment_execute.status, 'unsupported')
  assert.equal(base.capabilities.collection_timing_prediction.status, 'unsupported')
  assert.equal(base.capabilities.collection_risk_prediction.status, 'unsupported')
})

test('operation statuses distinguish unsupported, unconfigured, denied and unavailable', () => {
  for (const candidate of [
    { status: 'unsupported', reasons: ['provider_operation_unsupported'] },
    { status: 'unconfigured', reasons: ['provider_not_bound'] },
    { status: 'denied', reasons: ['source_denied'] },
    { status: 'unavailable', reasons: ['source_unavailable'] }, available,
  ]) assert.deepEqual(FinanceCapabilityAvailabilitySchema.parse(candidate), candidate)
  for (const candidate of [
    { status: 'denied', reasons: ['source_unavailable'] }, { status: 'available', reasons: ['policy_denied'] },
    { status: 'unavailable', reasons: [] }, { status: 'unavailable', reasons: ['raw customer value'] },
    { status: 'unsupported', reasons: ['not_implemented'], count: 14 },
  ]) assert.equal(FinanceCapabilityAvailabilitySchema.safeParse(candidate).success, false)
})

test('invoice reads and settlement recording never grant issue, delivery or payment execution', () => {
  const base = manifest()
  const result = FinanceCapabilityManifestSchema.parse({ ...base, capabilities: { ...base.capabilities,
    invoice_read: available, settlement_record: available } })
  assert.equal(isFinanceCapabilityAvailable(result, 'invoice_read'), true)
  assert.equal(isFinanceCapabilityAvailable(result, 'settlement_record'), true)
  for (const key of ['native_issue', 'native_correction', 'delivery', 'payment_execute', 'external_sales_issue'] as const) {
    assert.equal(isFinanceCapabilityAvailable(result, key), false)
  }
})

test('cash amount admission does not admit intervals, learned dates/risk or pipeline', () => {
  const base = manifest()
  const result = FinanceCapabilityManifestSchema.parse({ ...base, capabilities: { ...base.capabilities,
    cash_amount_prediction: available }, cashAmountHorizons: { ...base.cashAmountHorizons,
    '7d': { ...base.cashAmountHorizons['7d'], pointAmount: available } } })
  assert.equal(isFinanceCapabilityAvailable(result, 'cash_amount_prediction'), true)
  assert.equal(isFinanceCashAmountAvailable(result, '7d', 'pointAmount'), true)
  assert.equal(isFinanceCashAmountAvailable(result, '30d', 'pointAmount'), false)
  assert.equal(isFinanceCashAmountAvailable(result, '90d', 'pointAmount'), false)
  assert.equal(isFinanceCashAmountAvailable(result, '7d', 'amountInterval'), false)
  assert.equal(FinanceCapabilityManifestSchema.safeParse({ ...result,
    cashAmountHorizons: base.cashAmountHorizons }).success, false)
  for (const key of ['cash_amount_interval', 'collection_timing_prediction', 'collection_risk_prediction',
    'commercial_pipeline', 'receivables_schedule'] as const) assert.equal(isFinanceCapabilityAvailable(result, key), false)
})

test('amount intervals cannot bypass their horizon point admission', () => {
  const base = manifest()
  assert.equal(FinanceCapabilityManifestSchema.safeParse({ ...base, capabilities: { ...base.capabilities,
    cash_amount_interval: available }, cashAmountHorizons: { ...base.cashAmountHorizons,
    '7d': { ...base.cashAmountHorizons['7d'], amountInterval: available } } }).success, false)
})

test('native issue requires ready configuration and the supported correction path', () => {
  const base = manifest()
  const candidate = { ...base, capabilities: { ...base.capabilities, native_issue: available } }
  assert.equal(FinanceCapabilityManifestSchema.safeParse(candidate).success, false)
  const configured = { ...candidate, issuerReadiness: { status: 'ready', reasons: [] } }
  assert.equal(FinanceCapabilityManifestSchema.safeParse(configured).success, false)
  assert.equal(FinanceCapabilityManifestSchema.safeParse({ ...configured, nativeCorrectionReadiness: 'ready' }).success, true)
  // Product correction readiness does not invent an additional caller entitlement.
  assert.equal(FinanceCapabilityManifestSchema.safeParse({ ...configured, nativeCorrectionReadiness: 'ready',
    capabilities: { ...configured.capabilities, native_correction: { status: 'denied', reasons: ['policy_denied'] } },
  }).success, true)
})

test('manifest requires every independent operation and refuses blanket switches or role inventions', () => {
  const base = manifest()
  assert.equal(FinanceCapabilityManifestSchema.safeParse({ ...base, financeEnabled: true }).success, false)
  assert.equal(FinanceCapabilityManifestSchema.safeParse({ ...base, uoaRoles: ['finance-admin'] }).success, false)
  const missing = { ...base.capabilities } as Partial<typeof base.capabilities>
  delete missing.payment_execute
  assert.equal(FinanceCapabilityManifestSchema.safeParse({ ...base, capabilities: missing }).success, false)
  assert.equal(FinanceCapabilityManifestSchema.safeParse({ ...base, capabilities: {
    ...base.capabilities, invoice_read: { ...available, amount: '0.00' } } }).success, false)
  assert.equal(FinanceDataStateSchema.parse('complete_zero'), 'complete_zero')
  assert.equal(FinanceCapabilityAvailabilitySchema.safeParse({ status: 'complete_zero' }).success, false)
})

test('unrepresentable or empty source basis cannot enter agent context as unrestricted', () => {
  const seen: unknown[] = []
  const sink = { addAll: (scopes: readonly unknown[]) => { seen.push(...scopes) } }
  assert.equal(recordFinanceSourceDisclosure({ status: 'unavailable', reason: 'disclosure_unrepresentable' }, sink), false)
  assert.deepEqual(seen, [])
  assert.equal(FinanceSourceDisclosureSchema.safeParse({ status: 'representable', basisScopes: [] }).success, false)
  assert.equal(FinanceSourceDisclosureSchema.safeParse({ status: 'representable', basisScopes: [
    { scopeType: 'finance_document', scopeId: 'unsupported-vocabulary' },
  ] }).success, false)
  const basisScopes: [{ scopeType: 'project'; scopeId: string }] = [
    { scopeType: 'project', scopeId: 'canonical-project-authority' },
  ]
  assert.equal(recordFinanceSourceDisclosure({ status: 'representable', basisScopes }, sink), true)
  assert.deepEqual(seen, basisScopes)
})
