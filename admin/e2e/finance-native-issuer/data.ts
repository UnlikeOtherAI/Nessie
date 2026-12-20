import { ApiClientError } from '@nessie/client-core'
import type { FinanceNativeReceipt, FinanceNativeSeries } from '@nessie/schemas'
import type { FinanceNativeIssuerState } from '@nessie/schemas/finance-native-operations'
import { issuerAttemptHash, type IssuerAttempt } from '../../src/facades/finance-native-issuer/attempts'
import type { FinanceNativeIssuerGateway } from '../../src/facades/finance-native-issuer/gateway'

export const issuerIds = { organizationId: '11111111-1111-4111-8111-111111111111',
  teamId: '22222222-2222-4222-8222-222222222222', ledgerId: '33333333-3333-4333-8333-333333333333',
  issuerId: '44444444-4444-4444-8444-444444444444' }
/** Synthetic local fixture only. No evidence, authority, legal admission or live record is supplied. */
export const fixtureIssuerState = (): FinanceNativeIssuerState => ({ configuration: {
  schemaVersion: 1, reference: { organizationId: issuerIds.organizationId, teamId: issuerIds.teamId,
    issuerId: issuerIds.issuerId, configurationVersion: 1 },
  business: { legalName: 'Fixture Harbour Ltd', registrations: [], taxRegistrations: [] },
  issuingCountryCode: null, defaultCurrencyCode: null, ruleset: null, retentionPolicy: null,
}, commercialProfile: null, configurationHash: 'b'.repeat(64),
operationId: '55555555-5555-4555-8555-555555555555', issueReadiness: 'unavailable' })
export const createIssuerFixture = (first = false) => {
  let state: FinanceNativeIssuerState | null = first ? null : fixtureIssuerState()
  let ledgerId: string | null = first ? null : issuerIds.ledgerId
  let view = true; let configure = true; let createSeries = true; let lost = false; let readFailure = false
  const writes: IssuerAttempt[] = []; const reads: string[] = []
  const receipts = new Map<string, FinanceNativeReceipt>(); const rows: FinanceNativeSeries[] = []
  let hold: Promise<void> | null = null; let release: () => void = () => undefined
  const deny = () => { throw new ApiClientError('Synthetic refusal', 'FINANCE_NATIVE_FORBIDDEN', 403) }
  const gateway: FinanceNativeIssuerGateway = {
    context: async () => ({ organizationId: issuerIds.organizationId, teamId: issuerIds.teamId,
      ledgerId, actions: { view, configure, createSeries } }),
    issuer: async id => {
      reads.push('issuer'); if (!view) return deny()
      if (readFailure) throw new Error('Synthetic read loss')
      if (id !== ledgerId) throw new Error('Fixture ledger mismatch')
      return structuredClone(state)
    },
    series: async id => {
      reads.push('series'); if (!view) return deny()
      if (id !== ledgerId) throw new Error('Fixture ledger mismatch')
      return structuredClone(rows)
    },
    recover: async attempt => {
      reads.push('recovery'); if (!view) return deny()
      return { receipt: receipts.get(attempt.command.key) ?? null, customerAvailability: 'not_asserted' }
    },
    execute: async attempt => {
      writes.push(structuredClone(attempt))
      if (hold) await hold
      if (attempt.action === 'issuer.configure' ? !configure : !createSeries) return deny()
      const old = receipts.get(attempt.command.key)
      if (old) {
        if (old.inputHash !== await issuerAttemptHash(attempt))
          throw new ApiClientError('Synthetic collision', 'FINANCE_NATIVE_OPERATION_COLLISION', 409)
        return { receipt: old, replayed: true }
      }
      if (attempt.action === 'issuer.configure') {
        if ((state?.configuration.reference.configurationVersion ?? 0) !== attempt.command.expectedConfigurationVersion)
          throw new ApiClientError('Synthetic CAS', 'FINANCE_NATIVE_STALE_ISSUER', 409)
        ledgerId = attempt.command.ledgerId
        state = { configuration: structuredClone(attempt.command.configuration),
          commercialProfile: structuredClone(attempt.command.commercialProfile),
          ...(attempt.command.appearance !== undefined ? { appearance: structuredClone(attempt.command.appearance) } : {}),
          configurationHash: 'c'.repeat(64),
          operationId: crypto.randomUUID(), issueReadiness: 'unavailable' }
      } else {
        if (state?.configuration.reference.configurationVersion !== attempt.command.issuer.configurationVersion)
          throw new ApiClientError('Synthetic CAS', 'FINANCE_NATIVE_STALE_ISSUER', 409)
        if (rows.some(row => row.prefix === attempt.command.prefix))
          throw new ApiClientError('Synthetic series clash', 'FINANCE_NATIVE_SERIES_CONFLICT', 409)
        rows.push({ id: attempt.command.seriesId, ledgerId: attempt.command.ledgerId,
          issuerId: attempt.command.issuer.issuerId, kind: attempt.command.kind, prefix: attempt.command.prefix,
          firstNumber: attempt.command.firstNumber, nextNumber: attempt.command.firstNumber,
          numberingPolicy: attempt.command.numberingPolicy })
      }
      const receipt: FinanceNativeReceipt = { id: crypto.randomUUID(), key: attempt.command.key,
        ledgerId: attempt.command.ledgerId, contractVersion: 1, action: attempt.action,
        inputHash: await issuerAttemptHash(attempt),
        resultId: attempt.action === 'issuer.configure' ? attempt.command.configuration.reference.issuerId
          : attempt.command.seriesId, actor: { humanSubject: 'synthetic-local-fixture', agentId: null },
        outcome: 'committed', sequence: String(receipts.size + 1), knownAt: '2026-11-08T12:00:00Z',
        effectiveAt: '2026-11-08T12:00:00Z' }
      receipts.set(attempt.command.key, receipt)
      if (lost) { lost = false; throw new Error('Synthetic response loss') }
      return { receipt, replayed: false }
    },
  }
  return { gateway, writes, reads, receipts, rows, get state() { return state },
    actions: (next: { view?: boolean; configure?: boolean; createSeries?: boolean }) => {
      view = next.view ?? view; configure = next.configure ?? configure
      createSeries = next.createSeries ?? createSeries
    },
    loseResponse: () => { lost = true }, failReads: (value: boolean) => { readFailure = value },
    compete: () => { if (state) state = { ...state, configuration: { ...state.configuration,
      reference: { ...state.configuration.reference,
        configurationVersion: state.configuration.reference.configurationVersion + 1 },
      business: { ...state.configuration.business, legalName: 'Newer fixture legal name' } } } },
    hold: () => { hold = new Promise<void>(done => { release = done }) },
    release: () => { hold = null; release() },
  }
}
