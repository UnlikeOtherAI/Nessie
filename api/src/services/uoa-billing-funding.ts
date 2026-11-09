import type { PrismaClient } from '@prisma/client'
import {
  BILLING_CREDITS_AUTO_TOP_UP_DISABLE_PATH,
  BILLING_CREDITS_AUTO_TOP_UP_RECOVER_PATH,
  BILLING_CREDITS_AUTO_TOP_UP_SETUP_PATH,
  BILLING_CREDITS_AUTO_TOP_UP_UPDATE_PATH,
  BILLING_CREDITS_READ_PATH,
  BILLING_CREDITS_TOP_UP_PATH,
  BILLING_RECURRING_ADDONS_CANCELLATION_CONFIRM_PATH,
  BILLING_RECURRING_ADDONS_CANCELLATION_PREVIEW_PATH,
  BILLING_RECURRING_ADDONS_CHECKOUT_PATH,
  BILLING_RECURRING_ADDONS_READ_PATH,
  type BillingCreditsV1,
  type BillingCreditFundingRequestV1,
  type BillingHostedRedirectResponse,
  type BillingOrganisationFinancialTypes as Financial,
  type BillingOrganisationFinancialScopeV1,
} from '@unlikeotherai/billing-statement-protocol'
import type { AuthorizedActionContext } from '@nessie/schemas'

import {
  hasExactUoaActionBody,
  requireUoaFrozenAction,
} from './uoa-billing-action.js'
import {
  createUoaBillingClient,
  createUoaOrganisationBillingClient,
  createUoaBillingSubjectBody,
  requestUoaBillingFunding,
  invalidUoaBillingResponse,
  UoaBillingError,
  type UoaBillingClient,
  type UoaOrganisationBillingClient,
  type UoaBillingClientDeps,
  type UoaOrganisationBillingSubject,
} from './uoa-billing-client.js'
import {
  parseBillingCreditsV1,
} from './uoa-billing-protocol.js'
import { parseUoaBillingHostedRedirect } from './uoa-billing-redirect.js'
import { recordUoaBillingFundingRequest } from './uoa-billing-alerts.js'
import { parseBillingCreditFundingRequestV1 } from './uoa-billing-protocol.js'
import { displayedBillingActionBody, type DisplayedBillingAction } from './uoa-billing-displayed-action.js'
import { confirmedOrganisationSection, loadUoaBillingOrganisationOverview,
  loadUoaBillingOrganisationCapabilities } from './uoa-billing-organisation.js'
import { parseOrganisationFinancial } from './uoa-billing-organisation-protocol.js'

const NESSIE_PRODUCT = 'nessie'

export type BillingFundingPrisma = Pick<
  PrismaClient,
  'user' | 'team' | 'organization'
>

const hasExactSubject = (
  value: {
    subject: {
      user_id: string
      organisation_id: string
      team_id: string | null
    }
  },
  subject: Pick<UoaOrganisationBillingSubject, 'userId' | 'organizationId' | 'teamId'>,
): boolean =>
  value.subject.user_id === subject.userId
  && value.subject.organisation_id === subject.organizationId
  && value.subject.team_id === subject.teamId

const loadCredits = async (
  client: UoaBillingClient,
): Promise<BillingCreditsV1> => {
  const credits = parseBillingCreditsV1(
    await client.post(
      BILLING_CREDITS_READ_PATH,
      createUoaBillingSubjectBody(client.subject),
    ),
  )
  if (
    !credits
    || credits.storefront.identifier !== NESSIE_PRODUCT
    || !hasExactSubject(credits, client.subject)
  ) {
    return invalidUoaBillingResponse('an invalid credits projection')
  }
  return credits
}

const loadRecurringAddons = async (
  client: UoaOrganisationBillingClient,
): Promise<Financial['addons_response']> => {
  const addons = parseOrganisationFinancial('addons_response',
    await client.post(
      BILLING_RECURRING_ADDONS_READ_PATH,
      createUoaBillingSubjectBody(client.subject),
    ),
  )
  if (
    !addons
    || addons.product.identifier !== NESSIE_PRODUCT
    || !hasExactSubject(addons, client.subject)
  ) {
    return invalidUoaBillingResponse('an invalid recurring add-on projection')
  }
  return addons
}

