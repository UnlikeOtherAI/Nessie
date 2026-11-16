import type { UoaAssuranceResolver } from '@nessie/runtime'
import type { FastifyReply } from 'fastify'
import { z } from 'zod'
import { BILLING_CUSTOMER_LOCALES, type BillingCustomerLocale } from '@unlikeotherai/billing-statement-protocol'
import { parseInput, sendApiError } from '../lib/api.js'
import { UoaBillingError } from '../services/uoa-billing-client.js'

export const BillingLocaleQuerySchema = z.object({
  locale: z.enum(BILLING_CUSTOMER_LOCALES).default('en-US'),
}).strict()

export const billingFailureOf = (error: unknown) => error instanceof UoaBillingError
  ? { status: error.statusCode, code: error.code, message: error.message } : null

export const sendBillingError = (
  reply: FastifyReply,
  error: unknown,
): FastifyReply | null => {
  const failure = billingFailureOf(error)
  if (!failure) return null
  if (error instanceof UoaBillingError) reply.log.warn({
    billingErrorCode: error.code,
    statusCode: error.statusCode,
    upstreamStatusCode: error.upstream?.statusCode,
    upstreamErrorCode: error.upstream?.code,
  }, 'Billing request refused')
  sendApiError(reply, failure.status, failure.code, failure.message)
  return reply
}

export const parseBillingLocale = (
  request: { query: unknown },
  reply: FastifyReply,
): BillingCustomerLocale | null => {
  const parsed = parseInput(BillingLocaleQuerySchema, request.query, reply, 'query')
  return parsed?.locale ?? null
}

export const billingPresentation = (locale: BillingCustomerLocale, assuranceResolver?: UoaAssuranceResolver) =>
  ({ presentationLocale: locale, assuranceResolver })
