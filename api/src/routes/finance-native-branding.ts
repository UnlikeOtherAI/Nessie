import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { attributionFromActorContext, FileTooLargeError, QuotaExceededError } from '@nessie/runtime'
import { FINANCE_NATIVE_API_BASE as Base } from '@nessie/schemas/finance-native-transport'
import { EuUkCountryCodeSchema } from '@nessie/schemas/finance-entities'
import {
  FINANCE_INVOICE_LOGO_MAX_BYTES,
  FinanceInvoiceAppearanceSchema,
  FinanceInvoiceLocaleSchema,
  FinanceInvoiceLogoSchema,
} from '@nessie/schemas/finance-invoice-appearance'
import {
  FINANCE_INVOICING_JURISDICTION_LIST,
  FINANCE_NATIVE_EU_UK_ISSUER_RULESETS,
  buildMandatoryStatutoryStatements,
  defaultInvoiceLocaleForCountry,
  getFinanceInvoicingJurisdiction,
} from '@nessie/schemas/finance-invoicing-jurisdictions'
import { FINANCE_MONEY_POLICY_VERSION, FinanceCurrencySchema } from '@nessie/schemas/finance-money'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { isOriginAllowed } from '../lib/server-origin-policy.js'
import { protectFinanceNativeAction } from '../services/finance-native-access.js'
import { calculateFinanceInvoice } from '../services/finance-money/invoice.js'
import {
  FINANCE_NATIVE_RENDER_VERSION,
  FinanceInvoiceLogoError,
  FinanceNativeRenderError,
  canonicalizeAndInspectInvoiceLogoBytes,
  loadVerifiedInvoiceLogoBytes,
  renderFinanceInvoiceSamplePreview,
  type ValidatedLogoBytes,
} from '../services/finance-native-render/index.js'
import { requireFinanceNativeTransportHuman } from '../services/finance-native-transport/context.js'
import {
  FinanceEntityError,
  extractFinanceEntityQuery,
  readFinanceEntityRef,
  resolveFinanceEntityKey,
} from '../services/finance-entities/scope.js'
import {
  createFinanceNativeRouteBoundary,
  parseFinanceNativeTransport as parse,
  sendFinanceNativeTransportError,
} from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

const Empty = z.object({}).strict()
const IdParams = z.object({ attachmentId: z.string().uuid() }).strict()
const Text = z.string().trim().min(1).max(500)
const RegItem = z.object({ scheme: Text, value: Text }).strict()

const PreviewAddressSchema = z.object({
  lines: z.array(Text).min(1).max(4).optional(),
  locality: Text.optional(),
  region: Text.optional(),
  postalCode: Text.optional(),
  countryCode: EuUkCountryCodeSchema.optional(),
}).strict()

const PreviewRequestSchema = z.object({
  countryCode: EuUkCountryCodeSchema,
  currency: FinanceCurrencySchema.optional(),
  locale: FinanceInvoiceLocaleSchema.optional(),
  format: z.enum(['pdf', 'html']).default('pdf'),
  legalName: z.string().trim().min(1).max(240).optional(),
  address: PreviewAddressSchema.optional(),
  registrations: z.array(RegItem).max(20).optional(),
  taxRegistrations: z.array(RegItem).max(20).optional(),
  issuerContact: z.string().trim().min(1).max(300).optional(),
  taxTreatment: z.enum([
    'domestic_standard', 'reduced', 'zero', 'exempt',
    'non_registered_domestic', 'reverse_charge', 'out_of_scope',
  ]).default('domestic_standard'),
  legalForm: z.string().trim().min(1).max(80).default('eu_private_limited'),
  appearance: FinanceInvoiceAppearanceSchema.nullable().optional(),
}).strict()

const entered = <T>(value: T) => ({ value, source: { kind: 'entered' as const } })

/**
 * Per-entity invoice branding routes:
 * - Logo upload & safe retrieval (strict bounded canonical PNG/JPEG raster, atomic registry, entity-scoped)
 * - Live watermarked sample invoice preview (PDF or HTML)
 * - 28-country EU27 + UK statutory invoicing jurisdictions catalogue
 */
