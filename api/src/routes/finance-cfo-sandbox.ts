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

export function registerFinanceCfoSandboxRoutes(
  app: FastifyInstance,
  deps: RouteDeps,
  registry: CountryFinanceRegistry = createDefaultCountryFinanceRegistry(),
) {
  const run = createFinanceNativeRouteBoundary(deps)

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
          return exportEntityDataset(
            handler,
            { ...body.dataset, countryCode: handler.countryCode, entityName: entity.legalName },
            body.kind,
            body.format,
            {
              ...(body.delimiter ? { delimiter: body.delimiter } : {}),
              ...(body.obligations ? { obligations: body.obligations } : {}),
            },
          )
        })
        reply.header('Content-Type', file.mimeType)
        reply.header('Content-Disposition', `attachment; filename="${safeAttachmentName(file.filename)}"`)
        return reply.send(file.content)
      } catch (error) {
        if (error instanceof FinanceEntityError && error.code === 'not_found') {
          return sendApiError(reply, 404, 'FINANCE_ENTITY_NOT_FOUND', 'Finance entity not found')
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
          const result = runFinanceVerificationScript(
            {
              ...body,
              countryCode: handler.countryCode as EuUkCountryCode,
              dataset: {
                ...body.dataset,
                countryCode: handler.countryCode as EuUkCountryCode,
                entityName: entity.legalName,
              },
            },
            registry,
          )
          return FinanceVerificationScriptResultSchema.parse(result)
        })
      } catch (error) {
        if (error instanceof FinanceEntityError && error.code === 'not_found') {
          return sendApiError(reply, 404, 'FINANCE_ENTITY_NOT_FOUND', 'Finance entity not found')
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
          const identifiers = {
            ...(entity.vatNumber ? { vatNumber: entity.vatNumber } : {}),
            ...(entity.companyRegistrationNumber
              ? { companyRegistrationNumber: entity.companyRegistrationNumber }
              : {}),
            ...(entity.taxId ? { personalTin: entity.taxId } : {}),
            ...body.identifiers,
          }
          const report = runAdversarialFinanceReview(
            {
              ...body,
              countryCode: handler.countryCode as EuUkCountryCode,
              dataset: {
                ...body.dataset,
                countryCode: handler.countryCode as EuUkCountryCode,
                entityName: entity.legalName,
              },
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
