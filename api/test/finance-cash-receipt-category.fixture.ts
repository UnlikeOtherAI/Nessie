import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { FINANCE_CASH_RECEIPT_DETAIL_HEADER, FINANCE_CASH_RECEIPT_DETAIL_VERSION,
  FinanceCashReceiptDetailSchema, FinanceCashResultSchema,
  type FinanceCashCommand } from '@nessie/schemas/finance-cash'
import { FinanceCashClassificationSchema,
  type FinanceCashLabelCommand } from '@nessie/schemas/finance-cash-classification'
import { FinanceCashReceiptCategorySchema } from '@nessie/schemas/finance-cash-receipt-category'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { registerFinanceCashRoutes } from '../src/routes/finance-cash.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { admitLocalFinanceHuman } from './finance-authority.fixture.js'
import { createReceiptFiles } from './finance-cash-files.fixture.js'

export const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC', 'base64')
const base = '/api/v1/finance/cash'

export const receiptPdf = async (text?: string) => {
  const document = await PDFDocument.create()
  const page = document.addPage([300, 200])
  if (text) page.drawText(text, { x: 20, y: 150, size: 12, font: await document.embedFont(StandardFonts.Helvetica) })
  return Buffer.from(await document.save())
}

/**
 * A stand-in for the model provider's chat endpoint. It proves what Nessie sends and
 * how it treats each kind of answer; it says nothing about what a real model reads.
 */
export const startModelStub = async () => {
  const requests: string[] = []
  let answer: () => Promise<{ status: number; content: string }> = async () => ({ status: 500, content: '' })
  const server = createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/v1/models') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ data: [
        { id: 'stub-vision', architecture: { input_modalities: ['text', 'image'] } },
        { id: 'stub-text', architecture: { input_modalities: ['text'] } },
      ] }))
      return
    }
    const chunks: Buffer[] = []
    request.on('data', chunk => chunks.push(chunk as Buffer))
    request.on('end', () => {
      requests.push(Buffer.concat(chunks).toString('utf8'))
      void answer().then(({ status, content }) => {
        response.writeHead(status, { 'content-type': 'application/json' })
        response.end(JSON.stringify(status === 200 ? { id: 'stub', object: 'chat.completion', model: 'stub-vision',
          choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } } : { error: { message: 'stub failure' } }))
      })
    })
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  return {
    requests,
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    reads(reading: Record<string, unknown>) {
      answer = async () => ({ status: 200, content: JSON.stringify(reading) })
    },
    replies(next: typeof answer) { answer = next },
    close: () => new Promise<void>(done => { server.closeAllConnections(); server.close(() => done()) }),
  }
}

