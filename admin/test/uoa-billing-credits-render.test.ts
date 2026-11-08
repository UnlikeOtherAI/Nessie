import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ApiClientProvider,
  type ApiClient,
} from '@nessie/client-core'
import {
  billingCreditsV1ConformanceFixture,
  type BillingCreditsManagerV1,
  type BillingCreditsMemberV1,
} from '@unlikeotherai/billing-statement-protocol'
import {
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { catalogText, initializeTestLocalization } from './support/localization-assertions.js'

import { UoaBillingAutoTopUpDialog } from '../src/components/features/billing/UoaBillingAutoTopUpDialog.js'
import { UoaBillingBuyCreditsDialog } from '../src/components/features/billing/UoaBillingBuyCreditsDialog.js'
import { UoaBillingCreditsPanel } from '../src/components/features/billing/UoaBillingCreditsPanel.js'

await initializeTestLocalization()
import {
  billingCapabilityKey,
  billingCreditsKey,
} from '../src/facades/billing/hooks.js'

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

const manager = billingCreditsV1ConformanceFixture as BillingCreditsManagerV1

const zeroCredits = {
  credits: '0',
  display: '0 credits',
  usd_equivalent: {
    amount: '0',
    currency: 'USD' as const,
    display: 'US$0.00',
  },
}

const member = {
  ...manager,
  viewer: {
    role: 'member',
    usage_visibility: 'own_plus_team_aggregate',
    description: 'Your usage and anonymous team totals.',
  },
  capabilities: {
    can_top_up: false,
    can_manage_automatic_top_up: false,
  },
  credit_summary: {
    ...manager.credit_summary,
    consumed_breakdown: manager.credit_summary.consumed_breakdown.map(
      (service) => ({
        service: service.service,
        credits_consumed: service.credits_consumed,
        viewer_credits_consumed:
          service.users.find(
            (user) => user.user_id === manager.subject.user_id,
          )?.credits_consumed ?? zeroCredits,
        other_team_members_credits_consumed:
          service.users.find(
            (user) => user.user_id !== manager.subject.user_id,
          )?.credits_consumed ?? zeroCredits,
        unattributed_credits_consumed:
          service.unattributed_credits_consumed,
      }),
    ),
  },
  pending_credits: {
    ...manager.pending_credits,
    payment_amount: null,
  },
  funding_policy: null,
  automatic_top_up: {
    payment_method: {
      status: manager.automatic_top_up.payment_method.status,
    },
  },
  recent_entries: manager.recent_entries.map(({ attribution, ...entry }) => ({
    ...entry,
    attribution: attribution.kind === 'user'
      ? attribution.user_id === manager.subject.user_id
        ? 'viewer'
        : 'other_team_members'
      : attribution.kind,
  })),
} as unknown as BillingCreditsMemberV1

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

const renderCredits = (
  credits: BillingCreditsManagerV1 | BillingCreditsMemberV1,
  props: { billedIn?: string } = {},
): string => {
  const queryClient = new QueryClient()
  const scope = {
    organisationId: credits.subject.organisation_id,
    teamId: credits.subject.team_id,
    tokenVersion: 7,
    userId: credits.subject.user_id,
  }
  queryClient.setQueryData(billingCapabilityKey(null), {
    canManageBilling: credits.viewer.role === 'billing_manager',
    canReadTeamUsage: false, canReadStatement: credits.viewer.role === 'billing_manager',
    scope,
  })
  queryClient.setQueryData(billingCreditsKey(scope, 'en-GB'), credits)
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(
        ApiClientProvider,
        { client: unusedApiClient },
        createElement(UoaBillingCreditsPanel, props),
      ),
    ),
  )
}

test('manager view leads with remaining credits and exposes UOA entry points', () => {
  const markup = renderCredits(manager)

  assert.match(markup, /Remaining credits/)
  assert.match(markup, /pending/i)
  assert.match(markup, new RegExp(catalogText('billing', 'credits.usedByService')))
  assert.match(markup, /Full team detail/)
  // Buy credits and the automatic top-up summary are triggers now, not
  // always-open sections — their contents live in the two dialogs below.
  assert.match(markup, />Buy credits</)
  assert.match(markup, new RegExp(manager.automatic_top_up.display_status))
  assert.doesNotMatch(markup, /Automatic top-up options/)
  assert.ok(!markup.includes(manager.funding_policy.offers[0]?.action.label ?? ''))
})

const valued = (currency: 'EUR' | 'USD', symbol: string) => ({
  ...manager,
  credit_balance: { ...manager.credit_balance, value: { amount: '29.77', amount_minor: '2977', currency,
    display: `${symbol}29.77`, label: `${symbol}29.77 left` } },
  recent_entries: manager.recent_entries.map((entry, index) => ({ ...entry,
    value: { amount: String(index + 4), amount_minor: `${index + 4}00`, currency, display: `${symbol}${index + 4}.00` } })),
  region_rate: { currency, usd_per_unit: currency === 'EUR' ? '1.1464' : '1', credits_per_unit: currency === 'EUR'
    ? '1146.4' : '1000', source: 'purchase' as const, as_of: '2026-10-12T12:00:00.000Z',
  display: `1 ${currency} ≈ ${currency === 'EUR' ? '1,146' : '1,000'} credits` },
}) as unknown as BillingCreditsManagerV1

