import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  FinanceEntityCreateInputSchema,
  FinanceEntityUpdateInputSchema,
} from '@nessie/schemas/finance-entities'
import {
  CountryTaxCalculationRequestSchema,
  CountryTaxCalculationResultSchema,
} from '@nessie/schemas/finance-country-tax'
import { sendApiError } from '../lib/api.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import {
  createFinanceEntity,
  getFinanceEntity,
  listFinanceEntities,
  updateFinanceEntity,
} from '../services/finance-entities/service.js'
import { FinanceEntityError } from '../services/finance-entities/scope.js'
import {
  createDefaultCountryFinanceRegistry,
  type CountryFinanceRegistry,
} from '../services/finance-country/index.js'
import type { RouteDeps } from './types.js'

const entitiesPath = '/api/v1/finance/entities'
const idParams = z.object({ id: z.string().uuid() }).strict()
const listQuery = z.object({ includeArchived: z.enum(['true', 'false']).optional() }).strict()
const viewAccess = [{ resourceType: 'finance_cash', action: 'view' }] as const
const writeAccess = [
  { resourceType: 'finance_cash', action: 'view' },
  { resourceType: 'finance_cash', action: 'create' },
] as const

const tenantScope = (tenant: { organizationId: string; teamId?: string | null }) => ({
  organizationId: tenant.organizationId,
  teamId: tenant.teamId!,
})

export function registerFinanceEntityRoutes(
  app: FastifyInstance,
  deps: RouteDeps,
  registry: CountryFinanceRegistry = createDefaultCountryFinanceRegistry(),
) {
  const run = createFinanceNativeRouteBoundary(deps)

  app.get(entitiesPath, (request, reply) => run(request, reply, false, async (actor, protect) => {
    const query = parse(listQuery, request.query, reply)
    if (!query) return
    return protect(viewAccess, () =>
      listFinanceEntities(deps.prisma, tenantScope(actor.tenant), {
        includeArchived: query.includeArchived === 'true',
      }),
    )
  }))

  app.get(`${entitiesPath}/:id`, (request, reply) => run(request, reply, false, async (actor, protect) => {
    const params = parse(idParams, request.params, reply)
    if (!params) return
    try {
      return await protect(viewAccess, () =>
        getFinanceEntity(deps.prisma, tenantScope(actor.tenant), params.id),
      )
    } catch (error) {
      if (error instanceof FinanceEntityError && error.code === 'not_found') {
        return sendApiError(reply, 404, 'FINANCE_ENTITY_NOT_FOUND', 'Finance entity not found')
      }
      throw error
    }
  }))

  app.post(entitiesPath, (request, reply) => run(request, reply, true, async (actor, protect) => {
    const body = parse(FinanceEntityCreateInputSchema, request.body, reply)
    if (!body) return
    try {
      const entity = await protect(writeAccess, () =>
        createFinanceEntity(deps.prisma, tenantScope(actor.tenant), body),
      )
      return reply.status(201).send(entity)
    } catch (error) {
      if (error instanceof FinanceEntityError && error.code === 'conflict') {
        return sendApiError(reply, 409, 'FINANCE_ENTITY_CONFLICT', 'A business entity with that slug already exists in this team')
      }
      throw error
    }
  }))

  app.patch(`${entitiesPath}/:id`, (request, reply) => run(request, reply, true, async (actor, protect) => {
    const params = parse(idParams, request.params, reply)
    if (!params) return
    const body = parse(FinanceEntityUpdateInputSchema, request.body, reply)
    if (!body) return
    try {
      return await protect(writeAccess, () =>
        updateFinanceEntity(deps.prisma, tenantScope(actor.tenant), params.id, body),
      )
    } catch (error) {
      if (error instanceof FinanceEntityError && error.code === 'not_found') {
        return sendApiError(reply, 404, 'FINANCE_ENTITY_NOT_FOUND', 'Finance entity not found')
      }
      throw error
    }
  }))

  app.get('/api/v1/finance/jurisdictions', (request, reply) => run(request, reply, false, async (_actor, protect) =>
    protect(viewAccess, async () => ({
      jurisdictions: registry.listHandlers().map(h => ({
        countryCode: h.countryCode,
        countryName: h.spec.countryName,
        currency: h.spec.currency,
        legislationVersion: h.spec.legislationVersion,
        handlerClass: h.handlerClassName,
        taxAuthority: h.spec.taxAuthority,
        vatStandardRate: h.spec.vat.standardRate,
        citStandardRate: h.spec.cit.standardRate,
        primaryExportDialect: h.spec.primaryExportDialect,
      })),
    })),
  ))

  app.post('/api/v1/finance/tax-engine/calculate', (request, reply) => run(request, reply, false, async (_actor, protect) => {
    const body = parse(CountryTaxCalculationRequestSchema, request.body, reply)
    if (!body) return
    return protect(viewAccess, async () => {
      const handler = registry.get(body.countryCode)
      const { result } = handler.calculateTaxSuite(body)
      return CountryTaxCalculationResultSchema.parse(result)
    })
  }))

  app.post(`${entitiesPath}/:id/tax-calculate`, (request, reply) => run(request, reply, false, async (actor, protect) => {
    const params = parse(idParams, request.params, reply)
    if (!params) return
    const body = parse(CountryTaxCalculationRequestSchema, request.body, reply)
    if (!body) return
    try {
      return await protect(viewAccess, async () => {
        const entity = await getFinanceEntity(deps.prisma, tenantScope(actor.tenant), params.id)
        const handler = registry.get(entity.countryCode)
        const { result } = handler.calculateTaxSuite(
          { ...body, countryCode: handler.countryCode, entityName: entity.legalName },
          {
            vatNumber: entity.vatNumber,
            companyRegistrationNumber: entity.companyRegistrationNumber,
            taxId: entity.taxId,
          },
        )
        return CountryTaxCalculationResultSchema.parse(result)
      })
    } catch (error) {
      if (error instanceof FinanceEntityError && error.code === 'not_found') {
        return sendApiError(reply, 404, 'FINANCE_ENTITY_NOT_FOUND', 'Finance entity not found')
      }
      throw error
    }
  }))
}
