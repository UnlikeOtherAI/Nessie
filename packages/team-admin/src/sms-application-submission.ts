import { z } from 'zod'
import type { FileService } from '@nessie/runtime'
import { PhoneNumberType } from '@nessie/schemas'
import { stableStringify } from '@nessie/db'
import { SmsDomainError, ownSmsApplication, requireSmsAdmin, smsAudit } from './sms-domain.js'
import type { SmsActor, SmsDomainDeps } from './sms-domain.js'
import { SmsProviderError } from './sms-provider-request.js'
import { smsRegulations, smsReadBundle, smsCreateEndUser, smsCreateDocument, smsCreateBundle,
  smsAssignBundleItem, smsEvaluateBundle, smsSubmitBundle } from './sms-provider-regulatory.js'
import { smsFindEndUser, smsFindDocument, smsFindBundle, smsListBundleItems,
  smsListBundleEvaluations, smsReadSupportingDocument } from './sms-provider-regulatory-recovery.js'
import { smsApplicationFields, smsRegulatoryRequirements,
  smsValidateApplicationEvidence } from './sms-regulatory-requirements.js'
import { smsApplicationDocuments } from './sms-registration-evidence.js'
import { smsApplicant } from './sms-applicant-fields.js'
import { smsReadAddress } from './sms-provider-addresses.js'
import { randomUUID } from 'node:crypto'
import { SmsEvaluationFailure, smsEvaluationIssues } from './sms-evaluation-issues.js'

const Input = z.object({ applicationId: z.string().uuid(), revision: z.number().int().nonnegative(),
  idempotencyKey: z.string().uuid(), contactEmail: z.string().email() }).strict()
const Document = z.object({ id: z.string().uuid(), kind: z.string(), name: z.string(),
  attachmentId: z.string().uuid().nullable(),
  applicationSpecific: z.literal(true).optional(),
  contentType: z.string(), attributes: z.record(z.unknown()), providerSid: z.string().nullable() })
const State = z.object({ request: Input, organizationId: z.string().uuid(), accountSid: z.string(),
  // Persist the legal scope on new operations. Operations predating number classes were mobile only.
  scope: z.object({ businessId: z.string().uuid(), country: z.string(), numberType: PhoneNumberType }).optional(),
  regulationSid: z.string(), fields: z.record(z.string()),
  documents: z.array(Document), endUserSid: z.string().nullable(), bundleSid: z.string().nullable(),
  documentSids: z.record(z.string()), assigned: z.array(z.string()), evaluated: z.boolean(), submitted: z.boolean(),
  flight: z.object({ name: z.string(), nonce: z.string().uuid() }).nullable() })
type SubmissionState = z.infer<typeof State>
type Step = { name: string; execute: () => Promise<Partial<SubmissionState>>;
  recover: () => Promise<Partial<SubmissionState> | null> }
const action = (id: string, applicationId: string, state: string) => ({ id: applicationId, operationId: id, state })
const unique = <T>(rows: T[]): T | null => {
  if (rows.length > 1) throw new SmsDomainError('PROVIDER_RESULT_AMBIGUOUS')
  return rows[0] ?? null
}