/** What the markup reads as, without its tags and React's text separators. */
const readText = (markup: string) => markup.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

test('a Europe organisation sees what its balance is worth first, its credits as about, and no dollar line', () => {
  const markup = renderCredits(valued('EUR', '€'))
  const text = readText(markup)
  assert.match(markup, /data-testid="remaining-credits-value"/)
  assert.ok(text.includes('€29.77 left (about 34,100 credits)'), text)
  assert.ok(text.includes('−5,000 credits · −€4.00'), text)
  assert.ok(text.includes('+20,000 credits · +€5.00'), text)
  assert.ok(!text.includes(manager.conversion.description), 'No credits-to-dollars line beside a euro balance')
  assert.doesNotMatch(text, /1 EUR ≈/)
})

test('a USD organisation keeps its exact credits and the credits-to-dollars line, whatever UOA values them at', () => {
  const markup = renderCredits(valued('USD', 'US$'))
  assert.doesNotMatch(markup, /remaining-credits-value|billing-region-rate/)
  const text = readText(markup)
  assert.doesNotMatch(text, /US\$29\.77 left|1 USD ≈|· [+−]US\$4\.00|\(about /)
  assert.ok(text.includes(manager.conversion.description))
})

test('an organisation whose region is set names its currency beside the balance; otherwise nothing does', () => {
  assert.ok(readText(renderCredits(manager, { billedIn: 'EUR' })).includes('Billed in EUR'))
  assert.doesNotMatch(renderCredits(manager), /billing-region-currency|Billed in/)
})

test('member view preserves team transparency without names or money actions', () => {
  const markup = renderCredits(member)
  const otherUser = manager.credit_summary.consumed_breakdown
    .flatMap((service) => service.users)
    .find((user) => user.user_id !== manager.subject.user_id)

  assert.match(markup, /Remaining credits/)
  assert.match(markup, new RegExp(catalogText('billing', 'credits.yourUsageTeamTotals')))
  assert.match(catalogText('billing', 'credits.memberAttribution'), /Other team members/)
  assert.match(markup, /Automatic top-up/)
  assert.match(
    markup,
    new RegExp(catalogText('billing', `paymentMethod.${member.automatic_top_up.payment_method.status}`)),
  )
  assert.match(markup, /Only a billing manager can change automatic top-up\./)
  assert.doesNotMatch(markup, />Buy credits</)
  assert.doesNotMatch(markup, /Automatic top-up options/)
  assert.doesNotMatch(markup, /Threshold:/)
  assert.doesNotMatch(markup, /Monthly cap:/)
  assert.doesNotMatch(markup, /Charged this month:/)
  assert.doesNotMatch(markup, new RegExp(manager.funding_policy.title))
  if (otherUser) assert.doesNotMatch(markup, new RegExp(otherUser.display_name))
})

test('the member view renders UOA attention and its real enabled billing-request action', () => {
  const attentionCredits = {
    ...member,
    attention: [
      { event_key: 'source-low', kind: 'low_credits' },
      { event_key: 'source-card', kind: 'card_expired' },
    ],
    funding_request: {
      label: 'Ask the billing manager',
      enabled: true,
      disabled_reason: null,
      request: {
        method: 'POST',
        path: '/billing/v1/credits/funding-request',
        body: { product: 'nessie', organisation_id: manager.subject.organisation_id,
          team_id: manager.subject.team_id, user_id: manager.subject.user_id },
      },
    },
  } as unknown as BillingCreditsMemberV1
  const markup = renderCredits(attentionCredits)
  assert.ok(markup.includes(catalogText('billing', 'credits.attention.low_credits')))
  assert.ok(markup.includes(catalogText('billing', 'credits.attention.card_expired')))
  // One button in Nessie's words; UOA's action decides whether it can be pressed.
  assert.match(markup, />Ask for credits</)
  assert.doesNotMatch(markup, />Ask the billing manager</)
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
  // On: what has been charged this month, once; no payment method, status or mechanism paragraph.
  assert.ok(markup.includes(`Charged this month: ${automatic.charged_this_month.display}`))
  assert.ok(!markup.includes(automatic.payment_method.display))
  assert.ok(!markup.includes(automatic.description))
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


test('pending reconciliation appears beside the confirmed balance', () => {
  const message = 'Recent usage is still being reconciled.'
  const markup = renderCredits({ ...manager, billing_status: {
    settlement_state: 'pending_reconciliation', message,
  } })
  assert.match(markup, /billing-reconciliation-status/)
  assert.match(markup, new RegExp(message))
  assert.match(markup, /remaining-credits/)
})
