import { fenceSmsApplicationNumbers } from './sms-regulatory-callback.js'
import { z } from 'zod'
import { SmsCountryCode } from './sms-provider-request.js'
import { SmsDomainError, ownSmsApplication, requireSmsAdmin, smsAudit } from './sms-domain.js'
import type { SmsActor, SmsDomainDeps } from './sms-domain.js'
import { smsRegulations, smsReadBundle } from './sms-provider-regulatory.js'
import { smsApplicationFields, smsRegulatoryRequirements, smsValidateApplicationEvidence } from './sms-regulatory-requirements.js'
import { smsApplicant } from './sms-applicant-fields.js'

const Create = z.object({ country: SmsCountryCode, businessId: z.string().uuid().nullable(),
  business: z.record(z.string()).optional(), newBusiness: z.literal(true).optional() }).strict()
export const createSmsApplication = async (deps: SmsDomainDeps, actor: SmsActor, raw: z.infer<typeof Create>) => {
  const input = Create.parse(raw)
  await requireSmsAdmin(deps.prisma, actor)
  const regulations = await smsRegulations(deps.provider, input.country)
  if (regulations.length > 1) throw new SmsDomainError('REGULATORY_METADATA_AMBIGUOUS')
  const regulation = regulations[0]
  if (!regulation && !await deps.noBundleRequired(input.country)) throw new SmsDomainError(
    'REGULATORY_METADATA_UNAVAILABLE')
  const mapped = regulation ? smsRegulatoryRequirements(regulation) : null
  return deps.prisma.$transaction(async (tx) => {
    await requireSmsAdmin(tx, actor)
    const business = input.businessId ? await tx.smsBusiness.findFirst({ where: {
      id: input.businessId, organizationId: actor.organizationId, archived: false,
    } }) : input.business || input.newBusiness ? await tx.smsBusiness.create({ data: {
      organizationId: actor.organizationId, details: input.business ?? {},
    } }) : null
    if (!business) throw new SmsDomainError('BUSINESS_REQUIRED')
    // A cancelled application is history; the business may apply again for the country.
    const prior = await tx.smsApplication.findFirst({ where: { businessId: business.id, country: input.country,
      status: { not: 'cancelled' } } })
    if (prior) return prior
    const application = await tx.smsApplication.create({ data: { businessId: business.id, country: input.country,
      regulationSid: regulation?.sid ?? null, requirements: regulation?.requirements ?? {},
      fields: regulation ? smsApplicationFields(regulation,
        Object.fromEntries(Object.entries(z.record(z.string()).parse(business.details))
          .filter(([key]) => mapped?.requirements.some((field) => field.type !== 'document' && field.key === key))),
        smsApplicant({ operatorOrganizationId: deps.operatorOrganizationId, organizationId: actor.organizationId,
          businessDetails: business.details })) : {},
      issues: [], status: mapped ? 'draft' : 'approved', checkedAt: new Date(),
    } })
    await smsAudit(tx, actor, 'application.create', application.id)
    return application
  })
}
const Save = z.object({ applicationId: z.string().uuid(), revision: z.number().int().nonnegative(),
  fields: z.record(z.string().max(2000)), documentIds: z.array(z.string().uuid()).max(30),
  contactEmail: z.string().email().nullable().optional(),
  /** The legal business's registered country, which Nessie answers registration questions from. */
  registeredCountry: SmsCountryCode.optional() }).strict()