export const submitSmsApplication = async (deps: SmsDomainDeps, actor: SmsActor, files: FileService,
  raw: z.infer<typeof Input>) => {
  const input = Input.parse(raw)
  await requireSmsAdmin(deps.prisma, actor)
  const previous = await deps.prisma.smsOperation.findUnique({ where: {
    organizationId_key: { organizationId: actor.organizationId, key: input.idempotencyKey },
  } })
  if (previous) {
    if (previous.kind !== 'submission' || stableStringify(State.parse(previous.input).request) !== stableStringify(input)) {
      throw new SmsDomainError('OPERATION_KEY_REUSED')
    }
    return action(previous.id, input.applicationId, previous.state)
  }
  const application = await ownSmsApplication(deps.prisma, actor, input.applicationId)
  if (application.revision !== input.revision) throw new SmsDomainError('REVISION_CHANGED')
  const regulation = (await smsRegulations(deps.provider, application.country, application.numberType))
    .find((row) => row.sid === application.regulationSid)
  if (!regulation) throw new SmsDomainError('REGULATORY_METADATA_UNAVAILABLE')
  const selected = await deps.prisma.smsDocument.findMany({ where: { id: { in: application.documentIds },
    businessId: application.businessId, status: 'ready' } })
  const applicant = smsApplicant({ operatorOrganizationId: deps.operatorOrganizationId,
    organizationId: actor.organizationId, businessDetails: application.business.details })
  const fields = smsApplicationFields(regulation, z.record(z.string()).parse(application.fields), applicant)
  if (selected.length !== new Set(application.documentIds).size) throw new SmsDomainError('DOCUMENT_UNAVAILABLE')
  const documents = smsApplicationDocuments(smsRegulatoryRequirements(regulation).requirements, fields, selected)
  const issues = smsValidateApplicationEvidence(regulation, fields, documents, applicant)
  if (issues.length) throw new SmsDomainError('APPLICATION_EVIDENCE_REQUIRED', 400)
  for (const document of documents) {
    const attributes = z.record(z.unknown()).parse(document.attributes)
    if (attributes.address_sids) {
      const sids = z.array(z.string()).min(1).parse(attributes.address_sids)
      const owned = await deps.prisma.smsAddress.findMany({ where: { businessId: application.businessId,
        accountSid: deps.provider.config.accountSid, state: 'ready', providerSid: { in: sids } } })
      if (owned.length !== new Set(sids).size) throw new SmsDomainError('DOCUMENT_ADDRESS_UNAVAILABLE')
      for (const sid of sids) await smsReadAddress(deps.provider, sid)
    }
  }
  const state: SubmissionState = { request: input, organizationId: actor.organizationId,
    accountSid: deps.provider.config.accountSid,
    scope: { businessId: application.businessId, country: application.country,
      numberType: PhoneNumberType.parse(application.numberType) },
    regulationSid: regulation.sid, fields, documents: documents.map((row) => Document.parse(row)),
    endUserSid: null, bundleSid: null, documentSids: {}, assigned: [], evaluated: false, submitted: false,
    flight: null }
  const operation = await deps.prisma.$transaction(async (tx) => {
    await requireSmsAdmin(tx, actor)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms-application:${application.id}`}))`
    const prior = await tx.smsOperation.findUnique({ where: {
      organizationId_key: { organizationId: actor.organizationId, key: input.idempotencyKey },
    } })
    if (prior) {
      if (prior.kind !== 'submission' || stableStringify(State.parse(prior.input).request) !== stableStringify(input)) {
        throw new SmsDomainError('OPERATION_KEY_REUSED')
      }
      return prior
    }
    const current = await ownSmsApplication(tx, actor, application.id)
    if (current.revision !== input.revision) throw new SmsDomainError('REVISION_CHANGED')
    if (!['draft', 'rejected'].includes(current.status)) throw new SmsDomainError('APPLICATION_READ_ONLY')
    if (await tx.smsOperation.count({ where: { applicationId: current.id, kind: 'submission',
      state: { in: ['pending', 'dispatching', 'uncertain'] } } })) throw new SmsDomainError('SUBMISSION_PENDING')
    await tx.smsApplication.update({ where: { id: current.id }, data: {
      contactEmail: input.contactEmail, fields, revision: { increment: 1 }, issues: [], status: 'draft',
      bundleSid: null, endUserSid: null,
    } })
    return tx.smsOperation.create({ data: { organizationId: actor.organizationId, actorUserId: actor.userId,
      applicationId: current.id, key: input.idempotencyKey, kind: 'submission', state: 'pending',
      input: JSON.parse(JSON.stringify(state)) } })
  })
  if (operation.state !== 'pending') return action(operation.id, application.id, operation.state)
  return resumeSmsApplicationSubmission(deps, actor, files, operation.id)
}

