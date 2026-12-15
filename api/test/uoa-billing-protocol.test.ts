import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

import {
  billingConsumerActionV1ConformanceFixtures,
  billingCreditsV1ConformanceFixture,
  billingCustomerInvoiceDetailV1ConformanceFixture,
  billingStatementV2ConformanceFixture,
  type BillingCreditsManagerV1,
  type BillingCreditsMemberV1,
} from '@unlikeotherai/billing-statement-protocol'

import {
  parseBillingCancellationConfirmationV1,
  parseBillingCancellationConfirmRequest,
  parseBillingCancellationPreviewV1,
  parseBillingCreditsV1,
  parseBillingHostedRedirectResponse,
  parseBillingStatementV2,
  parseBillingCycleDetailV2,
  parseBillingCustomerInvoiceDetailV1,
} from '../src/services/uoa-billing-protocol.js'

describe('public UOA billing protocol consumer', () => {
  it('validates the actual finalized UOA manual invoice cycle and rejects private or incomplete projections', () => {
    const cycle = JSON.parse(readFileSync(new URL('./fixtures/nessie-finalized-manual-cycle.json',
      import.meta.url), 'utf8')) as Record<string, unknown>
    assert.deepEqual(parseBillingCycleDetailV2(cycle), cycle)
    assert.equal(parseBillingCycleDetailV2({ ...cycle, raw_units: { input: 100 } }), null)
    assert.equal(parseBillingCycleDetailV2({ ...cycle, totals: [{}] }), null)
    assert.equal(parseBillingCycleDetailV2({ ...cycle, scope: {
      ...(cycle.scope as Record<string, unknown>), team_id: 'forged-team',
    } }), null)
  })

  it('accepts the actual taxed mixed-product cycle without exposing a shared legal PDF', () => {
    const cycle = JSON.parse(readFileSync(new URL('./fixtures/nessie-finalized-taxed-mixed-cycle.json',
      import.meta.url), 'utf8')) as Record<string, unknown>
    assert.deepEqual(parseBillingCycleDetailV2(cycle), cycle)
    const documents = cycle.documents as Array<{ kind: string }>
    assert.ok(documents.every((document) => document.kind === 'usage_breakdown'))
    const totals = cycle.totals as Array<{ tax: { amount_minor: string } }>
    assert.equal(totals[0]?.tax.amount_minor, '200')
    assert.equal(parseBillingCycleDetailV2({ ...cycle, documents: [
      ...documents, { kind: 'monthly_invoice', state: 'available' },
    ] }), null)
  })

  it('accepts the actual funded adjusted UOA cycle with tax and exact credit carry', () => {
    const cycle = JSON.parse(readFileSync(new URL('./fixtures/nessie-funded-credit-cycle.json',
      import.meta.url), 'utf8')) as Record<string, unknown>
    assert.deepEqual(parseBillingCycleDetailV2(cycle), cycle)
    assert.equal(cycle.state, 'adjusted')
    const credits = cycle.credits as { consumed: string; status: string }
    assert.equal(credits.status, 'confirmed')
    assert.equal(credits.consumed, '3250')
    const totals = cycle.totals as Array<{ tax: { amount_minor: string };
      credits_applied: { amount_minor: string } }>
    assert.equal(totals[0]?.tax.amount_minor, '65')
    assert.equal(totals[0]?.credits_applied.amount_minor, '1')
  })

  it('requires complete legal invoice totals and rejects provider basis', () => {
    const invoice = billingCustomerInvoiceDetailV1ConformanceFixture
    assert.deepEqual(parseBillingCustomerInvoiceDetailV1(invoice), invoice)
    assert.equal(parseBillingCustomerInvoiceDetailV1({ ...invoice,
      provider_cost: '2.50' }), null)
    assert.equal(parseBillingCustomerInvoiceDetailV1({ ...invoice,
      totals: { ...invoice.totals, tax: undefined } }), null)
  })
  it('accepts the actual UOA credit note without treating its legal gross as cash owed', () => {
    const note = JSON.parse(readFileSync(new URL('./fixtures/nessie-credit-note-invoice.json',
      import.meta.url), 'utf8')) as Record<string, unknown>
    assert.deepEqual(parseBillingCustomerInvoiceDetailV1(note), note)
    const totals = note.totals as { gross_total: { amount_minor: string };
      customer_credit_due: { amount_minor: string } }
    assert.equal(totals.gross_total.amount_minor, '156')
    assert.equal(totals.customer_credit_due.amount_minor, '60')
    assert.equal(parseBillingCustomerInvoiceDetailV1({ ...note, totals: {
      ...totals, customer_credit_due: { ...totals.customer_credit_due, amount_minor: '-1' },
    } }), null)
  })
  it('accepts the public package fixtures at every Nessie API boundary', () => {
    assert.deepEqual(
      parseBillingStatementV2(billingStatementV2ConformanceFixture),
      billingStatementV2ConformanceFixture,
    )
    assert.deepEqual(
      parseBillingHostedRedirectResponse(
        billingConsumerActionV1ConformanceFixtures.hosted_redirect_response,
      ),
      billingConsumerActionV1ConformanceFixtures.hosted_redirect_response,
    )
    assert.deepEqual(
      parseBillingCancellationPreviewV1(
        billingConsumerActionV1ConformanceFixtures.cancellation_preview,
      ),
      billingConsumerActionV1ConformanceFixtures.cancellation_preview,
    )
    assert.deepEqual(
      parseBillingCancellationConfirmRequest(
        billingConsumerActionV1ConformanceFixtures.cancellation_confirm_request,
      ),
      billingConsumerActionV1ConformanceFixtures.cancellation_confirm_request,
    )
    assert.deepEqual(
      parseBillingCancellationConfirmationV1(
        billingConsumerActionV1ConformanceFixtures.cancellation_confirmation,
      ),
      billingConsumerActionV1ConformanceFixtures.cancellation_confirmation,
    )
  })

  it('rejects product-added fields instead of widening the public contract', () => {
    assert.equal(
      parseBillingStatementV2({
        ...billingStatementV2ConformanceFixture,
        locally_rated_total: '$99.00',
      }),
      null,
    )
    assert.equal(
      parseBillingCancellationPreviewV1({
        ...billingConsumerActionV1ConformanceFixtures.cancellation_preview,
        product_decision: 'cancel_everything',
      }),
      null,
    )
  })

  it('accepts empty credit activity while rejecting cross-role entries', () => {
    const manager = billingCreditsV1ConformanceFixture as BillingCreditsManagerV1
    const emptyManager = {
      ...manager,
      credit_summary: { ...manager.credit_summary, consumed_breakdown: [] },
      recent_entries: [],
    }
    const emptyMember = {
      ...manager,
      viewer: {
        role: 'member',
        usage_visibility: 'own_plus_team_aggregate',
        description: 'This viewer sees their usage plus anonymous team aggregates.',
      },
      capabilities: { can_top_up: false, can_manage_automatic_top_up: false },
      pending_credits: { ...manager.pending_credits, payment_amount: null },
      credit_summary: { ...manager.credit_summary, consumed_breakdown: [] },
      funding_policy: null,
      automatic_top_up: {
        payment_method: { status: manager.automatic_top_up.payment_method.status },
      },
      recent_entries: [],
    } as unknown as BillingCreditsMemberV1

    assert.equal(parseBillingCreditsV1(emptyManager), emptyManager)
    assert.equal(parseBillingCreditsV1(emptyMember), emptyMember)

    const managerBreakdown = manager.credit_summary.consumed_breakdown[0]
    const managerEntry = manager.recent_entries[0]
    assert.ok(managerBreakdown)
    assert.ok(managerEntry)
    const memberBreakdown = {
      service: managerBreakdown.service,
      credits_consumed: managerBreakdown.credits_consumed,
      viewer_credits_consumed: managerBreakdown.credits_consumed,
      other_team_members_credits_consumed:
        managerBreakdown.unattributed_credits_consumed,
      unattributed_credits_consumed:
        managerBreakdown.unattributed_credits_consumed,
    }
    const memberEntry = {
      ...managerEntry,
      attribution: 'other_team_members' as const,
    }

    assert.equal(parseBillingCreditsV1({
      ...manager,
      credit_summary: {
        ...manager.credit_summary,
        consumed_breakdown: [memberBreakdown],
      },
    }), null)
    assert.equal(parseBillingCreditsV1({
      ...emptyMember,
      credit_summary: {
        ...emptyMember.credit_summary,
        consumed_breakdown: [managerBreakdown],
      },
    }), null)
    assert.equal(parseBillingCreditsV1({
      ...manager,
      recent_entries: [memberEntry],
    }), null)
    assert.equal(parseBillingCreditsV1({
      ...manager,
      recent_entries: [managerEntry, memberEntry],
    }), null)
    assert.equal(parseBillingCreditsV1({
      ...emptyMember,
      recent_entries: [managerEntry],
    }), null)
  })
})