export const saveSmsApplicationDraft = async (
  deps: SmsDomainDeps, actor: SmsActor, raw: z.infer<typeof Save>, validateFields = false,
) => {
  const input = Save.parse(raw)
  await requireSmsAdmin(deps.prisma, actor)
  const observed = await ownSmsApplication(deps.prisma, actor, input.applicationId)
  const businessDetails = { ...z.record(z.string()).parse(observed.business.details),
    ...(input.registeredCountry ? { country: input.registeredCountry } : {}) }
  const applicant = smsApplicant({ operatorOrganizationId: deps.operatorOrganizationId,
    organizationId: actor.organizationId, businessDetails })
  let internalKeys: string[] = []
  if (observed.regulationSid) {
    const regulation = (await smsRegulations(deps.provider, observed.country))
      .find((entry) => entry.sid === observed.regulationSid)
    if (!regulation) throw new SmsDomainError('REGULATORY_METADATA_UNAVAILABLE')
    const mapped = smsRegulatoryRequirements(regulation, applicant)
    const fields = mapped.requirements.filter((entry) => entry.type !== 'document')
    internalKeys = fields.filter((entry) => entry.internal).map((entry) => entry.key)
    const unknownField = Object.keys(input.fields)
      .some((key) => !mapped.metadata.end_user.some((entity) => entity.fields.includes(key)))
    if (unknownField) {
      throw new SmsDomainError('APPLICATION_FIELD_UNAVAILABLE', 400)
    }
    input.fields = smsApplicationFields(regulation, input.fields, applicant)
    if (validateFields && fields.some((field) => field.required && !input.fields[field.key]?.trim())) {
      throw new SmsDomainError('APPLICATION_FIELDS_REQUIRED', 400)
    }
    if (validateFields) {
      const documents = await deps.prisma.smsDocument.findMany({ where: { id: { in: input.documentIds },
        businessId: observed.businessId, status: 'ready' } })
      if (smsValidateApplicationEvidence(regulation, input.fields, documents, applicant).length) {
        throw new SmsDomainError('APPLICATION_EVIDENCE_REQUIRED', 400)
      }
    }
  }
  return deps.prisma.$transaction(async (tx) => {
    await requireSmsAdmin(tx, actor)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms-application:${input.applicationId}`}))`
    const application = await ownSmsApplication(tx, actor, input.applicationId)
    if (application.revision !== input.revision) throw new SmsDomainError('REVISION_CHANGED')
    if (!['draft', 'rejected'].includes(application.status)) throw new SmsDomainError('APPLICATION_READ_ONLY')
    if (await tx.smsOperation.count({ where: { applicationId: application.id, kind: 'submission',
      state: { in: ['pending', 'dispatching', 'uncertain'] } } })) throw new SmsDomainError('SUBMISSION_PENDING')
    const docs = await tx.smsDocument.findMany({ where: { id: { in: input.documentIds },
      businessId: application.businessId,
      status: 'ready' }, select: { id: true } })
    if (docs.length !== new Set(input.documentIds).size) throw new SmsDomainError('DOCUMENT_UNAVAILABLE')
    const updated = await tx.smsApplication.update({ where: { id: application.id }, data: {
      fields: input.fields, documentIds: [...new Set(input.documentIds)], revision: { increment: 1 },
      ...(input.contactEmail !== undefined ? { contactEmail: input.contactEmail } : {}),
    } })
    // Business facts accumulate across its countries' applications, which is what later applications prefill from.
    const answers = validateFields ? Object.fromEntries(Object.entries(input.fields).filter(([key]) =>
      !internalKeys.includes(key))) : {}
    if (validateFields || input.registeredCountry) await tx.smsBusiness.update({ where: { id: application.businessId },
      data: { details: { ...z.record(z.string()).parse(application.business.details), ...answers,
        ...(input.registeredCountry ? { country: input.registeredCountry } : {}) }, revision: { increment: 1 } } })
    await smsAudit(tx, actor, 'application.save', application.id)
    return updated
  })
}
const statusMap = { draft: 'draft', 'pending-review': 'pending', 'in-review': 'reviewing',
  'twilio-rejected': 'rejected', 'twilio-approved': 'approved', 'provisionally-approved': 'provisional' } as const
export const refreshSmsApplicationStatus = async (deps: SmsDomainDeps, actor: SmsActor, id: string) => {
  await requireSmsAdmin(deps.prisma, actor)
  const application = await ownSmsApplication(deps.prisma, actor, id)
  // A cancelled application no longer follows its provider review.
  if (!application.bundleSid || application.status === 'cancelled') return application
  const bundle = await smsReadBundle(deps.provider, application.bundleSid)
  if (bundle.account_sid !== deps.provider.config.accountSid || bundle.regulation_sid !== application.regulationSid) {
    throw new SmsDomainError('APPLICATION_PROVIDER_MISMATCH')
  }
  const expired = bundle.valid_until && new Date(bundle.valid_until) <= (deps.now?.() ?? new Date())
  const updated = await deps.prisma.$transaction(async (tx) => {
    await requireSmsAdmin(tx, actor)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms-application:${id}`}))`
    const current = await ownSmsApplication(tx, actor, id)
    if (current.revision !== application.revision || current.bundleSid !== application.bundleSid) {
      throw new SmsDomainError('APPLICATION_CHANGED')
    }
    return tx.smsApplication.update({ where: { id }, data: {
      status: expired ? 'expired' : statusMap[bundle.status], validUntil: bundle.valid_until ? new Date(
        bundle.valid_until) : null,
      checkedAt: new Date(), revision: { increment: 1 },
    } })
  })
  if (updated.status !== 'approved') await fenceSmsApplicationNumbers(deps, id)
  return updated
}
