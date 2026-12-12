import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createFileService, getStorage } from '@nessie/runtime'
import { createSmsApplication, saveSmsApplicationDraft } from '../src/sms-application-drafts.js'
import { uploadSmsApplicationDocument } from '../src/sms-application-documents.js'
import { resumeSmsApplicationSubmission, submitSmsApplication } from '../src/sms-application-submission.js'
import { withSmsNumber } from './sms-domain-support.js'

const sid = (prefix: string) => prefix + randomUUID().replaceAll('-', '')
const textField = (key: string) => ({ machine_name: key, friendly_name: key, description: '' })
const registration = (country: string, key: string) => ({ sid: sid('RN'), iso_country: country,
  number_type: 'mobile', end_user_type: 'business', requirements: {
    end_user: [{ fields: [key], detailed_fields: [textField(key)] }],
    supporting_document: [[{ name: 'Business registration', type: 'document', requirement_name: 'registration',
      description: '', accepted_documents: [{ name: 'Business registration', type: 'business_registration',
        url: 'https://numbers.twilio.com/v2/RegulatoryCompliance/DocumentTypes/business_registration',
        fields: [key], detailed_fields: [textField(key)] }] }]],
  } })

for (const originalReceipt of [true, false]) {
  test(`registration file with${originalReceipt ? '' : 'out'} a Czech receipt supports a separate Swedish submission`,
    { skip: !process.env.DATABASE_URL }, async () => withSmsNumber(async ({ prisma, deps, actor, businessId }) => {
      const folder = await mkdtemp(join(tmpdir(), 'nessie-registration-test-'))
      const files = createFileService({ prisma, storage: getStorage({ provider: 'filesystem', localPath: folder }),
        maxUploadBytes: 5_000_000 })
      const cz = registration('CZ', 'business_name'), se = registration('SE', 'business_registration_number')
      const key = 'business_registration_number'
      const fields = { [key]: '00123456' }
      const originalAttributes = { business_name: 'Example fixture company' }
      const fileName = 'saved-registration.pdf', fileBytes = Buffer.from('%PDF-1.4\n% Test fixture\n%%EOF\n')
      const sourceSid = originalReceipt ? sid('RD') : null
      const account_sid = deps.provider.config.accountSid, bundleSid = sid('BU'), endUserSid = sid('IT')
      const destinationSid = sid('RD'), assigned: string[] = [], requests: string[] = []
      const uploads: { file: File; attributes: Record<string, string> }[] = []
      let receipt: Record<string, unknown> | undefined
      let recoveryVisible = false
      deps.provider.fetchImpl = async (url, init) => {
        const { pathname, searchParams, hostname } = new URL(String(url))
        const name = pathname.split('/').at(-1), method = init?.method
        requests.push(method + ' ' + pathname)
        const body = init?.body as URLSearchParams
        const bundle = { sid: bundleSid, account_sid, regulation_sid: se.sid, valid_until: null }
        if (name === 'Regulations') return Response.json({ results: [searchParams.get('IsoCountry') === 'CZ' ? cz : se],
          meta: { next_page_url: null } })
        if (name === 'EndUsers') return Response.json({ sid: endUserSid, account_sid, friendly_name: body.get('FriendlyName'),
          type: 'business', attributes: JSON.parse(body.get('Attributes')!) })
        if (name === 'Bundles') return Response.json({ ...bundle, friendly_name: body.get('FriendlyName'),
          status: 'draft', email: body.get('Email'), status_callback: body.get('StatusCallback') })
        if (name === 'SupportingDocuments' && method === 'POST') {
          assert.equal(hostname, 'numbers-upload.twilio.com')
          const form = init?.body as FormData, file = form.get('File') as File
          const attributes = JSON.parse(String(form.get('Attributes')))
          uploads.push({ file, attributes })
          receipt = { sid: destinationSid, account_sid, type: form.get('Type'), attributes,
            friendly_name: form.get('FriendlyName') }
          throw new Error('Simulated lost upload response')
        }
        if (name === 'SupportingDocuments' && method === 'GET') return Response.json({ results: recoveryVisible
          ? [receipt] : [{ ...receipt, account_sid: sid('AC') }, { ...receipt, friendly_name: 'Another submission' },
            { ...receipt, attributes: originalAttributes }], meta: { next_page_url: null } })
        if (name === 'ItemAssignments') {
          assigned.push(body.get('ObjectSid')!)
          return Response.json({ sid: sid('BV'), account_sid, bundle_sid: bundleSid, object_sid: body.get('ObjectSid') })
        }
        if (name === 'Evaluations') return Response.json({ sid: sid('EL'), account_sid, bundle_sid: bundleSid,
          regulation_sid: se.sid, status: 'compliant', results: [], date_created: new Date().toISOString() })
        if (name === bundleSid && method === 'POST') return Response.json({ ...bundle, status: 'pending-review' })
        throw new Error('Unexpected provider request ' + method + ' ' + pathname)
      }
      try {
        const czech = await createSmsApplication(deps, actor, { businessId, country: 'CZ' })
        const uploaded = await uploadSmsApplicationDocument(deps, actor, files, { applicationId: czech.id,
          revision: czech.revision, kind: 'business_registration', name: fileName, attributes: originalAttributes,
          contentType: 'application/pdf', contentBase64: fileBytes.toString('base64') })
        const source = await prisma.smsDocument.update({ where: { id: uploaded.id }, data: { providerSid: sourceSid } })
        const approved = await prisma.smsApplication.update({ where: { id: czech.id }, data: {
          fields: originalAttributes, bundleSid: sid('BU'), status: 'approved' } })
        const swedish = await createSmsApplication(deps, actor, { businessId, country: 'SE' })
        const draft = { applicationId: swedish.id, revision: swedish.revision, fields, documentIds: [source.id] }
        const other = await createSmsApplication(deps, actor, { businessId: null, newBusiness: true, country: 'SE' })
        try {
          await assert.rejects(saveSmsApplicationDraft(deps, actor, { ...draft, applicationId: other.id,
            revision: other.revision }, true), { code: 'APPLICATION_EVIDENCE_REQUIRED' })
        } finally {
          await prisma.smsApplication.delete({ where: { id: other.id } })
          await prisma.smsBusiness.delete({ where: { id: other.businessId } })
        }
        await assert.rejects(saveSmsApplicationDraft(deps, actor, { ...draft, fields: {} }, true),
          { code: 'APPLICATION_FIELDS_REQUIRED' })
        const noFile = await prisma.smsDocument.create({ data: { businessId, kind: source.kind, name: 'No file',
          contentType: 'application/octet-stream', byteSize: 0, digest: '', attributes: originalAttributes } })
        await assert.rejects(saveSmsApplicationDraft(deps, actor, { ...draft, documentIds: [noFile.id] }, true),
          { code: 'APPLICATION_EVIDENCE_REQUIRED' })
        const saved = await saveSmsApplicationDraft(deps, actor, draft, true)
        const request = { applicationId: swedish.id, revision: saved.revision, idempotencyKey: randomUUID(),
          contactEmail: 'review@example.test' }
        const started = await submitSmsApplication(deps, actor, files, request)
        assert.equal(started.state, 'uncertain')
        assert.equal(uploads.length, 1)
        assert.deepEqual(uploads[0]!.attributes, fields)
        assert.equal(uploads[0]!.file.name, fileName)
        assert.equal(uploads[0]!.file.type, 'application/pdf')
        assert.deepEqual(Buffer.from(await uploads[0]!.file.arrayBuffer()), fileBytes)
        assert.deepEqual(await submitSmsApplication(deps, actor, files, request), started)
        assert.deepEqual(await resumeSmsApplicationSubmission(deps, actor, files, started.operationId, true), started)
        assert.deepEqual(assigned, [])
        recoveryVisible = true
        const completed = await resumeSmsApplicationSubmission(deps, actor, files, started.operationId, true)
        assert.equal(completed.state, 'succeeded')
        assert.deepEqual(await submitSmsApplication(deps, actor, files, request), completed)
        assert.equal(uploads.length, 1)
        assert.deepEqual(assigned, [endUserSid, destinationSid])
        const application = await prisma.smsApplication.findUniqueOrThrow({ where: { id: swedish.id } })
        assert.deepEqual([application.status, application.bundleSid, application.documentIds],
          ['pending', bundleSid, [source.id]])
        assert.deepEqual(await prisma.smsDocument.findUnique({ where: { id: source.id } }), source)
        assert.deepEqual(await prisma.smsApplication.findUnique({ where: { id: czech.id } }), approved)
        assert.equal(requests.some((path) => sourceSid && path.includes(sourceSid)), false)
      } finally {
        // Release this fixture's private file after the legal evidence rows are removed.
        const document = await prisma.smsDocument.findFirst({ where: { businessId, attachmentId: { not: null } } })
        await prisma.smsDocument.deleteMany({ where: { businessId } })
        if (document?.attachmentId) await files.delete(document.attachmentId, actor.organizationId,
          { organizationId: actor.organizationId, actorId: actor.userId, userId: actor.userId })
        await rm(folder, { recursive: true, force: true })
      }
    }))
}
