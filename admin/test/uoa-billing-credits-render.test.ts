import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ApiClientProvider,
  type ApiClient,
} from '@nessie/client-core'
import {
  billingCreditsV1ConformanceFixture,
  type BillingCreditsManagerV1,
} from '@unlikeotherai/billing-statement-protocol'
import {
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { initializeTestLocalization } from './support/localization-assertions.js'

import { BillingFundingRequest } from '../src/components/features/billing/BillingFundingRequest.js'
import { UoaBillingAutoTopUpDialog } from '../src/components/features/billing/UoaBillingAutoTopUpDialog.js'
import { UoaBillingBuyCreditsDialog } from '../src/components/features/billing/UoaBillingBuyCreditsDialog.js'

await initializeTestLocalization()

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

const manager = billingCreditsV1ConformanceFixture as BillingCreditsManagerV1

const unusedApiClient: ApiClient = {
  delete: async () => {
    throw new Error('unexpected request')
  },
  get: async () => {
    throw new Error('unexpected request')
  },
  patch: async () => {
    throw new Error('unexpected request')
  },
  post: async () => {
    throw new Error('unexpected request')
  },
  put: async () => {
    throw new Error('unexpected request')
  },
}

const withProviders = (element: React.ReactElement): string => {
  const queryClient = new QueryClient()
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(ApiClientProvider, { client: unusedApiClient }, element),
    ),
  )
}

test('the in-context funding request is one button in Nessie\'s words', () => {
  const markup = withProviders(createElement(BillingFundingRequest, {}))
  assert.match(markup, />Ask for credits</)
  assert.match(markup, /data-testid="billing-funding-request"/)
})

test('the buy-credits dialog, opened, lists the real funding offers', () => {
  const markup = withProviders(
    createElement(UoaBillingBuyCreditsDialog, {
      credits: manager,
      onClose: () => undefined,
      open: true,
    }),
  )

  assert.match(markup, /role="dialog"/)
  assert.match(markup, new RegExp(manager.funding_policy.title))
  const firstOffer = manager.funding_policy.offers[0]
  assert.ok(firstOffer)
  assert.match(markup, /type="radio"/)
  // Price, then credits, as one line; UOA's description under it.
  assert.ok(markup.includes(`${firstOffer.payment_amount.display} — ${firstOffer.credits_received.display}`))
  assert.ok(markup.includes(firstOffer.description))
})

test('a UK or Europe organisation buys in its currency: about what each payment buys, at today\'s rate', () => {
  const offer = manager.funding_policy.offers[0]
  assert.ok(offer)
  const rate = { currency: 'EUR' as const, usd_per_unit: '1.1464', source: 'stripe' as const,
    as_of: '2026-10-12T12:00:00.000Z',
    display: 'At today’s rate, 1 EUR = 1.1464 USD. Your credits are fixed when you start the payment.' }
  const eur = (amount: string, credits: string, usd: string) => ({ ...offer, id: `eur-${amount}`, name: `EUR ${amount}`,
    description: 'Credits for this team, bought in euros.',
    action: { ...offer.action, label: `Pay €${amount}.00` },
    payment_amount: { amount, amount_minor: `${amount}00`, currency: 'EUR' as const, display: `€${amount}.00` },
    credits_received: { credits: credits.replace(',', ''), display: `${credits} credits`,
      usd_equivalent: { amount: usd, currency: 'USD' as const, display: `US$${usd}` } },
    credit_rate: rate })
  const markup = withProviders(createElement(UoaBillingBuyCreditsDialog, {
    credits: { ...manager, funding_policy: { ...manager.funding_policy,
      offers: [eur('10', '11,464', '11.46'), eur('50', '57,320', '57.32')] } },
    onClose: () => undefined,
    open: true,
  }))

  assert.ok(markup.includes('€50.00 — about 57,300 credits'))
  assert.ok(markup.includes('€10.00 — about 11,500 credits'))
  assert.equal(markup.split('Today’s rate: €1 ≈ 1,146 credits').length - 1, 1, 'The rate is stated once, in credits')
  assert.doesNotMatch(markup, /US\$|Price: /, 'No dollar figure beside a euro offer')
  assert.ok(!markup.includes(rate.display))
})

test('a USD organisation\'s offers read in exact credits, with no rate line', () => {
  const markup = withProviders(createElement(UoaBillingBuyCreditsDialog, {
    credits: manager, onClose: () => undefined, open: true,
  }))
  assert.ok(markup.includes('US$20.00 — 20,000 credits'))
  assert.doesNotMatch(markup, /≈|Today’s rate|about/)
})

test('unavailable credit offers stay visible with their reason and cannot be selected', () => {
  const offer = manager.funding_policy.offers[0]
  assert.ok(offer)
  const reason = 'This offer is temporarily unavailable.'
  const markup = withProviders(
    createElement(UoaBillingBuyCreditsDialog, {
      credits: {
        ...manager,
        funding_policy: {
          ...manager.funding_policy,
          offers: [{ ...offer, available: false, unavailable_reason: reason }],
        },
      },
      onClose: () => undefined,
      open: true,
    }),
  )

  assert.match(markup, /<input[^>]*disabled[^>]*type="radio"/)
  assert.ok(markup.includes(reason))
  assert.match(markup, /<button[^>]*disabled[^>]*type="button"/)
})

