import { z } from 'zod'
import { SmsCountryCode } from './sms-provider-request.js'
import { SmsDomainError, ownSmsApplication, requireSmsAdmin, smsAudit } from './sms-domain.js'
import type { SmsActor, SmsDomainDeps } from './sms-domain.js'
import { smsRegulations, smsReadBundle } from './sms-provider-regulatory.js'
import { smsRegulatoryRequirements } from './sms-regulatory-requirements.js'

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
    const prior = await tx.smsApplication.findUnique({ where: { businessId_country: { businessId: business.id,
      country: input.country } } })
    if (prior) return prior
    const application = await tx.smsApplication.create({ data: { businessId: business.id, country: input.country,
      regulationSid: regulation?.sid ?? null, requirements: regulation?.requirements ?? {},
      fields: {}, issues: [], status: mapped ? 'draft' : 'approved', checkedAt: new Date(),
    } })
    await smsAudit(tx, actor, 'application.create', application.id)
    return application
  })
}
const Save = z.object({ applicationId: z.string().uuid(), revision: z.number().int().nonnegative(),
  fields: z.record(z.string().max(2000)), documentIds: z.array(z.string().uuid()).max(30) }).strict()
export const saveSmsApplicationDraft = async (deps: SmsDomainDeps, actor: SmsActor, raw: z.infer<typeof Save>) => {
  const input = Save.parse(raw)
  return deps.prisma.$transaction(async (tx) => {
    await requireSmsAdmin(tx, actor)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms-application:${input.applicationId}`}))`
    const application = await ownSmsApplication(tx, actor, input.applicationId)
    if (application.revision !== input.revision) throw new SmsDomainError('REVISION_CHANGED')
    if (!['draft', 'rejected'].includes(application.status)) throw new SmsDomainError('APPLICATION_READ_ONLY')
    const docs = await tx.smsDocument.findMany({ where: { id: { in: input.documentIds },
      businessId: application.businessId,
      status: 'ready' }, select: { id: true } })
    if (docs.length !== new Set(input.documentIds).size) throw new SmsDomainError('DOCUMENT_UNAVAILABLE')
    const updated = await tx.smsApplication.update({ where: { id: application.id }, data: {
      fields: input.fields, documentIds: [...new Set(input.documentIds)], revision: { increment: 1 },
    } })
    await smsAudit(tx, actor, 'application.save', application.id)
    return updated
  })
}
const statusMap = { draft: 'draft', 'pending-review': 'pending', 'in-review': 'reviewing',
  'twilio-rejected': 'rejected', 'twilio-approved': 'approved', 'provisionally-approved': 'provisional' } as const
export const refreshSmsApplicationStatus = async (deps: SmsDomainDeps, actor: SmsActor, id: string) => {
  await requireSmsAdmin(deps.prisma, actor)
  const application = await ownSmsApplication(deps.prisma, actor, id)
  if (!application.bundleSid) return application
  const bundle = await smsReadBundle(deps.provider, application.bundleSid)
  if (bundle.account_sid !== deps.provider.config.accountSid || bundle.regulation_sid !== application.regulationSid) {
    throw new SmsDomainError('APPLICATION_PROVIDER_MISMATCH')
  }
  const expired = bundle.valid_until && new Date(bundle.valid_until) <= (deps.now?.() ?? new Date())
  return deps.prisma.$transaction(async (tx) => {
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
}
