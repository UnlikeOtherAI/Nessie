import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { z } from 'zod'
import type { FileService } from '@nessie/runtime'
import { SmsDomainError, ownSmsApplication, requireSmsAdmin, smsAudit } from './sms-domain.js'
import type { SmsActor, SmsDomainDeps } from './sms-domain.js'
import { smsRegulations } from './sms-provider-regulatory.js'
import { smsRegulatoryRequirements } from './sms-regulatory-requirements.js'
import { smsReadAddress } from './sms-provider-addresses.js'

const Input = z.object({
  applicationId: z.string().uuid(), revision: z.number().int().nonnegative(), name: z.string().trim().min(1).max(200),
  kind: z.string().min(1).max(100), contentType: z.enum(['application/pdf', 'image/jpeg', 'image/png']).optional(),
  contentBase64: z.string().min(1).max(7000000).optional(),
  attributes: z.record(z.union([z.string().max(2000), z.array(z.string().uuid()).max(10)])),
}).strict()

/** FileService owns bytes/accounting; product evidence retains only its scoped Attachment reference. */
export const uploadSmsApplicationDocument = async (
  deps: SmsDomainDeps, actor: SmsActor, files: FileService, raw: z.infer<typeof Input>,
) => {
  const input = Input.parse(raw)
  await requireSmsAdmin(deps.prisma, actor)
  const application = await ownSmsApplication(deps.prisma, actor, input.applicationId)
  if (!['draft', 'rejected'].includes(application.status)) throw new SmsDomainError('APPLICATION_READ_ONLY')
  const regulations = await smsRegulations(deps.provider, application.country, application.numberType)
  const regulation = regulations.find((entry) => entry.sid === application.regulationSid)
  if (!regulation) throw new SmsDomainError('REGULATORY_METADATA_UNAVAILABLE')
  const types = smsRegulatoryRequirements(regulation).requirements.flatMap((entry) => entry.documentTypes)
  const matches = types.filter((entry) => entry.value === input.kind)
  if (!matches.length) throw new SmsDomainError('DOCUMENT_TYPE_UNAVAILABLE')
  const attributes: Record<string, string | string[]> = {}
  const declared = new Set(matches.flatMap((entry) => entry.fields.map((field) => field.key)))
  for (const key of Object.keys(input.attributes)) if (!declared.has(key)) throw new SmsDomainError('DOCUMENT_FIELD_UNAVAILABLE')
  for (const key of declared) {
    const value = input.attributes[key]
    if (key !== 'address_sids') {
      if (typeof value !== 'string' || !value.trim()) throw new SmsDomainError('DOCUMENT_FIELD_REQUIRED')
      attributes[key] = value.trim()
      continue
    }
    if (!Array.isArray(value) || !value.length) throw new SmsDomainError('DOCUMENT_ADDRESS_REQUIRED')
    const addresses = await deps.prisma.smsAddress.findMany({ where: {
      id: { in: value }, businessId: application.businessId, accountSid: deps.provider.config.accountSid, state: 'ready',
    } })
    if (addresses.length !== new Set(value).size) throw new SmsDomainError('DOCUMENT_ADDRESS_UNAVAILABLE')
    const sids: string[] = []
    for (const address of addresses) {
      if (!address.providerSid) throw new SmsDomainError('DOCUMENT_ADDRESS_UNAVAILABLE')
      await smsReadAddress(deps.provider, address.providerSid)
      sids.push(address.providerSid)
    }
    attributes[key] = sids
  }
  if ((input.contentType === undefined) !== (input.contentBase64 === undefined)) {
    throw new SmsDomainError('DOCUMENT_BYTES_INVALID')
  }
  const bytes = Buffer.from(input.contentBase64 ?? '', 'base64')
  if (input.contentBase64 !== undefined && (!bytes.length || bytes.length > 5000000
    || bytes.toString('base64') !== input.contentBase64)) {
    throw new SmsDomainError('DOCUMENT_BYTES_INVALID')
  }
  const attribution = { organizationId: actor.organizationId, actorId: actor.userId, userId: actor.userId }
  const stored = input.contentType ? await files.store({ organizationId: actor.organizationId, uploaderId: null,
    filename: input.name, mime: input.contentType, body: Readable.from(bytes), attribution,
    admit: async () => { await requireSmsAdmin(deps.prisma, actor) },
  }) : null
  try {
    return await deps.prisma.$transaction(async (tx) => {
      await requireSmsAdmin(tx, actor)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms-application:${application.id}`}))`
      const current = await ownSmsApplication(tx, actor, application.id)
      if (current.revision !== input.revision) throw new SmsDomainError('REVISION_CHANGED')
      if (!['draft', 'rejected'].includes(current.status)) throw new SmsDomainError('APPLICATION_READ_ONLY')
      if (await tx.smsOperation.count({ where: { applicationId: current.id, kind: 'submission',
        state: { in: ['pending', 'dispatching', 'uncertain'] } } })) throw new SmsDomainError('SUBMISSION_PENDING')
      const document = await tx.smsDocument.create({ data: {
        businessId: current.businessId, kind: input.kind, name: input.name,
        contentType: input.contentType ?? 'application/octet-stream',
        byteSize: stored?.bytesWritten ?? 0, digest: createHash('sha256').update(bytes).digest('hex'),
        attachmentId: stored?.attachment.id ?? null, attributes,
      } })
      await tx.smsApplication.update({ where: { id: current.id }, data: {
        documentIds: [...new Set([...current.documentIds, document.id])], issues: [], revision: { increment: 1 },
      } })
      await smsAudit(tx, actor, 'application.document.upload', document.id)
      return { id: document.id }
    })
  } catch (error) {
    if (stored) await files.delete(stored.attachment.id, actor.organizationId, attribution)
    throw error
  }
}
