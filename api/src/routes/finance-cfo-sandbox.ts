import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  AdversarialReviewReportSchema,
  AdversarialReviewRequestSchema,
  FinanceExportRequestSchema,
  FinanceImportRequestSchema,
  FinanceImportResultSchema,
  FinanceVerificationScriptRequestSchema,
  FinanceVerificationScriptResultSchema,
} from '@nessie/schemas/finance-cfo-sandbox'
import type { CountryTaxCalculationRequest } from '@nessie/schemas/finance-country-tax'
import type { EuUkCountryCode } from '@nessie/schemas/finance-entities'
import { sendApiError } from '../lib/api.js'
import {
  createDefaultCountryFinanceRegistry,
  type CountryFinanceRegistry,
} from '../services/finance-country/index.js'
import {
  exportEntityDataset,
  importFinanceData,
  runAdversarialFinanceReview,
  runFinanceVerificationScript,
} from '../services/finance-cfo-sandbox/index.js'
import { FinanceEntityError } from '../services/finance-entities/scope.js'
import { getFinanceEntity } from '../services/finance-entities/service.js'
import {
  FinanceTermsRequiredError,
  requireFinanceTermsAccepted,
} from '../services/finance-terms/service.js'
import {
  createFinanceNativeRouteBoundary,
  parseFinanceNativeTransport as parse,
} from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

const entitiesBase = '/api/v1/finance/entities'
const entityIdParams = z.object({ entityId: z.string().uuid() }).strict()
const viewAccess = [{ resourceType: 'finance_cash', action: 'view' }] as const
const writeAccess = [
  { resourceType: 'finance_cash', action: 'view' },
  { resourceType: 'finance_cash', action: 'create' },
] as const

const tenantScope = (tenant: { organizationId: string; teamId?: string | null }) => ({
  organizationId: tenant.organizationId,
  teamId: tenant.teamId!,
})

const safeAttachmentName = (name: string): string =>
  name.replace(/[^a-zA-Z0-9._-]/g, '_')

class UnsupportedEntityKindError extends Error {
  constructor(readonly entityKind: string) {
    super(`Entity kind "${entityKind}" is not supported by the country tax engine.`)
    this.name = 'UnsupportedEntityKindError'
  }
}

function applyEntityTaxClassification(
  dataset: CountryTaxCalculationRequest,
  entity: { legalName: string; entityKind: string; vatRegistered: boolean },
  countryCode: EuUkCountryCode,
): CountryTaxCalculationRequest {
  let entityKind: CountryTaxCalculationRequest['entityKind']
  if (entity.entityKind === 'company' || entity.entityKind === 'branch') {
    entityKind = 'company'
  } else if (entity.entityKind === 'sole_trader') {
    entityKind = 'sole_trader'
  } else if (entity.entityKind === 'personal') {
    entityKind = 'personal'
  } else {
    throw new UnsupportedEntityKindError(entity.entityKind)
  }
  return {
    ...dataset,
    countryCode,
    entityName: entity.legalName,
    entityKind,
    vatRegistered: entity.vatRegistered,
  }
}