export const createReceiptCategoryFixture = async () => {
  const db = new PrismaClient()
  const stub = await startModelStub()
  const owner = await db.user.create({ data: { superAdmin: true } })
  const viewer = await db.user.create({ data: { superAdmin: true } })
  const org = await db.organization.create({ data: {} })
  const receiptFiles = await createReceiptFiles(db)
  const project = await db.project.create({ data: { organizationId: org.id, name: 'Receipt categories' } })
  const team = await db.team.create({ data: { projectId: project.id } })
  const sibling = await db.team.create({ data: { projectId: project.id } })
  await db.organizationMember.createMany({ data: [owner, viewer].map(user => ({
    organizationId: org.id, userId: user.id, role: 'member',
  })) })
  const admit = async (personId: string, teamId: string, writable: boolean) => {
    await db.teamMember.create({ data: { teamId, userId: personId } })
    for (const action of ['view', 'edit', 'create', 'link'] as const) await createPolicyRule(db, {
      organizationId: org.id, scope: 'team', scopeId: teamId, action, resourceType: 'finance_cash',
      effect: action === 'view' || writable ? 'allow' : 'deny', createdBy: owner.id,
      bindings: [{ actorType: 'user', actorId: personId }],
    })
    return admitLocalFinanceHuman(db, AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: personId }, tenant: { organizationId: org.id, teamId },
      actionContext: { requestId: randomUUID() },
    }))
  }
  const actors = { writer: await admit(owner.id, team.id, true), sibling: await admit(owner.id, sibling.id, true),
    reader: await admit(viewer.id, team.id, false) }
  const model = { provider: 'openai-compatible', baseUrl: stub.baseUrl, apiKey: 'stub-key', modelName: 'stub-vision' }
  const state = { actor: actors.writer, model: model as Record<string, unknown> }
  const app = Fastify()
  registerFinanceCashRoutes(app, { prisma: db, requireActorContext: () => state.actor, requireUserActor: () => true,
    allowedCorsOrigins: new Set(['https://nessie.test']),
    config: { mode: 'local', get model() { return state.model } }, ledgerIdentity: null,
    fileService: receiptFiles.files,
    parseHeaderValue: (value: unknown) => typeof value === 'string' ? value : null, isJsonContentType: () => true,
  } as unknown as RouteDeps)

  const post = (url: string, payload: object) => app.inject({ method: 'POST', url,
    headers: { origin: 'https://nessie.test', 'content-type': 'application/json' }, payload })
  const send = (command: FinanceCashCommand) => post(base, { key: randomUUID(), command })
  const result = (response: Awaited<ReturnType<typeof post>>) => {
    assert.equal(response.statusCode, 200, response.body)
    return FinanceCashResultSchema.parse(response.json().data).resultId
  }
  const save = async (command: FinanceCashCommand) => result(await send(command))
  const label = async (command: FinanceCashLabelCommand) =>
    result(await post(base + '/labels', { key: randomUUID(), command }))
  const category = async (receiptId: string) => {
    const response = await app.inject(base + '/receipts/' + receiptId + '/category')
    assert.equal(response.statusCode, 200, response.body)
    return FinanceCashReceiptCategorySchema.parse(response.json().data)
  }
  const requestSuggestion = (receiptId: string, retry = false, allowImageProcessing = true) =>
    post(base + '/receipts/' + receiptId + '/category-suggestion', { retry,
      ...(allowImageProcessing ? { allowImageProcessing: true } : {}) })
  const suggest = async (receiptId: string, retry = false) => {
    const response = await requestSuggestion(receiptId, retry)
    assert.equal(response.statusCode, 200, response.body)
    return FinanceCashReceiptCategorySchema.parse(response.json().data)
  }
  const detail = async (receiptId: string) => {
    const response = await app.inject({ url: base + '/receipts/' + receiptId,
      headers: { [FINANCE_CASH_RECEIPT_DETAIL_HEADER]: FINANCE_CASH_RECEIPT_DETAIL_VERSION } })
    assert.equal(response.statusCode, 200, response.body)
    return FinanceCashReceiptDetailSchema.parse(response.json().data)
  }
  const classification = async (entryId: string) => {
    const response = await app.inject(base + '/transactions/' + entryId + '/classification')
    assert.equal(response.statusCode, 200, response.body)
    return FinanceCashClassificationSchema.parse(response.json().data)
  }
  const upload = (description: string, original = png, mime: 'image/png' | 'application/pdf' = 'image/png',
    amount = '12.50') => save({ action: 'receipt', label: description, date: '2024-01-15', supplierId: null,
    money: { currency: 'GBP', amount }, filename: mime === 'image/png' ? 'receipt.png' : 'receipt.pdf', mime,
    original: original.toString('base64') })
  const close = async () => {
    try { await app.close() } finally { await stub.close(); await db.$disconnect(); await receiptFiles.close() }
  }
  const stored = async (receiptId: string) => {
    const response = await app.inject(base + '/receipts/' + receiptId + '/original')
    assert.equal(response.statusCode, 200, response.body)
    return response.rawPayload
  }
  return { db, app, stub, actors, state, model, org, team, files: receiptFiles.files, storage: receiptFiles.storage,
    post, send, save, label, category, requestSuggestion, suggest, detail, classification, upload, stored, close }
}