export const getUoaBillingCredits = async (
  prisma: BillingFundingPrisma,
  actorContext: AuthorizedActionContext,
  deps?: UoaBillingClientDeps,
): Promise<BillingCreditsV1> =>
  loadCredits(await createUoaBillingClient(prisma, actorContext, deps))

export const createUoaBillingFundingRequest = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  deps?: UoaBillingClientDeps,
): Promise<{ delivered: boolean }> => {
  // A notification is not a financial read or a frozen money action. UOA checks
  // current member admission and manager recipients directly on this POST.
  const result: BillingCreditFundingRequestV1 | null = parseBillingCreditFundingRequestV1(
    await requestUoaBillingFunding(prisma, actorContext, deps),
  )
  if (!result) return invalidUoaBillingResponse('an invalid funding-request response')
  return recordUoaBillingFundingRequest(prisma, actorContext, result)
}

export const getUoaBillingRecurringAddons = async (
  prisma: BillingFundingPrisma,
  actorContext: AuthorizedActionContext,
  deps?: UoaBillingClientDeps,
  displayedScope?: BillingOrganisationFinancialScopeV1,
): Promise<Financial['addons_response']> => {
  if (!displayedScope) throw new UoaBillingError('BILLING_CONTEXT_REQUIRED', 'Refresh billing options first.', 409)
  const client = await createUoaOrganisationBillingClient(prisma, actorContext, deps)
  const addons = managerAddons(await loadRecurringAddons(client))
  // The final lightweight read is the publication point. A mode round-trip
  // still changes the revision, so an intervening change cannot pass this check.
  const capability = await loadUoaBillingOrganisationCapabilities(client)
  if (!capability.capabilities.can_manage_billing || !capability.capabilities.can_view_billing
    || !capability.financial_scope) {
    throw new UoaBillingError('UOA_BILLING_FORBIDDEN', 'Only organisation owners and admins can view billing.', 403)
  }
  const current = capability.financial_scope
  const mode = displayedScope.mode === 'live' ? 'live' : 'test'
  if (current.organisation_id !== displayedScope.organisation_id || current.mode !== displayedScope.mode
    || current.epoch !== displayedScope.epoch || current.revision !== displayedScope.revision
    || (addons.collection.stripe_mode !== null && addons.collection.stripe_mode !== mode)
    || (addons.collection.stripe_mode === null && addons.offers.some((offer) =>
      offer.actions.some((action) => action.enabled)))) {
    throw new UoaBillingError('BILLING_CONTEXT_STALE', 'Review the updated billing options.', 409)
  }
  return addons
}

const isManagerAddons = (
  addons: Financial['addons_response'],
): addons is Extract<Financial['addons_response'], { viewer: { role: 'billing_manager' } }> =>
  addons.viewer.role === 'billing_manager'

const loadOrganisationFunding = async (client: UoaOrganisationBillingClient) =>
  confirmedOrganisationSection((await loadUoaBillingOrganisationOverview(client)).sections.funding)

const managerAddons = (
  addons: Financial['addons_response'],
): Extract<Financial['addons_response'], { viewer: { role: 'billing_manager' } }> => {
  if (!isManagerAddons(addons)) {
    throw new UoaBillingError('UOA_BILLING_FORBIDDEN', 'Only organisation owners and admins can view billing.', 403)
  }
  return addons
}

const hostedAction = async (
  client: Pick<UoaBillingClient, 'post'>,
  action: {
    request: {
      body: Readonly<Record<string, unknown>>
      path: string
    }
  },
  displayed: DisplayedBillingAction,
): Promise<BillingHostedRedirectResponse> =>
  parseUoaBillingHostedRedirect(
    await client.post(action.request.path, displayedBillingActionBody(action.request.body, displayed)),
  )

export const createUoaBillingCreditTopUp = async (
  prisma: BillingFundingPrisma,
  actorContext: AuthorizedActionContext,
  selection: DisplayedBillingAction & { offerId: string },
  deps?: UoaBillingClientDeps,
): Promise<BillingHostedRedirectResponse> => {
  const client = await createUoaOrganisationBillingClient(prisma, actorContext, deps)
  const { offerId } = selection
  const credits = await loadOrganisationFunding(client)
  const matches = credits.funding_policy.offers
    .filter((offer) => offer.id === offerId)
    .map((offer) => offer.action)
  const action = requireUoaFrozenAction(matches, {
    body: { ...createUoaBillingSubjectBody(client.subject), offer_id: offerId },
    allowBillingContext: true,
    id: 'top_up',
    kind: 'hosted_redirect',
    path: BILLING_CREDITS_TOP_UP_PATH,
  })
  return hostedAction(client, action, selection)
}