export function registerFinanceNativeBrandingRoutes(app: FastifyInstance, deps: RouteDeps) {
  const boundary = createFinanceNativeRouteBoundary(deps)

  app.get('/api/v1/finance/invoicing/jurisdictions', (request, reply) =>
    boundary(request, reply, false, async (_actor, protect) => {
      if (!parse(Empty, request.query, reply)) return undefined
      return protect([{ resourceType: 'finance_issuer', action: 'view' }], async () => ({
        jurisdictions: FINANCE_INVOICING_JURISDICTION_LIST,
      }))
    }),
  )

  app.post(Base + '/issuer/logo', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    reply.header('X-Content-Type-Options', 'nosniff')
    const origin = deps.parseHeaderValue(request.headers.origin)
    if (!origin || !isOriginAllowed({
      allowedOrigins: deps.allowedCorsOrigins,
      mode: deps.config.mode,
      teamHostBaseDomain: deps.teamHostBaseDomain,
      origin,
    })) {
      return sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'A permitted browser origin is required')
    }
    const source = deps.requireActorContext(request, reply)
    if (!source || !deps.requireUserActor(source, reply)) return reply
    try {
      const actor = await requireFinanceNativeTransportHuman(deps.prisma, source)
      const outcome = await protectFinanceNativeAction(
        deps.prisma,
        actor,
        [{ resourceType: 'finance_issuer', action: 'admin' }],
        async () => {
          const part = await request.file({ limits: { fileSize: FINANCE_INVOICE_LOGO_MAX_BYTES } })
          if (!part) return { error: { status: 400, code: 'FINANCE_LOGO_REQUIRED', message: 'A logo file is required' } }
          let raw: Buffer
          try {
            raw = await part.toBuffer()
          } catch (error) {
            const code = (error as { code?: string })?.code
            if (code === 'FST_REQ_FILE_TOO_LARGE') {
              return { error: { status: 413, code: 'FINANCE_LOGO_TOO_LARGE', message: 'Logo file exceeds 2 MiB limit' } }
            }
            return { error: { status: 400, code: 'FINANCE_LOGO_INVALID', message: 'Unable to read logo upload' } }
          }
          const validated = await canonicalizeAndInspectInvoiceLogoBytes(raw)
          const organizationId = actor.tenant.organizationId
          const teamId = actor.tenant.teamId!
          const { entityRef: queryEntity } = extractFinanceEntityQuery(request.query)
          const rawEntityRef = queryEntity ?? readFinanceEntityRef(request)
          const resolvedEntity = await resolveFinanceEntityKey(
            deps.prisma,
            { organizationId, teamId },
            rawEntityRef,
          )
          const filename = validated.mimeType === 'image/png' ? 'invoice-logo.png' : 'invoice-logo.jpg'
          let registeredLogo: z.infer<typeof FinanceInvoiceLogoSchema> | null = null
          // uploaderId is null so generic uploader-shortcut attachment routes can never read finance logos.
          await deps.fileService.store({
            organizationId,
            uploaderId: null,
            scope: { teamId },
            attribution: { ...attributionFromActorContext(actor), teamId, userId: actor.actor.actorId },
            filename,
            mime: validated.mimeType,
            body: Readable.from([validated.bytes]),
            width: validated.width,
            height: validated.height,
            computeDigest: true,
            onStored: async (tx, attachment, written) => {
              const digest = written.contentDigest?.startsWith('sha256:')
                ? written.contentDigest.slice('sha256:'.length)
                : null
              const byteLength = Number(attachment.sizeBytes)
              if (!digest || byteLength <= 0 || byteLength > FINANCE_INVOICE_LOGO_MAX_BYTES) {
                throw new FinanceInvoiceLogoError('too_large', 'Stored logo exceeds size or integrity limits')
              }
              const width = attachment.width ?? validated.width
              const height = attachment.height ?? validated.height
              await tx.financeInvoiceLogo.create({
                data: {
                  attachmentId: attachment.id,
                  organizationId,
                  teamId,
                  entityKey: resolvedEntity.entityKey,
                  sha256: digest,
                  mimeType: validated.mimeType,
                  width,
                  height,
                  byteLength,
                  createdByUserId: actor.actor.actorId,
                },
              })
              registeredLogo = FinanceInvoiceLogoSchema.parse({
                attachmentId: attachment.id,
                sha256: digest,
                mimeType: validated.mimeType,
                width,
                height,
                byteLength,
              })
            },
          })
          if (!registeredLogo) throw new FinanceInvoiceLogoError('corrupt_image', 'Logo registration failed')
          return { result: registeredLogo }
        },
      )
      if ('error' in outcome && outcome.error) {
        return sendApiError(reply, outcome.error.status, outcome.error.code, outcome.error.message)
      }
      return reply.status(201).send(createApiResponse(outcome.result))
    } catch (error) {
      if (error instanceof FinanceEntityError && error.code === 'not_found') {
        return sendApiError(reply, 404, 'FINANCE_ENTITY_NOT_FOUND', 'Finance entity not found')
      }
      if (error instanceof FinanceInvoiceLogoError) {
        const status = error.code === 'too_large' ? 413 : 400
        return sendApiError(reply, status, 'FINANCE_LOGO_' + error.code.toUpperCase(), error.message)
      }
      if (error instanceof FileTooLargeError) {
        return sendApiError(reply, 413, 'FINANCE_LOGO_TOO_LARGE', 'Logo file exceeds storage limit')
      }
      if (error instanceof QuotaExceededError) {
        return sendApiError(reply, 413, 'STORAGE_QUOTA_EXCEEDED', 'Team storage quota exceeded')
      }
      return sendFinanceNativeTransportError(reply, error)
    }
  })

  app.get(Base + '/issuer/logo/:attachmentId', (request, reply) =>
    boundary(request, reply, false, async (actor, protect) => {
      const params = parse(IdParams, request.params, reply)
      if (!params) return undefined
      // Authorize, resolve entity, and verify logo bytes inside protect() BEFORE any byte is sent.
      const loaded = await protect([{ resourceType: 'finance_issuer', action: 'view' }], async () => {
        const organizationId = actor.tenant.organizationId
        const teamId = actor.tenant.teamId!
        const { entityRef: queryEntity } = extractFinanceEntityQuery(request.query)
        const rawEntityRef = queryEntity ?? readFinanceEntityRef(request)
        let resolvedEntity: { entityKey: string; entityId: string | null }
        try {
          resolvedEntity = await resolveFinanceEntityKey(
            deps.prisma,
            { organizationId, teamId },
            rawEntityRef,
          )
        } catch (error) {
          if (error instanceof FinanceEntityError && error.code === 'not_found') {
            return { notFound: true as const }
          }
          throw error
        }
        const logoRecord = await deps.prisma.financeInvoiceLogo.findFirst({
          where: {
            attachmentId: params.attachmentId,
            organizationId,
            teamId,
            entityKey: resolvedEntity.entityKey,
          },
        })
        if (!logoRecord) return { notFound: true as const }
        try {
          const verified = await loadVerifiedInvoiceLogoBytes(
            deps.prisma,
            deps.fileService,
            { organizationId, teamId, entityKey: resolvedEntity.entityKey },
            FinanceInvoiceLogoSchema.parse({
              attachmentId: logoRecord.attachmentId,
              sha256: logoRecord.sha256,
              mimeType: logoRecord.mimeType,
              width: logoRecord.width,
              height: logoRecord.height,
              byteLength: logoRecord.byteLength,
            }),
          )
          return { notFound: false as const, verified }
        } catch (error) {
          if (error instanceof FinanceInvoiceLogoError) return { notFound: true as const }
          throw error
        }
      })
      if (loaded.notFound) return sendApiError(reply, 404, 'FINANCE_LOGO_NOT_FOUND', 'Logo not found')
      reply.header('Content-Type', loaded.verified.mimeType)
      reply.header('Cache-Control', 'private, no-store')
      reply.header('Content-Security-Policy', "default-src 'none'")
      reply.header('X-Content-Type-Options', 'nosniff')
      return reply.send(loaded.verified.bytes)
    }),
  )

  app.post(Base + '/issuer/preview', (request, reply) =>
    boundary(request, reply, true, async (actor, protect) => {
      const { entityRef: queryEntity, rest } = extractFinanceEntityQuery(request.query)
      if (!parse(Empty, rest, reply)) return undefined
      const body = parse(PreviewRequestSchema, request.body, reply)
      if (!body) return undefined
      const outcome = await protect([{ resourceType: 'finance_issuer', action: 'view' }], async () => {
        const organizationId = actor.tenant.organizationId
        const teamId = actor.tenant.teamId!
        const rawEntityRef = queryEntity ?? readFinanceEntityRef(request)
        let resolvedEntity: { entityKey: string; entityId: string | null }
        try {
          resolvedEntity = await resolveFinanceEntityKey(
            deps.prisma,
            { organizationId, teamId },
            rawEntityRef,
          )
        } catch (error) {
          if (error instanceof FinanceEntityError && error.code === 'not_found') {
            return { error: { status: 404, code: 'FINANCE_ENTITY_NOT_FOUND', message: 'Finance entity not found' } }
          }
          throw error
        }
        const spec = getFinanceInvoicingJurisdiction(body.countryCode)
        const ruleset = FINANCE_NATIVE_EU_UK_ISSUER_RULESETS.find(r => r.issuingCountryCode === body.countryCode)
        if (!spec || !ruleset) {
          return { error: { status: 400, code: 'FINANCE_JURISDICTION_UNSUPPORTED', message: 'Unsupported invoicing country' } }
        }
        const appearance = body.appearance ?? null
        const locale = body.locale ?? appearance?.documentLocale ?? defaultInvoiceLocaleForCountry(body.countryCode)
        const currency = body.currency ?? spec.currency
        const chargeVat = body.taxTreatment === 'domestic_standard' || body.taxTreatment === 'reduced'
        const ratePercent = body.taxTreatment === 'reduced'
          ? (spec.vat.reducedRatePercents[0] ?? spec.vat.standardRatePercent)
          : spec.vat.standardRatePercent
        const lineTax = chargeVat
          ? { mode: 'exclusive' as const, components: [{ componentId: 'vat', ratePercent }] }
          : { mode: 'none' as const }
        const draftLines = [
          {
            lineId: 'sample-1',
            description: entered('Advisory & software engineering services'),
            quantity: entered('10'),
            unitPrice: entered('120.00'),
            discountPercent: entered('0'),
            tax: entered(lineTax),
          },
          {
            lineId: 'sample-2',
            description: entered('Platform onboarding & architecture review'),
            quantity: entered('1'),
            unitPrice: entered('450.00'),
            discountPercent: entered('5'),
            tax: entered(lineTax),
          },
        ]
        const calculation = calculateFinanceInvoice({
          policyVersion: FINANCE_MONEY_POLICY_VERSION,
          currency,
          lines: draftLines.map(line => ({
            lineId: line.lineId, quantity: line.quantity.value, unitPrice: line.unitPrice.value,
            discountPercent: line.discountPercent.value, tax: line.tax.value,
          })),
        })
        const today = new Date().toISOString().slice(0, 10)
        const dueDays = appearance?.defaultDueDays ?? 14
        const dueDate = new Date(Date.parse(today + 'T00:00:00Z') + dueDays * 86_400_000).toISOString().slice(0, 10)
        const supplyContext =
          body.taxTreatment === 'domestic_standard' ? 'domestic_standard' as const
            : body.taxTreatment === 'reduced' ? 'domestic_reduced' as const
            : body.taxTreatment === 'reverse_charge' ? 'reverse_charge' as const
            : body.taxTreatment === 'out_of_scope' ? 'out_of_scope' as const
            : body.taxTreatment === 'non_registered_domestic' ? 'non_registered' as const
            : body.taxTreatment === 'zero' ? (spec.vat.zeroRatePermitted ? 'domestic_zero' as const : 'intra_eu_goods' as const)
            : undefined
        const statements = buildMandatoryStatutoryStatements({
          countryCode: spec.countryCode,
          taxTreatment: body.taxTreatment,
          vatStatus: chargeVat || body.taxTreatment === 'reverse_charge' ? 'registered' : 'non_registered',
          legalForm: body.legalForm,
          ...(supplyContext ? { supplyContext } : {}),
          disclosures: appearance?.statutoryDisclosures ?? null,
        })
        let logoBytes: ValidatedLogoBytes | null = null
        if (appearance?.logo) {
          try {
            logoBytes = await loadVerifiedInvoiceLogoBytes(
              deps.prisma,
              deps.fileService,
              { organizationId, teamId, entityKey: resolvedEntity.entityKey },
              appearance.logo,
            )
          } catch {
            return { error: { status: 400, code: 'FINANCE_LOGO_UNAVAILABLE', message: 'Configured logo could not be loaded' } }
          }
        }
        try {
          const rendered = await renderFinanceInvoiceSamplePreview(
            {
              renderVersion: FINANCE_NATIVE_RENDER_VERSION,
              locale,
              document: {
                documentId: randomUUID(),
                documentVersion: 1,
                kind: 'invoice',
                number: `${spec.countryCode}-2026-0001`,
                issueDate: today,
                supplyDate: today,
                taxPointDate: chargeVat ? today : null,
              },
              issuer: {
                schemaVersion: 1,
                reference: { organizationId, teamId, issuerId: randomUUID(), configurationVersion: 1 },
                business: {
                  legalName: body.legalName ?? `Sample ${spec.countryName} Business`,
                  postalAddress: {
                    lines: body.address?.lines?.length ? body.address.lines : ['1 Sample Street'],
                    locality: body.address?.locality ?? 'Capital City',
                    ...(body.address?.region ? { region: body.address.region } : {}),
                    ...(body.address?.postalCode ? { postalCode: body.address.postalCode }
                      : spec.companyRegister.postalCodeOptional ? {} : { postalCode: '10000' }),
                    countryCode: body.address?.countryCode ?? spec.countryCode,
                  },
                  registrations: body.registrations ?? [{
                    scheme: spec.companyRegister.registrationScheme,
                    value: spec.companyRegister.registrationExample,
                  }],
                  taxRegistrations: body.taxRegistrations ?? (chargeVat ? [{
                    scheme: spec.vat.vatScheme,
                    value: spec.vat.vatExample,
                  }] : []),
                },
                issuingCountryCode: spec.countryCode,
                defaultCurrencyCode: currency,
                ruleset: ruleset.reference,
                retentionPolicy: ruleset.retentionPolicy,
              },
              issuerCommercial: {
                issuerContact: body.issuerContact ?? 'billing@example.com',
                czechRegisterEntry: appearance?.statutoryDisclosures?.registerEntry ?? null,
                ...(appearance?.statutoryDisclosures ? { statutoryDisclosures: appearance.statutoryDisclosures } : {}),
              },
              ...(appearance ? { appearance } : {}),
              content: {
                schemaVersion: 1,
                billTo: {
                  role: 'business',
                  reference: {
                    organizationId, teamId, provider: 'deepcrm',
                    authorityBindingId: randomUUID(), nativeObjectId: 'business', nativeRecordId: 'sample-customer',
                  },
                  commercial: {
                    legalName: entered('Sample Customer GmbH'),
                    address: {
                      lines: [entered('42 Client Avenue')],
                      locality: entered('Client City'),
                      postalCode: entered('20000'),
                      countryCode: entered(spec.countryCode),
                    },
                  },
                },
                payer: null, deliveryContact: null, serviceLocation: null, issuerIntent: {},
                currency: entered(currency),
                issueDate: entered(today),
                dueDate: entered(dueDate),
                terms: entered(appearance?.defaultTerms ?? `Payment due within ${dueDays} days.`),
                lines: draftLines,
                evidence: [],
              },
              accepted: calculation,
              acceptedText: { title: null, statements },
              correction: null,
            },
            { logo: logoBytes, sampleWatermark: true },
          )
          return { rendered, countryCode: spec.countryCode }
        } catch (error) {
          if (error instanceof FinanceNativeRenderError) {
            return { error: { status: 422, code: 'FINANCE_PREVIEW_' + error.code.toUpperCase(), message: error.code } }
          }
          throw error
        }
      })
      if ('error' in outcome && outcome.error) {
        return sendApiError(reply, outcome.error.status, outcome.error.code, outcome.error.message)
      }
      if (body.format === 'html') {
        reply.header('Content-Type', outcome.rendered.printable.contentType)
        reply.header('Content-Disposition', `inline; filename="sample-invoice-${outcome.countryCode.toLowerCase()}.html"`)
        reply.header('Content-Security-Policy', "sandbox; style-src 'unsafe-inline'; img-src data:; default-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'")
        return reply.send(outcome.rendered.printable.bytes)
      }
      reply.header('Content-Type', 'application/pdf')
      reply.header('Content-Disposition', `attachment; filename="sample-invoice-${outcome.countryCode.toLowerCase()}.pdf"`)
      return reply.send(outcome.rendered.pdf.bytes)
    }),
  )
}
