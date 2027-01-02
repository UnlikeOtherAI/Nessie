import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { EuUkCountryCodeSchema } from '@nessie/schemas/finance-entities'
import {
  CheckRegisterMonitorInputSchema,
  GbVatScheduleSchema,
  CreateComplianceObligationInputSchema,
  CreateRegisterMonitorInputSchema,
  UpdateComplianceObligationInputSchema,
} from '@nessie/schemas/finance-compliance'
import { createApiResponse, sendApiError } from '../lib/api.js'
import {
  createFinanceNativeRouteBoundary,
  parseFinanceNativeTransport as parse,
} from './finance-native-boundary.js'
import {
  FinanceComplianceError,
  acknowledgeRegisterChangeEvent,
  createComplianceObligation,
  getComplianceDashboard,
  getCountryComplianceCatalogue,
  listAllCountryComplianceCatalogues,
  seedEntityStatutoryObligations,
  syncRegisterMonitor,
  updateComplianceObligation,
  upsertRegisterMonitor,
} from '../services/finance-compliance/index.js'
import {
  FinanceTermsRequiredError,
  requireFinanceTermsAccepted,
} from '../services/finance-terms/service.js'
import type { RouteDeps } from './types.js'

const entityIdParams = z.object({ entityId: z.string().uuid() }).strict()
const obligationIdParams = z.object({ obligationId: z.string().uuid() }).strict()
const monitorIdParams = z.object({ monitorId: z.string().uuid() }).strict()
const eventIdParams = z.object({ eventId: z.string().uuid() }).strict()
const catalogueQuery = z.object({ countryCode: EuUkCountryCodeSchema.optional() }).strict()
const dashboardQuery = z
  .object({
    entityId: z.string().uuid().optional(),
    countryCode: EuUkCountryCodeSchema.optional(),
  })
  .strict()
const seedBody = z
  .object({ taxYear: z.number().int().min(2020).max(2040).optional(), gbVatSchedule: GbVatScheduleSchema.optional() })
  .strict()

const viewAccess = [{ resourceType: 'finance_cash', action: 'view' }] as const
const writeAccess = [
  { resourceType: 'finance_cash', action: 'view' },
  { resourceType: 'finance_cash', action: 'create' },
] as const

const tenantScope = (tenant: { organizationId: string; teamId?: string | null }) => ({
  organizationId: tenant.organizationId,
  teamId: tenant.teamId!,
})

function sendComplianceError(reply: FastifyReply, error: unknown) {
  if (error instanceof FinanceComplianceError && error.message === 'gb_vat_schedule_in_use') {
    return sendApiError(reply, 409, 'FINANCE_UK_VAT_HISTORY', error.message)
  }
  if (typeof error === 'object' && error && 'code' in error && error.code === 'P2034') {
    return sendApiError(reply, 409, 'FINANCE_COMPLIANCE_CONFLICT', 'calendar_changed')
  }
  if (!(error instanceof FinanceComplianceError)) throw error
  if (error.code === 'not_found') {
    return sendApiError(reply, 404, 'FINANCE_COMPLIANCE_NOT_FOUND', error.message)
  }
  if (error.code === 'conflict') {
    return sendApiError(reply, 409, 'FINANCE_COMPLIANCE_CONFLICT', error.message)
  }
  if (error.code === 'invalid') {
    return sendApiError(reply, 400, 'FINANCE_COMPLIANCE_INVALID', error.message)
  }
  if (error.code === 'adapter_unavailable') {
    return sendApiError(reply, 422, 'FINANCE_REGISTER_ADAPTER_UNAVAILABLE', error.message)
  }
  return sendApiError(reply, 502, 'FINANCE_REGISTER_FETCH_FAILED', error.message)
}

