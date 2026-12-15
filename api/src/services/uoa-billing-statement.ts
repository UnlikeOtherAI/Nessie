import type { PrismaClient } from '@prisma/client'
import {
  UoaBillingCheckoutResponseSchema,
  UoaBillingPortalResponseSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import type {
  BillingCancellationConfirmRequest,
  BillingOrganisationFinancialTypes,
  BillingHostedRedirectResponse,
  BillingStatementV2,
  BillingOrganisationSubscriptionV1,
} from '@unlikeotherai/billing-statement-protocol'
import { requireUoaFrozenAction } from './uoa-billing-action.js'
import {
  createUoaBillingSubjectBody,
  createUoaBillingClient,
  createUoaOrganisationBillingClient,
  invalidUoaBillingResponse,
  UoaBillingError,
  type UoaBillingClient,
  type UoaBillingClientDeps,
  type UoaBillingSubject,
  type UoaOrganisationBillingSubject,
} from './uoa-billing-client.js'
import {
  parseBillingHostedRedirectResponse,
  parseBillingStatementV2,
} from './uoa-billing-protocol.js'
import { assertStripeRedirectUrl } from './uoa-billing-redirect.js'
import { displayedBillingActionBody, type DisplayedBillingAction } from './uoa-billing-displayed-action.js'
import { confirmedOrganisationSection, loadUoaBillingOrganisationOverview } from './uoa-billing-organisation.js'

import { parseOrganisationFinancial } from './uoa-billing-organisation-protocol.js'

const NESSIE_PRODUCT = 'nessie'
const STATEMENT_PATH = '/billing/v2/customer-statement'
const CONFIRM_CANCELLATION_PATH = '/billing/v1/cancellation/confirm'
const ACTION_CONTRACT = {
  upgrade: {
    kind: 'hosted_redirect',
    path: '/billing/v1/stripe/checkout-session',
  },
  portal: {
    kind: 'hosted_redirect',
    path: '/billing/v1/stripe/portal-session',
  },
  cancel: {
    kind: 'confirmation_dialog',
    path: '/billing/v1/cancellation/preview',
  },
} as const

type BillingStatementPrisma = Pick<
  PrismaClient,
  'user' | 'team' | 'organization'
>
type HostedActionId = 'portal' | 'upgrade'

const parseStatement = (
  value: unknown,
  subject: UoaBillingSubject,
  billingMonth?: string,
): BillingStatementV2 => {
  const statement = parseBillingStatementV2(value)
  const snapshot = statement?.pinned_inputs.ledger_snapshots[0]
  if (
    !statement
    || statement.product.identifier !== NESSIE_PRODUCT
    || statement.subject.user_id !== subject.userId
    || statement.subject.organisation_id !== subject.organizationId
    || statement.subject.team_id !== subject.teamId
    || (billingMonth !== undefined && statement.period.key !== billingMonth)
    || !snapshot
    || snapshot.contract !== 'metering-portfolio-v1'
    || snapshot.group_by !== 'user'
    || snapshot.cursor !== snapshot.id
  ) {
    return invalidUoaBillingResponse('an invalid canonical statement')
  }
  return statement
}

const loadStatement = async (
  client: UoaBillingClient,
  billingMonth?: string,
): Promise<BillingStatementV2> => {
  const body: Record<string, string> = createUoaBillingSubjectBody(client.subject)
  if (billingMonth) body.billing_month = billingMonth
  return parseStatement(
    await client.post(STATEMENT_PATH, body),
    client.subject,
    billingMonth,
  )
}

const actionFor = (
  statement: Pick<BillingOrganisationSubscriptionV1, 'actions'>,
  id: keyof typeof ACTION_CONTRACT,
  subject: UoaOrganisationBillingSubject,
): BillingOrganisationSubscriptionV1['actions'][number] => {
  const matches = statement.actions.filter((action) => action.id === id)
  const expected = ACTION_CONTRACT[id]
  return requireUoaFrozenAction(matches, {
    body: createUoaBillingSubjectBody(subject),
    bodyMatch: 'contains',
    allowBillingContext: true,
    id,
    kind: expected.kind,
    path: expected.path,
  })
}

export const getUoaBillingStatement = async (
  prisma: BillingStatementPrisma,
  actorContext: AuthorizedActionContext,
  billingMonth?: string,
  deps?: UoaBillingClientDeps,
): Promise<BillingStatementV2> =>
  loadStatement(
    await createUoaBillingClient(prisma, actorContext, deps),
    billingMonth,
  )

export const executeUoaBillingHostedAction = async (
  prisma: BillingStatementPrisma,
  actorContext: AuthorizedActionContext,
  selection: DisplayedBillingAction & { id: HostedActionId; fixedSeatQuantity?: number },
  deps?: UoaBillingClientDeps,
): Promise<BillingHostedRedirectResponse> => {
  const { id, fixedSeatQuantity } = selection
  const client = await createUoaOrganisationBillingClient(prisma, actorContext, deps)
  const overview = await loadUoaBillingOrganisationOverview(client)
  const statement = confirmedOrganisationSection(overview.sections.subscription)
  const action = actionFor(
    statement,
    id,
    client.subject,
  )
  const fixedSeats = statement.plan.monthly_subscription.charge_basis === 'per_seat'
    && statement.plan.monthly_subscription.seat_policy === 'fixed'
  if (id === 'upgrade' && (fixedSeats
    ? !Number.isSafeInteger(fixedSeatQuantity) || fixedSeatQuantity! < 1 || fixedSeatQuantity! > 1_000_000
    : fixedSeatQuantity !== undefined)) {
    throw new UoaBillingError('UOA_BILLING_ACTION_INVALID',
      'Select a valid fixed seat quantity before checkout.', 400)
  }
  const response = await client.post(action.request.path, {
    ...displayedBillingActionBody(action.request.body, selection),
    ...(id === 'upgrade' && fixedSeats ? { fixed_seat_quantity: fixedSeatQuantity } : {}),
  })
  if (id === 'upgrade') {
    const parsed = UoaBillingCheckoutResponseSchema.safeParse(response)
    if (!parsed.success) {
      return invalidUoaBillingResponse('an invalid Checkout response')
    }
    const quoted = parsed.data.tariff.monthly_subscription
    const selected = statement.plan.monthly_subscription
    if (quoted.amount_minor !== selected.amount_minor
      || quoted.currency !== selected.currency
      || quoted.charge_basis !== selected.charge_basis
      || quoted.seat_policy !== selected.seat_policy
      || quoted.seat_timing !== selected.seat_timing
      || quoted.amount_role !== selected.amount_role
      || parsed.data.tariff.usage_payment_mode !== statement.plan.usage_payment_mode) {
      return invalidUoaBillingResponse('a checkout quote that differs from the statement')
    }
    const result = {
      redirect_url: assertStripeRedirectUrl(
        parsed.data.checkout_url,
        ['checkout.stripe.com'],
      ),
    }
    return parseBillingHostedRedirectResponse(result)
      ?? invalidUoaBillingResponse('an invalid hosted redirect response')
  }
  const parsed = UoaBillingPortalResponseSchema.safeParse(response)
  if (!parsed.success) {
    return invalidUoaBillingResponse('an invalid portal response')
  }
  const result = {
    redirect_url: assertStripeRedirectUrl(
      parsed.data.portal_url,
      ['billing.stripe.com'],
    ),
  }
  return parseBillingHostedRedirectResponse(result)
    ?? invalidUoaBillingResponse('an invalid hosted redirect response')
}

export const createUoaBillingCancellationPreview = async (
  prisma: BillingStatementPrisma,
  actorContext: AuthorizedActionContext,
  displayed: DisplayedBillingAction,
  deps?: UoaBillingClientDeps,
): Promise<BillingOrganisationFinancialTypes['cancellation_preview_response']> => {
  const client = await createUoaOrganisationBillingClient(prisma, actorContext, deps)
  const action = actionFor(
    confirmedOrganisationSection((await loadUoaBillingOrganisationOverview(client)).sections.subscription),
    'cancel',
    client.subject,
  )
  const preview = parseOrganisationFinancial('cancellation_preview_response',
    await client.post(action.request.path, displayedBillingActionBody(action.request.body, displayed)),
  )
  if (!preview) {
    return invalidUoaBillingResponse('an invalid cancellation preview')
  }
  if (
    preview.choice_required
      !== preview.confirm_action.selection_required
    || (preview.choice_required
      && preview.confirm_action.default_selection !== null)
    || (!preview.choice_required
      && preview.confirm_action.default_selection !== 'current_service')
  ) {
    return invalidUoaBillingResponse('an inconsistent cancellation preview')
  }
  return preview
}

export const confirmUoaBillingCancellation = async (
  prisma: BillingStatementPrisma,
  actorContext: AuthorizedActionContext,
  request: BillingCancellationConfirmRequest,
  deps?: UoaBillingClientDeps,
): Promise<BillingOrganisationFinancialTypes['cancellation_confirmation_response']> => {
  const client = await createUoaOrganisationBillingClient(prisma, actorContext, deps)
  const confirmation = parseOrganisationFinancial('cancellation_confirmation_response',
    await client.post(CONFIRM_CANCELLATION_PATH, {
      ...createUoaBillingSubjectBody(client.subject),
      preview_token: request.preview_token,
      idempotency_key: request.idempotency_key,
      selection: request.selection,
    }),
  )
  if (!confirmation) {
    return invalidUoaBillingResponse('an invalid cancellation confirmation')
  }
  return confirmation
}