const submissionStep = (deps: SmsDomainDeps, files: FileService,
  operationId: string, state: SubmissionState): Step | null => {
  const name = `Nessie ${operationId}`
  if (!state.endUserSid) return { name: 'end-user',
    execute: async () => ({ endUserSid: await smsCreateEndUser(deps.provider, { name, attributes: state.fields }) }),
    recover: async () => { const row = unique(await smsFindEndUser(deps.provider, name, state.fields))
      return row ? { endUserSid: row.sid } : null },
  }
  if (!state.bundleSid) return { name: 'bundle',
    execute: async () => ({ bundleSid: (await smsCreateBundle(deps.provider, { name,
      email: state.request.contactEmail, regulationSid: state.regulationSid,
      statusCallback: deps.publicRegulatoryUrl })).sid }),
    recover: async () => { const row = unique(await smsFindBundle(deps.provider, name, state.regulationSid))
      return row ? { bundleSid: row.sid } : null },
  }
  const document = state.documents.find((row) => !state.documentSids[row.id])
  if (document) {
    const documentName = `${name} ${document.id}`
    return { name: `document:${document.id}`, execute: async () => {
      if (document.providerSid) {
        const existing = await smsReadSupportingDocument(deps.provider, document.providerSid)
        if (existing.type !== document.kind || stableStringify(existing.attributes) !== stableStringify(
          document.attributes)) throw new SmsDomainError('DOCUMENT_PROVIDER_MISMATCH')
        return { documentSids: { ...state.documentSids, [document.id]: existing.sid } }
      }
      if (!document.attachmentId) return { documentSids: { ...state.documentSids, [document.id]:
        await smsCreateDocument(deps.provider, { name: documentName, type: document.kind,
          attributes: document.attributes }),
      } }
      const opened = await files.openStream(document.attachmentId, state.organizationId)
      if (!opened) throw new SmsDomainError('DOCUMENT_BYTES_UNAVAILABLE')
      const chunks: Buffer[] = [], max = 5000000
      let length = 0
      for await (const chunk of opened.stream) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        length += bytes.length
        if (length > max) throw new SmsDomainError('DOCUMENT_BYTES_INVALID')
        chunks.push(bytes)
      }
      if (!length) throw new SmsDomainError('DOCUMENT_BYTES_INVALID')
      const sid = await smsCreateDocument(deps.provider, { name: documentName, type: document.kind,
        attributes: document.attributes, fileName: document.name,
        file: new Blob([Buffer.concat(chunks)], { type: document.contentType }) })
      return { documentSids: { ...state.documentSids, [document.id]: sid } }
    }, recover: async () => {
      const row = unique(await smsFindDocument(deps.provider, documentName, document.kind, document.attributes))
      return row ? { documentSids: { ...state.documentSids, [document.id]: row.sid } } : null
    } }
  }
  const itemSid = [state.endUserSid, ...Object.values(state.documentSids)].find((sid) => !state.assigned.includes(sid))
  if (itemSid) return { name: `assign:${itemSid}`, execute: async () => {
    await smsAssignBundleItem(deps.provider, state.bundleSid!, itemSid)
    return { assigned: [...state.assigned, itemSid] }
  }, recover: async () => (await smsListBundleItems(deps.provider, state.bundleSid!))
    .some((row) => row.object_sid === itemSid) ? { assigned: [...state.assigned, itemSid] } : null }
  if (!state.evaluated) return { name: 'evaluation', execute: async () => {
    const result = await smsEvaluateBundle(deps.provider, state.bundleSid!)
    if (result.regulation_sid !== state.regulationSid) throw new SmsProviderError('RECEIPT_MISMATCH', true)
    if (result.status !== 'compliant') throw new SmsEvaluationFailure(smsEvaluationIssues(result.results))
    return { evaluated: true }
  }, recover: async () => {
    const latest = (await smsListBundleEvaluations(deps.provider, state.bundleSid!))
      .filter((row) => row.regulation_sid === state.regulationSid)
      .sort((a, b) => Date.parse(b.date_created) - Date.parse(a.date_created))[0]
    if (latest?.status === 'noncompliant') throw new SmsEvaluationFailure(smsEvaluationIssues(latest.results))
    return latest?.status === 'compliant' ? { evaluated: true } : null
  } }
  if (!state.submitted) return { name: 'submit', execute: async () => {
    const submitted = await smsSubmitBundle(deps.provider, state.bundleSid!)
    if (submitted.regulation_sid !== state.regulationSid) throw new SmsProviderError('RECEIPT_MISMATCH', true)
    return { submitted: true }
  }, recover: async () => {
    const bundle = await smsReadBundle(deps.provider, state.bundleSid!)
    if (bundle.regulation_sid !== state.regulationSid) throw new SmsDomainError('APPLICATION_PROVIDER_MISMATCH')
    return bundle.status !== 'draft' ? { submitted: true } : null
  } }
  return null
}

