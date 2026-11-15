import { CloudBrowserError, type CloudBrowserBilling } from '@nessie/browser-cloud'
import { BILLING_BROWSER_PATHS as paths } from '@unlikeotherai/billing-statement-protocol'
import type { PrismaClient } from '@prisma/client'
import { safeFetch, loadRunBillingOrigin } from '@nessie/runtime'
import { z } from 'zod'
import { clientForSubject, createUoaBillingSubjectBody, type UoaBillingClientDeps } from './client.js'
import { loadBillingSettings, loadBillingTransportSettings } from './settings.js'
import { assertBillingSubjectReferences, type BillingTeamPrisma } from './team.js'
import { readUoaBillingJson, UoaBillingError, uoaBillingRefusal } from './errors.js'
import { withBrowserBillingErrors } from './browser-errors.js'

const Reservation = z
  .object({
    reservation_id: z.string().min(1),
    dispatch_id: z.string().uuid(),
    policy_id: z.string().min(1),
    state: z.enum(['reserved', 'dispatching', 'settled', 'released', 'reconciliation']),
    can_dispatch: z.boolean(),
    reserved_credits: z.string(),
    consumed_credits: z.string().nullable(),
    session_id: z.string().nullable(),
    max_duration_seconds: z.number().int().min(60).max(1800),
    claim_expires_at: z.string().datetime(),
  })
  .strict()

type BrowserPayerInput = Pick<
  Parameters<CloudBrowserBilling['reserve']>[0],
  'organizationId' | 'teamId' | 'payer'
>
const browserClientForPayer = async (
  prisma: BillingTeamPrisma,
  input: BrowserPayerInput,
  deps: UoaBillingClientDeps,
) => {
  const identity = input.payer.uoaIdentity
  if (identity.tokenVersion === null)
    throw new UoaBillingError(
      'UOA_BILLING_SSO_REQUIRED',
      'Cloud browser billing requires the original authenticated payer.',
      403,
    )
  await assertBillingSubjectReferences(prisma, {
    organizationId: input.organizationId,
    teamId: input.teamId,
    userId: input.payer.userId,
    identity,
  })
  const settings = loadBillingSettings(deps.env ?? process.env, 'browser')
  const subject = {
    organizationId: identity.organizationId,
    teamId: identity.teamId,
    userId: identity.subject,
    tokenVersion: identity.tokenVersion,
    assuranceCredentialId: identity.assuranceCredentialId,
  }
  const client = clientForSubject(settings, subject, deps)
  return client
}
const Tariff = z
  .object({
    policy_id: z.string(),
    project_id: z.string().uuid(),
    currency: z.literal('USD'),
    provider_price_per_hour: z.string(),
    customer_price_per_minute: z.string(),
    markup_bps: z.literal(1000),
    minimum_seconds: z.literal(60),
    rounding_seconds: z.literal(60),
    valid_until: z.string().datetime(),
  })
  .strict()
export const readUoaCloudBrowserTariff = async (
  prisma: BillingTeamPrisma,
  input: BrowserPayerInput & { projectId: string },
  deps: UoaBillingClientDeps = {},
) => withBrowserBillingErrors(async () => {
  const client = await browserClientForPayer(prisma, input, deps)
  const tariff = Tariff.parse(
    await client.post(paths.tariff, {
      ...createUoaBillingSubjectBody(client.subject),
      project_id: input.projectId,
    }),
  )
  if (tariff.project_id !== input.projectId) throw new Error('Browser tariff project mismatch.')
  if (Date.parse(tariff.valid_until) <= Date.now())
    throw new CloudBrowserError('CLOUD_BROWSER_BILLING_SETUP_REQUIRED',
      'The browser tariff has expired. Ask a Nessie instance superuser to renew it in UnlikeOtherAI.', 503)
  return tariff
})