const autoTopUpOptionAction = async (
  prisma: BillingFundingPrisma,
  actorContext: AuthorizedActionContext,
  optionId: string,
  actionKind: 'setup' | 'update',
  deps?: UoaBillingClientDeps,
) => {
  const client = await createUoaOrganisationBillingClient(prisma, actorContext, deps)
  const credits = await loadOrganisationFunding(client)
  const matches = credits.automatic_top_up.options
    .map((option) => actionKind === 'setup'
      ? option.setup_action
      : option.update_action)
    .filter((action) => action.request.body.option_id === optionId)
  const action = requireUoaFrozenAction(matches, {
    body: { ...createUoaBillingSubjectBody(client.subject), option_id: optionId },
    allowBillingContext: true,
    id: actionKind === 'setup' ? 'auto_top_up_setup' : 'auto_top_up_update',
    kind: actionKind === 'setup' ? 'hosted_redirect' : 'mutation',
    path: actionKind === 'setup'
      ? BILLING_CREDITS_AUTO_TOP_UP_SETUP_PATH
      : BILLING_CREDITS_AUTO_TOP_UP_UPDATE_PATH,
  })
  return { action, client }
}

export const createUoaBillingAutoTopUpSetup = async (
  prisma: BillingFundingPrisma,
  actorContext: AuthorizedActionContext,
  selection: DisplayedBillingAction & { optionId: string },
  deps?: UoaBillingClientDeps,
): Promise<BillingHostedRedirectResponse> => {
  const { action, client } = await autoTopUpOptionAction(
    prisma,
    actorContext,
    selection.optionId,
    'setup',
    deps,
  )
  return hostedAction(client, action, selection)
}

export const updateUoaBillingAutoTopUp = async (
  prisma: BillingFundingPrisma,
  actorContext: AuthorizedActionContext,
  selection: DisplayedBillingAction & { optionId: string },
  deps?: UoaBillingClientDeps,
): Promise<void> => {
  const { action, client } = await autoTopUpOptionAction(
    prisma,
    actorContext,
    selection.optionId,
    'update',
    deps,
  )
  await client.postNoContent(action.request.path, displayedBillingActionBody(action.request.body, selection))
}

const topLevelAutoTopUpAction = async (
  prisma: BillingFundingPrisma,
  actorContext: AuthorizedActionContext,
  kind: 'disable' | 'recover',
  deps?: UoaBillingClientDeps,
) => {
  const client = await createUoaOrganisationBillingClient(prisma, actorContext, deps)
  const credits = await loadOrganisationFunding(client)
  const candidate = kind === 'disable'
    ? credits.automatic_top_up.disable_action
    : credits.automatic_top_up.recover_action
  const action = requireUoaFrozenAction(candidate ? [candidate] : [], {
    body: createUoaBillingSubjectBody(client.subject),
    allowBillingContext: true,
    id: kind === 'disable' ? 'auto_top_up_disable' : 'auto_top_up_recover',
    kind: kind === 'disable' ? 'mutation' : 'hosted_redirect',
    path: kind === 'disable'
      ? BILLING_CREDITS_AUTO_TOP_UP_DISABLE_PATH
      : BILLING_CREDITS_AUTO_TOP_UP_RECOVER_PATH,
  })
  return { action, client }
}

export const disableUoaBillingAutoTopUp = async (
  prisma: BillingFundingPrisma,
  actorContext: AuthorizedActionContext,
  displayed: DisplayedBillingAction,
  deps?: UoaBillingClientDeps,
): Promise<void> => {
  const { action, client } = await topLevelAutoTopUpAction(
    prisma,
    actorContext,
    'disable',
    deps,
  )
  await client.postNoContent(action.request.path, displayedBillingActionBody(action.request.body, displayed))
}