export function registerFinanceCfoSandboxRoutes(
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

  app.post(`${entitiesBase}/:entityId/import-data`, (request, reply) =>
    run(request, reply, true, async (actor, protect) => {
      const params = parse(entityIdParams, request.params, reply)
      if (!params) return
      const body = parse(FinanceImportRequestSchema, request.body, reply)
      if (!body) return
      try {
        return await protect(writeAccess, async () => {
          await getFinanceEntity(deps.prisma, tenantScope(actor.tenant), params.entityId)
          return FinanceImportResultSchema.parse(importFinanceData(body))
        })
      } catch (error) {
        if (error instanceof FinanceEntityError && error.code === 'not_found') {
          return sendApiError(reply, 404, 'FINANCE_ENTITY_NOT_FOUND', 'Finance entity not found')
        }
        throw error
      }
    }),
  )

  app.post(`${entitiesBase}/:entityId/export-data`, (request, reply) =>
    run(request, reply, true, async (actor, protect) => {
      const params = parse(entityIdParams, request.params, reply)
      if (!params) return
      const body = parse(FinanceExportRequestSchema, request.body, reply)
      if (!body) return
      try {
        const file = await protect(viewAccess, async () => {
          const entity = await getFinanceEntity(
            deps.prisma,
            tenantScope(actor.tenant),
            params.entityId,
          )
          const handler = registry.get(entity.countryCode)
          const dataset = applyEntityTaxClassification(
            body.dataset,
            entity,
            handler.countryCode as EuUkCountryCode,
          )
          const isPersonalEntity = entity.entityKind === 'personal' || entity.entityKind === 'sole_trader'
          const identifiers = {
            ...(entity.vatNumber ? { vatNumber: entity.vatNumber } : {}),
            ...(entity.companyRegistrationNumber
              ? { companyRegistrationNumber: entity.companyRegistrationNumber }
              : {}),
            ...(entity.taxId
              ? isPersonalEntity
                ? { taxId: entity.taxId, personalTin: entity.taxId }
                : { taxId: entity.taxId }
              : {}),
          }
          return exportEntityDataset(
            handler,
            dataset,
            body.kind,
            body.format,
            {
              ...(body.delimiter ? { delimiter: body.delimiter } : {}),
              ...(body.obligations ? { obligations: body.obligations } : {}),
              identifiers,
            },
          )
        })
        const conformanceLevel = file.conformanceLevel ?? 'working_paper'
        reply.header('Content-Type', file.mimeType)
        reply.header('Content-Disposition', `attachment; filename="${safeAttachmentName(file.filename)}"`)
        reply.header('X-Nessie-Export-Conformance', conformanceLevel)
        if (file.dialectId) {
          reply.header('X-Nessie-Export-Dialect', file.dialectId)
        }
        if (file.mimeType.startsWith('application/json')) {
          try {
            const parsed: unknown = JSON.parse(file.content.toString('utf8'))
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              const enriched = {
                ...(parsed as Record<string, unknown>),
                conformanceLevel,
                ...(file.dialectId ? { dialectId: file.dialectId } : {}),
              }
              return reply.send(Buffer.from(JSON.stringify(enriched, null, 2) + '\n', 'utf8'))
            }
          } catch {
            // Fall through and send raw buffer if JSON payload is not an object.
          }
        }
        return reply.send(file.content)
      } catch (error) {
        if (error instanceof FinanceEntityError && error.code === 'not_found') {
          return sendApiError(reply, 404, 'FINANCE_ENTITY_NOT_FOUND', 'Finance entity not found')
        }
        if (error instanceof UnsupportedEntityKindError) {
          return sendApiError(reply, 400, 'UNSUPPORTED_ENTITY_KIND', error.message)
        }
        throw error
      }
    }),
  )

  app.post(`${entitiesBase}/:entityId/verify-script`, (request, reply) =>
    run(request, reply, true, async (actor, protect) => {
      const params = parse(entityIdParams, request.params, reply)
      if (!params) return
      const body = parse(FinanceVerificationScriptRequestSchema, request.body, reply)
      if (!body) return
      try {
        return await protect(viewAccess, async () => {
          const entity = await getFinanceEntity(
            deps.prisma,
            tenantScope(actor.tenant),
            params.entityId,
          )
          const handler = registry.get(entity.countryCode)
          const dataset = applyEntityTaxClassification(
            body.dataset,
            entity,
            handler.countryCode as EuUkCountryCode,
          )
          const result = runFinanceVerificationScript(
            {
              ...body,
              countryCode: handler.countryCode as EuUkCountryCode,
              dataset,
            },
            registry,
          )
          return FinanceVerificationScriptResultSchema.parse(result)
        })
      } catch (error) {
        if (error instanceof FinanceEntityError && error.code === 'not_found') {
          return sendApiError(reply, 404, 'FINANCE_ENTITY_NOT_FOUND', 'Finance entity not found')
        }
        if (error instanceof UnsupportedEntityKindError) {
          return sendApiError(reply, 400, 'UNSUPPORTED_ENTITY_KIND', error.message)
        }
        throw error
      }
    }),
  )

  app.post('/api/v1/finance/tax-engine/verify-script', (request, reply) =>
    run(request, reply, true, async (_actor, protect) => {
      const body = parse(FinanceVerificationScriptRequestSchema, request.body, reply)
      if (!body) return
      return protect(viewAccess, async () =>
        FinanceVerificationScriptResultSchema.parse(runFinanceVerificationScript(body, registry)),
      )
    }),
  )

  app.post(`${entitiesBase}/:entityId/adversarial-review`, (request, reply) =>
    run(request, reply, true, async (actor, protect) => {
      const params = parse(entityIdParams, request.params, reply)
      if (!params) return
      const body = parse(AdversarialReviewRequestSchema, request.body, reply)
      if (!body) return
      try {
        return await protect(viewAccess, async () => {
          const entity = await getFinanceEntity(
            deps.prisma,
            tenantScope(actor.tenant),
            params.entityId,
          )
          const handler = registry.get(entity.countryCode)
          const dataset = applyEntityTaxClassification(
            body.dataset,
            entity,
            handler.countryCode as EuUkCountryCode,
          )
          const isPersonalEntity = entity.entityKind === 'personal' || entity.entityKind === 'sole_trader'
          const identifiers: {
            vatNumber?: string
            companyRegistrationNumber?: string
            taxId?: string
            personalTin?: string
          } = {
            ...(body.identifiers?.vatNumber && entity.vatRegistered
              ? { vatNumber: body.identifiers.vatNumber }
              : {}),
            ...(body.identifiers?.companyRegistrationNumber
              ? { companyRegistrationNumber: body.identifiers.companyRegistrationNumber }
              : {}),
            ...(body.identifiers?.personalTin ? { personalTin: body.identifiers.personalTin } : {}),
            ...(entity.vatNumber ? { vatNumber: entity.vatNumber } : {}),
            ...(entity.companyRegistrationNumber
              ? { companyRegistrationNumber: entity.companyRegistrationNumber }
              : {}),
            ...(entity.taxId
              ? isPersonalEntity
                ? { personalTin: entity.taxId }
                : { taxId: entity.taxId }
              : {}),
          }
          const report = runAdversarialFinanceReview(
            {
              ...body,
              countryCode: handler.countryCode as EuUkCountryCode,
              dataset,
              identifiers,
            },
            registry,
          )
          return AdversarialReviewReportSchema.parse(report)
        })
      } catch (error) {
        if (error instanceof FinanceEntityError && error.code === 'not_found') {
          return sendApiError(reply, 404, 'FINANCE_ENTITY_NOT_FOUND', 'Finance entity not found')
        }
        if (error instanceof UnsupportedEntityKindError) {
          return sendApiError(reply, 400, 'UNSUPPORTED_ENTITY_KIND', error.message)
        }
        throw error
      }
    }),
  )

  app.post('/api/v1/finance/tax-engine/adversarial-review', (request, reply) =>
    run(request, reply, true, async (_actor, protect) => {
      const body = parse(AdversarialReviewRequestSchema, request.body, reply)
      if (!body) return
      return protect(viewAccess, async () =>
        AdversarialReviewReportSchema.parse(runAdversarialFinanceReview(body, registry)),
      )
    }),
  )
}