/** One boundary for API opens and worker opens; background receipts use only machine authority. */
export const createUoaCloudBrowserBilling = (
  prisma: BillingTeamPrisma & Pick<PrismaClient, 'runBillingOrigin' | '$queryRaw'>,
  deps: UoaBillingClientDeps = {},
): CloudBrowserBilling => {
  const machinePost = async (
    path: typeof paths.claim | typeof paths.receipt | typeof paths.release,
    dispatchId: string,
    payload: Record<string, unknown> = {},
  ): Promise<unknown> => {
    const settings = loadBillingTransportSettings(deps.env ?? process.env, 'browser')
    const response = await safeFetch(
      new URL(path, settings.baseUrl),
      {
        method: 'POST',
        signal: AbortSignal.timeout(30_000),
        headers: { 'Content-Type': 'application/json', 'X-UOA-App-Key': settings.appKey },
        body: JSON.stringify({ product: 'nessie', dispatch_id: dispatchId, ...payload }),
      },
      { fetchImpl: deps.fetchImpl, resolveHost: deps.resolveHost, maxRedirects: 0 },
    )
    if (!response.ok) throw await uoaBillingRefusal(response, path)
    return readUoaBillingJson(response)
  }
  const parse = (value: unknown, dispatchId: string) => {
    const row = Reservation.parse(value)
    if (row.dispatch_id !== dispatchId)
      throw new UoaBillingError(
        'UOA_BILLING_RESPONSE_INVALID',
        'Billing returned a reservation for a different browser.',
        502,
      )
    return row
  }
  return {
    reserve: async (input) => withBrowserBillingErrors(async () => {
      const client = await browserClientForPayer(prisma, input, deps)
      const subject = client.subject
      const origin = input.runId
        ? await prisma.runBillingOrigin.findUnique({
            where: { runId: input.runId },
            select: { projectId: true },
          })
        : null
      const run = input.runId
        ? await loadRunBillingOrigin(
            prisma,
            {
              organizationId: input.organizationId,
              teamId: input.teamId,
              runId: input.runId,
              projectId: origin?.projectId ?? null,
              uoaIdentity: input.payer.uoaIdentity,
              actorId: input.payer.userId,
            },
            subject.userId,
          )
        : {}
      const budgetContext = input.runId
        ? {
            project_id: origin?.projectId ?? null,
            run_id: input.runId,
            run_started_at: run.run_started_at ?? null,
            run_owner_sub: run.run_owner_sub ?? null,
            budget_run_id: run.budget_run_id ?? null,
            budget_run_started_at: run.budget_run_started_at ?? null,
            budget_run_owner_sub: run.budget_run_owner_sub ?? null,
          }
        : null
      const row = parse(
        await client.post(paths.reserve, {
          ...createUoaBillingSubjectBody(subject),
          dispatch_id: input.dispatchId,
          project_id: input.projectId,
          max_duration_seconds: input.maxDurationSeconds,
          budget_context: budgetContext,
        }),
        input.dispatchId,
      )
      if (row.max_duration_seconds !== input.maxDurationSeconds)
        throw new Error('Browser reservation duration mismatch.')
      return { reservationId: row.reservation_id, state: row.state }
    }),
    claim: async (dispatchId) => withBrowserBillingErrors(async () => {
      const row = parse(await machinePost(paths.claim, dispatchId), dispatchId)
      return row.state === 'dispatching' && row.can_dispatch
    }),
    releaseUncreated: async (dispatchId, proof) => {
      const value = z
        .object({ dispatch_id: z.string().uuid(), released: z.literal(true) })
        .strict()
        .parse(await machinePost(paths.release, dispatchId, proof))
      if (value.dispatch_id !== dispatchId) throw new Error('Browser cancellation reference mismatch.')
    },
    settle: async (dispatchId, receipt) => {
      if (!receipt.terminal || receipt.dispatchId !== dispatchId || !receipt.startedAt || !receipt.endedAt) {
        throw new Error('A terminal, dispatch-bound provider receipt is required.')
      }
      const row = parse(
        await machinePost(paths.receipt, dispatchId, {
          project_id: receipt.projectId,
          session_id: receipt.id,
          status: receipt.status,
          started_at: receipt.startedAt,
          ended_at: receipt.endedAt,
          proxy_bytes: receipt.proxyBytes,
        }),
        dispatchId,
      )
      if (row.session_id !== receipt.id || !['settled', 'reconciliation'].includes(row.state)) {
        throw new Error('Browser settlement receipt mismatch.')
      }
      return row.state as 'settled' | 'reconciliation'
    },
  }
}