test('a closed buy-credits dialog renders nothing', () => {
  assert.equal(
    withProviders(
      createElement(UoaBillingBuyCreditsDialog, {
        credits: manager,
        onClose: () => undefined,
        open: false,
      }),
    ),
    '',
  )
})

test('a region-currency reload option is one sentence in its currency, with no rate line', () => {
  const usd = manager.automatic_top_up.options[0]
  assert.ok(usd)
  const rate = 'At today’s rate, 1 EUR = 1.1464 USD. Your credits are fixed when each reload is paid.'
  const eur = {
    ...usd, selected: true, label: 'EUR 50 below EUR 10; EUR 200 monthly cap',
    threshold: { credits: '11464', display: '11,464 credits',
      usd_equivalent: { amount: '11.464', currency: 'USD' as const, display: 'US$11.46' } },
    threshold_value: { amount: '10', amount_minor: '1000', currency: 'EUR' as const, display: '€10.00' },
    refill_payment_amount: { amount: '50', amount_minor: '5000', currency: 'EUR' as const, display: '€50.00' },
    refill_credits_received: { credits: '57320', display: '57,320 credits',
      usd_equivalent: { amount: '57.32', currency: 'USD' as const, display: 'US$57.32' } },
    credit_rate: { currency: 'EUR' as const, usd_per_unit: '1.1464', source: 'stripe' as const,
      as_of: '2026-10-12T12:00:00.000Z', display: rate },
    monthly_cap: { amount: '200', amount_minor: '20000', currency: 'EUR' as const, display: '€200.00' },
  }
  const markup = withProviders(createElement(UoaBillingAutoTopUpDialog, {
    credits: { ...manager, automatic_top_up: { ...manager.automatic_top_up,
      options: [{ ...usd, selected: false }, eur] } },
    onClose: () => undefined,
    open: true,
  }))

  assert.ok(markup.includes('When credits fall below €10.00, add €50.00 (about 57,300 credits). At most €200.00 a month.'))
  assert.ok(!markup.includes(rate), 'The rate is said once, in Buy credits')
  assert.ok(!markup.includes(eur.label), 'UOA\'s terse label is the sentence now')
})

test('a USD reload option is one sentence in exact credits', () => {
  const markup = withProviders(createElement(UoaBillingAutoTopUpDialog, {
    credits: manager, onClose: () => undefined, open: true,
  }))
  const option = manager.automatic_top_up.options.find((entry) => entry.selected) ?? manager.automatic_top_up.options[0]
  assert.ok(option)
  assert.ok(markup.includes('When credits fall below 5,000, add US$20.00 (20,000 credits). At most US$100.00 a month.'))
  assert.doesNotMatch(markup, /≈|today’s rate|about/)
})

test('the automatic top-up dialog, opened, exposes the real options and actions', () => {
  const markup = withProviders(
    createElement(UoaBillingAutoTopUpDialog, {
      credits: manager,
      onClose: () => undefined,
      open: true,
    }),
  )
  const automatic = manager.automatic_top_up

  assert.match(markup, /role="dialog"/)
  assert.match(markup, /Automatic top-up options/)
  // The dialog explains the top-up policy and shows this month's charge without payment details.
  assert.ok(markup.includes(`Charged this month: ${automatic.charged_this_month.display}`))
  assert.ok(!markup.includes(automatic.payment_method.display))
  assert.ok(markup.includes(automatic.description))
  const option = automatic.options[0]
  assert.ok(option)
  assert.ok(!markup.includes(option.label))
  for (const value of [
    option.refill_payment_amount.display,
    option.refill_credits_received.display,
    option.monthly_cap.display,
  ]) {
    assert.ok(markup.includes(value), `expected visible option term ${value}`)
  }
  const action = option.setup_action.enabled || !option.update_action.enabled
    ? option.setup_action : option.update_action
  assert.ok(markup.includes(action.label))
  assert.ok(!markup.includes(action.description))
  if (!action.enabled) assert.ok(markup.includes(action.disabled_reason ?? ''))
  if (automatic.disable_action?.enabled) assert.ok(markup.includes(automatic.disable_action.label))
  if (automatic.recover_action && !automatic.recover_action.enabled) {
    assert.ok(!markup.includes(automatic.recover_action.label), 'A recovery UOA does not offer is not a button')
  }
})

test('a selected automatic top-up choice uses its terms when the active settings are unset', () => {
  const option = manager.automatic_top_up.options[0]
  assert.ok(option)
  const credits = {
    ...manager,
    automatic_top_up: {
      ...manager.automatic_top_up,
      state: 'disabled' as const,
      threshold: null,
      monthly_cap: null,
      options: [{ ...option, selected: true }],
    },
  }
  const markup = withProviders(
    createElement(UoaBillingAutoTopUpDialog, {
      credits,
      onClose: () => undefined,
      open: true,
    }),
  )
  assert.ok(markup.includes('When credits fall below 5,000, add US$20.00 (20,000 credits). At most US$100.00 a month.'))
  assert.ok(!markup.includes('Charged this month'), 'Nothing has been charged while it is off')
})

test('a closed automatic top-up dialog renders nothing', () => {
  assert.equal(
    withProviders(
      createElement(UoaBillingAutoTopUpDialog, {
        credits: manager,
        onClose: () => undefined,
        open: false,
      }),
    ),
    '',
  )
})