export const recoverUoaBillingAutoTopUp = async (
  prisma: BillingFundingPrisma,
  actorContext: AuthorizedActionContext,
  displayed: DisplayedBillingAction,
  deps?: UoaBillingClientDeps,
): Promise<BillingHostedRedirectResponse> => {
  const { action, client } = await topLevelAutoTopUpAction(
    prisma,
    actorContext,
    'recover',
    deps,
  )
  return hostedAction(client, action, displayed)
}

export const createUoaBillingRecurringAddonCheckout = async (
  prisma: BillingFundingPrisma,
  actorContext: AuthorizedActionContext,
  selection: DisplayedBillingAction & { offerId: string },
  deps?: UoaBillingClientDeps,
): Promise<BillingHostedRedirectResponse> => {
  const client = await createUoaOrganisationBillingClient(prisma, actorContext, deps)
  const { offerId } = selection
  const addons = managerAddons(await loadRecurringAddons(client))
  const matches = addons.offers
    .filter((offer) => offer.id === offerId)
    .flatMap((offer) => offer.actions)
    .filter((action) => action.id === 'subscribe')
  const action = requireUoaFrozenAction(matches, {
    body: { ...createUoaBillingSubjectBody(client.subject), offer_id: offerId },
    allowBillingContext: true,
    id: 'subscribe',
    kind: 'hosted_redirect',
    path: BILLING_RECURRING_ADDONS_CHECKOUT_PATH,
  })
  return hostedAction(client, action, selection)
}

export const createUoaBillingRecurringAddonCancellationPreview = async (
  prisma: BillingFundingPrisma,
  actorContext: AuthorizedActionContext,
  selection: DisplayedBillingAction & { subscriptionId: string },
  deps?: UoaBillingClientDeps,
): Promise<Financial['addon_cancellation_preview_response']> => {
  const client = await createUoaOrganisationBillingClient(prisma, actorContext, deps)
  const { subscriptionId } = selection
  const addons = managerAddons(await loadRecurringAddons(client))
  const matches = addons.offers
    .flatMap((offer) => offer.actions)
    .filter((action) =>
      action.id === 'cancel'
      && action.request.body.subscription_id === subscriptionId)
  const action = requireUoaFrozenAction(matches, {
    body: {
      ...createUoaBillingSubjectBody(client.subject),
      subscription_id: subscriptionId,
    },
    allowBillingContext: true,
    id: 'cancel',
    kind: 'confirmation_dialog',
    path: BILLING_RECURRING_ADDONS_CANCELLATION_PREVIEW_PATH,
  })
  const preview = parseOrganisationFinancial('addon_cancellation_preview_response',
    await client.post(action.request.path, displayedBillingActionBody(action.request.body, selection)),
  )
  if (
    !preview
    || preview.subscription.id !== subscriptionId
    || preview.confirm_action.method !== 'POST'
    || preview.confirm_action.path
      !== BILLING_RECURRING_ADDONS_CANCELLATION_CONFIRM_PATH
    || !hasExactUoaActionBody(preview.confirm_action.body, {
      ...createUoaBillingSubjectBody(client.subject),
      preview_token: preview.preview_token,
      idempotency_key: preview.idempotency_key,
      choice: 'cancel_addon',
    })
  ) {
    return invalidUoaBillingResponse('an invalid add-on cancellation preview')
  }
  return preview
}

export type UoaRecurringAddonCancellationConfirmationRequest = {
  preview_token: string
  idempotency_key: string
  choice: 'cancel_addon'
}

export const confirmUoaBillingRecurringAddonCancellation = async (
  prisma: BillingFundingPrisma,
  actorContext: AuthorizedActionContext,
  request: UoaRecurringAddonCancellationConfirmationRequest,
  deps?: UoaBillingClientDeps,
): Promise<Financial['addon_cancellation_confirmation_response']> => {
  const client = await createUoaOrganisationBillingClient(prisma, actorContext, deps)
  const confirmation =
    parseOrganisationFinancial('addon_cancellation_confirmation_response',
      await client.post(BILLING_RECURRING_ADDONS_CANCELLATION_CONFIRM_PATH, {
        ...createUoaBillingSubjectBody(client.subject),
        ...request,
      }),
    )
  return confirmation
    ?? invalidUoaBillingResponse('an invalid add-on cancellation confirmation')
}