export function registerFinanceComplianceRoutes(app: FastifyInstance, deps: RouteDeps) {
  const baseRun = createFinanceNativeRouteBoundary(deps)
  const run: typeof baseRun = (request, reply, json, work) =>
    baseRun(request, reply, json, async (actor, protect) => {
      if (actor.actor.actorType === 'user') {
        try {
          await requireFinanceTermsAccepted(deps.prisma, {
            organizationId: actor.tenant.organizationId,
            userId: actor.actor.actorId,
          })
        } catch (error) {
          if (error instanceof FinanceTermsRequiredError) {
            return sendApiError(reply, 403, 'FINANCE_TERMS_REQUIRED', error.message)
          }
          throw error
        }
      }
      return work(actor, protect)
    })
  const base = '/api/v1/finance/compliance'
  const registersBase = '/api/v1/finance/registers'

  app.get(`${base}/catalogue`, (request, reply) =>
    run(request, reply, false, async (_actor, protect) => {
      const query = parse(catalogueQuery, request.query, reply)
      if (!query) return
      return protect(viewAccess, async () => {
        const countries = query.countryCode
          ? [getCountryComplianceCatalogue(query.countryCode)]
          : listAllCountryComplianceCatalogues()
        return { countries }
      })
    }),
  )

  app.get(`${base}/dashboard`, (request, reply) =>
    run(request, reply, false, async (actor, protect) => {
      const query = parse(dashboardQuery, request.query, reply)
      if (!query) return
      try {
        return await protect(viewAccess, () =>
          getComplianceDashboard(deps.prisma, tenantScope(actor.tenant), query),
        )
      } catch (error) {
        return sendComplianceError(reply, error)
      }
    }),
  )

  app.post('/api/v1/finance/entities/:entityId/obligations/seed', (request, reply) =>
    run(request, reply, 'empty', async (actor, protect) => {
      const params = parse(entityIdParams, request.params, reply)
      if (!params) return
      const body = parse(seedBody, request.body ?? {}, reply)
      if (!body) return
      try {
        return await protect(writeAccess, () =>
          seedEntityStatutoryObligations(
            deps.prisma,
            tenantScope(actor.tenant),
            params.entityId,
            body.taxYear, new Date(), body.gbVatSchedule,
          ),
        )
      } catch (error) {
        return sendComplianceError(reply, error)
      }
    }),
  )

  app.post(`${base}/obligations`, (request, reply) =>
    run(request, reply, true, async (actor, protect) => {
      const body = parse(CreateComplianceObligationInputSchema, request.body, reply)
      if (!body) return
      try {
        const obligation = await protect(writeAccess, () =>
          createComplianceObligation(deps.prisma, tenantScope(actor.tenant), body),
        )
        return reply.status(201).send(createApiResponse(obligation))
      } catch (error) {
        return sendComplianceError(reply, error)
      }
    }),
  )

  app.patch(`${base}/obligations/:obligationId`, (request, reply) =>
    run(request, reply, true, async (actor, protect) => {
      const params = parse(obligationIdParams, request.params, reply)
      if (!params) return
      const body = parse(UpdateComplianceObligationInputSchema, request.body, reply)
      if (!body) return
      try {
        return await protect(writeAccess, () =>
          updateComplianceObligation(deps.prisma, tenantScope(actor.tenant), params.obligationId, body),
        )
      } catch (error) {
        return sendComplianceError(reply, error)
      }
    }),
  )

  app.post(`${registersBase}/monitors`, (request, reply) =>
    run(request, reply, true, async (actor, protect) => {
      const body = parse(CreateRegisterMonitorInputSchema, request.body, reply)
      if (!body) return
      try {
        const monitor = await protect(writeAccess, () =>
          upsertRegisterMonitor(deps.prisma, tenantScope(actor.tenant), body),
        )
        return reply.status(201).send(createApiResponse(monitor))
      } catch (error) {
        return sendComplianceError(reply, error)
      }
    }),
  )

  app.post(`${registersBase}/monitors/:monitorId/check`, (request, reply) =>
    run(request, reply, 'empty', async (actor, protect) => {
      const params = parse(monitorIdParams, request.params, reply)
      if (!params) return
      const body = parse(CheckRegisterMonitorInputSchema, request.body ?? {}, reply)
      if (!body) return
      try {
        return await protect(writeAccess, () =>
          syncRegisterMonitor(deps.prisma, tenantScope(actor.tenant), params.monitorId, body),
        )
      } catch (error) {
        return sendComplianceError(reply, error)
      }
    }),
  )

  app.post(`${registersBase}/changes/:eventId/acknowledge`, (request, reply) =>
    run(request, reply, 'empty', async (actor, protect) => {
      const params = parse(eventIdParams, request.params, reply)
      if (!params) return
      try {
        return await protect(writeAccess, () =>
          acknowledgeRegisterChangeEvent(deps.prisma, tenantScope(actor.tenant), params.eventId),
        )
      } catch (error) {
        return sendComplianceError(reply, error)
      }
    }),
  )
}