/** Each step is durably claimed. Recovery proves the same resource; absence never retries an uncertain create. */
export const resumeSmsApplicationSubmission = async (deps: SmsDomainDeps, actor: SmsActor, files: FileService,
  operationId: string, reconcile = false) => {
  await requireSmsAdmin(deps.prisma, actor)
  while (true) {
    const claimed = await deps.prisma.$transaction(async (tx) => {
      await requireSmsAdmin(tx, actor)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms-submission:${operationId}`}))`
      const operation = await tx.smsOperation.findFirst({ where: {
        id: operationId, organizationId: actor.organizationId, kind: 'submission',
      } })
      if (!operation || !operation.applicationId) throw new SmsDomainError('NOT_FOUND', 404)
      const state = State.parse(operation.input)
      if (state.accountSid !== deps.provider.config.accountSid || state.organizationId !== actor.organizationId) {
        throw new SmsDomainError('APPLICATION_PROVIDER_MISMATCH')
      }
      if (operation.state === 'succeeded') return { operation, state, execute: false, recover: false }
      const current = await ownSmsApplication(tx, actor, operation.applicationId)
      if (state.request.applicationId !== current.id || current.regulationSid !== state.regulationSid
        || current.numberType !== (state.scope?.numberType ?? 'mobile')
        || (state.scope && (state.scope.businessId !== current.businessId || state.scope.country !== current.country))
        || stableStringify(current.fields) !== stableStringify(state.fields)
        || stableStringify([...current.documentIds].sort()) !== stableStringify(
          state.documents.map((row) => row.id).sort())
        || current.contactEmail !== state.request.contactEmail) throw new SmsDomainError('APPLICATION_CHANGED')
      const step = submissionStep(deps, files, operation.id, state)
      if (!step) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms-application:${operation.applicationId}`}))`
        await tx.smsApplication.update({ where: { id: operation.applicationId }, data: { bundleSid: state.bundleSid,
          endUserSid: state.endUserSid, submittedAt: new Date(),
          status: current.status === 'draft' ? 'pending' : current.status,
          revision: { increment: 1 } } })
        await tx.smsOperation.update({ where: { id: operation.id }, data: { state: 'succeeded' } })
        await smsAudit(tx, actor, 'application.submit', operation.applicationId)
        return { operation: { ...operation, state: 'succeeded' }, state, execute: false, recover: false }
      }
      if (['dispatching', 'uncertain'].includes(operation.state)) {
        return { operation, state, step, execute: false, recover: reconcile }
      }
      state.flight = { name: step.name, nonce: randomUUID() }
      const updated = await tx.smsOperation.update({ where: { id: operation.id }, data: {
        state: 'dispatching', input: JSON.parse(JSON.stringify(state)), errorCode: null,
      } })
      return { operation: updated, state, step, execute: true, recover: false }
    })
    if (!claimed.step || (!claimed.execute && !claimed.recover)) {
      return action(operationId, claimed.operation.applicationId!, claimed.operation.state)
    }
    let patch: Partial<SubmissionState> | null
    try {
      await requireSmsAdmin(deps.prisma, actor)
      patch = claimed.recover ? await claimed.step.recover() : await claimed.step.execute()
      if (!patch) return action(operationId, claimed.operation.applicationId!, claimed.operation.state)
    } catch (error) {
      const uncertain = !(error instanceof SmsDomainError) && (!(error instanceof SmsProviderError) || error.uncertain)
      await deps.prisma.$transaction(async (tx) => {
        const updated = await tx.smsOperation.updateMany({ where: { id: operationId,
          state: claimed.operation.state, updatedAt: claimed.operation.updatedAt },
          data: { state: uncertain ? 'uncertain' : 'failed',
            errorCode: error instanceof SmsProviderError || error instanceof SmsDomainError
              ? error.code : 'SUBMISSION_UNAVAILABLE' } })
        if (updated.count && error instanceof SmsEvaluationFailure) await tx.smsApplication.update({
          where: { id: claimed.operation.applicationId! }, data: {
            issues: error.issues, revision: { increment: 1 },
          },
        })
      })
      return action(operationId, claimed.operation.applicationId!, uncertain ? 'uncertain' : 'failed')
    }
    await deps.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms-submission:${operationId}`}))`
      const saved = await tx.smsOperation.updateMany({ where: { id: operationId,
        state: claimed.operation.state, updatedAt: claimed.operation.updatedAt }, data: {
        state: 'pending', input: JSON.parse(JSON.stringify({ ...claimed.state, ...patch, flight: null })),
      } })
      if (!saved.count) return
      if (patch.endUserSid || patch.bundleSid) await tx.smsApplication.update({
        where: { id: claimed.operation.applicationId! }, data: {
          ...(patch.endUserSid ? { endUserSid: patch.endUserSid } : {}),
          ...(patch.bundleSid ? { bundleSid: patch.bundleSid } : {}),
        },
      })
      if (patch.documentSids) for (const document of claimed.state.documents) {
        const sid = patch.documentSids[document.id]
        // A registration prepared with different attributes belongs only to this submission and its bundle.
        if (!sid || document.applicationSpecific || claimed.state.documentSids[document.id]) continue
        await tx.smsDocument.updateMany({ where: { id: document.id, providerSid: null,
          business: { organizationId: actor.organizationId } }, data: { providerSid: sid } })
      }
    })
    reconcile = false
  }
}
