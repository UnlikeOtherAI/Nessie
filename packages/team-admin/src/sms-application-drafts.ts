import { syncSmsApplicationStatus } from './sms-application-review.js'
import { z } from 'zod'
import { PhoneNumberType } from '@nessie/schemas'
import { SmsCountryCode } from './sms-provider-request.js'
import { SmsDomainError, ownSmsApplication, requireSmsAdmin, smsAudit } from './sms-domain.js'
import type { SmsActor, SmsDomainDeps } from './sms-domain.js'
import { smsRegulations } from './sms-provider-regulatory.js'
import { smsApplicationFields, smsRegulatoryRequirements, smsValidateApplicationEvidence } from './sms-regulatory-requirements.js'
import { smsApplicant } from './sms-applicant-fields.js'
import { smsApplicationDocuments } from './sms-registration-evidence.js'
import { stableStringify } from '@nessie/db'

const Create = z.object({ country: SmsCountryCode, numberType: PhoneNumberType.optional(),
  businessId: z.string().uuid().nullable(),
  business: z.record(z.string()).optional(), newBusiness: z.literal(true).optional() }).strict()
export const createSmsApplication = async (deps: SmsDomainDeps, actor: SmsActor, raw: z.infer<typeof Create>) => {
  const input = Create.parse(raw)
  await requireSmsAdmin(deps.prisma, actor)
  const numberType = input.numberType ?? 'mobile'
  const regulations = await smsRegulations(deps.provider, input.country, numberType)
  if (regulations.length > 1) throw new SmsDomainError('REGULATORY_METADATA_AMBIGUOUS')
  const regulation = regulations[0]
  if (!regulation && (numberType !== 'mobile' || !await deps.noBundleRequired(input.country))) throw new SmsDomainError(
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
    const scope = { businessId: business.id, country: input.country, numberType }
    const lock = `sms-application:${business.id}:${input.country}:${numberType}`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lock}))`
    const prior = await tx.smsApplication.findFirst({ where: { ...scope,
      status: { not: 'cancelled' } } })
    if (prior) return prior
    const application = await tx.smsApplication.create({ data: { ...scope,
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
    const regulation = (await smsRegulations(deps.provider, observed.country, observed.numberType))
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
      const evidence = smsApplicationDocuments(mapped.requirements, input.fields, documents)
      if (smsValidateApplicationEvidence(regulation, input.fields, evidence, applicant).length) {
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
      // An evaluation describes its submitted evidence, never a newer draft. A no-op/contact save keeps it.
      ...(stableStringify(application.fields) !== stableStringify(input.fields)
        || stableStringify([...application.documentIds].sort())
          !== stableStringify([...new Set(input.documentIds)].sort())
        ? { issues: [] } : {}),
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
/** The admin's Check status: the same sync the review sweep runs, for an application this actor owns. */
export const refreshSmsApplicationStatus = async (deps: SmsDomainDeps, actor: SmsActor, id: string) => {
  await requireSmsAdmin(deps.prisma, actor)
  await ownSmsApplication(deps.prisma, actor, id)
  return syncSmsApplicationStatus(deps, id)
}
