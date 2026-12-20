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
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import {
  isFinanceNativePermissionRefusal,
  prepareFinanceNativeAccess,
  type FinanceNativeRequirement,
  type PreparedFinanceNativeAccess,
} from '../services/finance-native-access.js'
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
import {
  FinanceTermsRequiredError,
  requireFinanceTermsAccepted,
} from '../services/finance-terms/service.js'
import type { RouteDeps } from './types.js'

const entitiesPath = '/api/v1/finance/entities'
const idParams = z.object({ id: z.string().uuid() }).strict()
const listQuery = z.object({ includeArchived: z.enum(['true', 'false']).optional() }).strict()
const viewAccess = [{ resourceType: 'finance_cash', action: 'view' }] as const
const entityViewCandidates: readonly FinanceNativeRequirement[] = [
  { resourceType: 'finance_cash', action: 'view' },
  { resourceType: 'finance_draft', action: 'view' },
  { resourceType: 'finance_invoice', action: 'view' },
  { resourceType: 'finance_credit', action: 'view' },
  { resourceType: 'finance_issuer', action: 'view' },
  { resourceType: 'finance_settlement', action: 'view' },
]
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

  const protectEntityRead = async <T>(actor: AuthorizedActionContext, action: () => Promise<T>): Promise<T> => {
    let granted: PreparedFinanceNativeAccess | null = null
    let lastPermissionRefusal: unknown = null
    for (const requirement of entityViewCandidates) {
      try {
        granted = await prepareFinanceNativeAccess(deps.prisma, actor, requirement)
        break
      } catch (error) {
        if (isFinanceNativePermissionRefusal(error)) {
          lastPermissionRefusal = error
          continue
        }
        throw error
      }
    }
    if (!granted) throw lastPermissionRefusal
    await granted.recheckDelivery(deps.prisma)
    try {
      const result = await action()
      await granted.recheckDelivery(deps.prisma)
      return result
    } catch (error) {
      await granted.recheckDelivery(deps.prisma)
      throw error
    }
  }

  app.get(entitiesPath, (request, reply) => run(request, reply, false, async (actor) => {
    const query = parse(listQuery, request.query, reply)
    if (!query) return
    return protectEntityRead(actor, () =>
      listFinanceEntities(deps.prisma, tenantScope(actor.tenant), {
        includeArchived: query.includeArchived === 'true',
      }),
    )
  }))

  app.get(`${entitiesPath}/:id`, (request, reply) => run(request, reply, false, async (actor) => {
    const params = parse(idParams, request.params, reply)
    if (!params) return
    try {
      return await protectEntityRead(actor, () =>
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
      return reply.status(201).send(createApiResponse(entity))
    } catch (error) {
      if (error instanceof FinanceEntityError && error.code === 'conflict') {
        return sendApiError(
          reply,
          409,
          'FINANCE_ENTITY_CONFLICT',
          'A business entity with that slug already exists in this team',
        )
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
      if (error instanceof FinanceEntityError && error.code === 'currency_locked') {
        return sendApiError(
          reply,
          409,
          'FINANCE_ENTITY_CURRENCY_LOCKED',
          'entity_currency_locked: currency cannot be changed after transactions or journal entries are recorded',
        )
      }
      if (error instanceof FinanceEntityError && error.code === 'invalid') {
        return sendApiError(reply, 400, 'FINANCE_ENTITY_INVALID', 'Invalid finance entity update')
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

  app.post('/api/v1/finance/tax-engine/calculate', (request, reply) =>
    run(request, reply, false, async (_actor, protect) => {
      const body = parse(CountryTaxCalculationRequestSchema, request.body, reply)
      if (!body) return
      return protect(viewAccess, async () => {
        const handler = registry.get(body.countryCode)
        const { result } = handler.calculateTaxSuite(body)
        return CountryTaxCalculationResultSchema.parse(result)
      })
    }),
  )

  app.post(`${entitiesPath}/:id/tax-calculate`, (request, reply) =>
    run(request, reply, false, async (actor, protect) => {
    const params = parse(idParams, request.params, reply)
    if (!params) return
    const body = parse(CountryTaxCalculationRequestSchema, request.body, reply)
    if (!body) return
    try {
      return await protect(viewAccess, async () => {
        const entity = await getFinanceEntity(deps.prisma, tenantScope(actor.tenant), params.id)
        if (entity.entityKind === 'partnership') {
          throw new FinanceEntityError('unsupported_entity_kind')
        }
        const authoritativeKind = entity.entityKind === 'branch' ? 'company' : entity.entityKind
        const handler = registry.get(entity.countryCode)
        const { result } = handler.calculateTaxSuite(
          {
            ...body,
            countryCode: handler.countryCode,
            entityName: entity.legalName,
            entityKind: authoritativeKind,
            vatRegistered: entity.vatRegistered,
          },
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
      if (error instanceof FinanceEntityError && error.code === 'unsupported_entity_kind') {
        return sendApiError(
          reply,
          400,
          'FINANCE_ENTITY_UNSUPPORTED_KIND',
          'unsupported_entity_kind: partnership entities are not yet supported',
        )
      }
      throw error
    }
    }),
  )
}
