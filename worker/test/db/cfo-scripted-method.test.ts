import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMockRunInference, parseScenario } from '@nessie/mock-llm'
import { globalAgentHomeKey } from '@nessie/schemas'
import { captureRunAuthorityOrigin, parseAgentTodoSteps } from '@nessie/db'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { CFO_SLUG } from '@nessie/team-admin'
import { callXeroTool } from '@nessie/xero-connect'

import {
  ACCESS_TOKEN, ATTACHMENT_ID, BILL_ID, CONTACT_ID, TENANT_ID, createXeroDouble, routeOf,
} from '../../../packages/xero-connect/test/xero-double.js'
import { runAgenticLoop, type BudgetLimits } from '../../src/run/agentic-loop.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { createRunAttachmentLoader } from '../../src/run/first-party-attachments.js'
import { runGmailAttachmentSaveTool } from '../../src/run/pa-tools/gmail-organise-tools.js'
import { executeBuiltinTool } from '../../src/run/tools.js'
import { buildPdf } from '../pdf-fixture.js'
import { answerOf, seedSpreadsheetRun } from './spreadsheet-fixture.js'
import { runDatabaseTest } from './support.js'
import { seedGrantedGmailMailbox } from './support/gmail-mailbox-fixture.js'

// C4: scripted loop integration, not a full executor or a judgement of the CFO
// prompt. Card response/resumption is proved separately through the real API.
// Here the script receives that person's answer as an explicit next-turn input.
const budget: BudgetLimits = {
  maxCostCents: 1_000_000, maxIterations: 30, maxTokens: 1_000_000,
  maxToolCalls: 30, maxWallclockMs: 1_000_000, toolIdleLimitMs: 60_000,
}
const choice = {
  schemaVersion: 1, title: 'Account for the receipt',
  blocks: [{ type: 'choice', key: 'account', label: 'Which account?', mode: 'single',
    options: [{ value: '429', label: 'Tools and equipment' }, { value: '310', label: 'Cost of sales' }] }],
  actions: [{ key: 'ok', label: 'OK', style: 'primary', submits: true }],
}

runDatabaseTest('C4: scripted CFO method persists evidence, a draft and its register across conversations', async (t) => {
  const f = await seedSpreadsheetRun('cfo-method')
  const storage = join(tmpdir(), `nessie-cfo-method-${randomUUID()}`)
  process.env.NESSIE_STORAGE_PROVIDER = 'filesystem'
  process.env.NESSIE_STORAGE_LOCAL_PATH = storage
  t.after(async () => { await f.cleanup(); await rm(storage, { recursive: true, force: true }) })
  await f.prisma.channelMember.create({ data: { channelId: f.context.channel.id, userId: f.userId } })
  const dmKey = globalAgentHomeKey({ organizationId: f.organizationId, teamId: f.teamId,
    userId: f.userId, slug: CFO_SLUG })
  await f.prisma.agent.update({ where: { id: f.agentId }, data: { systemSlug: CFO_SLUG, systemManaged: true } })
  await f.prisma.channel.update({ where: { id: f.context.channel.id },
    data: { dmKey, systemChannelType: 'system_agent', type: 'dm', visibility: 'private' } })
  await f.prisma.knowledgeSpace.update({ where: { id: f.spaceId },
    data: { visibility: 'private', userId: f.userId, createdBy: f.userId } })
  const consumedSources = createConsumedSourceSink()
  const actorContext = await prepareLocalFixtureActor(f.prisma, {
    ...f.context.actorContext,
    actor: { actorId: f.userId, actorType: 'user' as const, roles: ['owner'] },
    actionContext: { ...f.context.actorContext.actionContext, effectiveUserId: f.userId },
  })
  await captureRunAuthorityOrigin(f.prisma, f.runId, actorContext)
  const runContext = {
    agent: { id: f.agentId, name: 'CFO fixture', agentKind: 'shared', systemManaged: true, systemSlug: CFO_SLUG,
      systemPrompt: null, parentAgentId: null, executionMode: 'inference', effort: 'medium',
      model: null, provider: null },
    boundAgentIds: [f.agentId],
    channel: { ...f.context.channel, owningTeamId: f.teamId, dmKey, systemChannelType: 'system_agent' },
    consumedSources,
    run: { id: f.runId, threadId: f.context.run.threadId, createdAt: new Date(), replyPlacement: null },
    task: { id: randomUUID() },
  } as RunContext
  const context = { ...f.context, actorContext, consumedSources, runContext,
    realtimeTransport: { ...f.context.realtimeTransport, publishWs: async () => undefined },
    channel: { ...f.context.channel, owningTeamId: f.teamId, systemChannelType: 'system_agent' as const } }
  const rulebook = answerOf<{ pageId: string }>(await executeBuiltinTool('sheet_create', {
    spaceId: f.spaceId, title: 'Finance rulebook',
    sheets: [{ name: 'Rules', rows: [['Currency', 'GBP'], ['Evidence', 'Required'], ['Unknown account', 'Ask']] }],
  }, context)).pageId
  const register = answerOf<{ pageId: string }>(await executeBuiltinTool('sheet_create', {
    spaceId: f.spaceId, title: 'Purchase register',
    sheets: [{ name: 'Purchases', rows: [['Source', 'Amount', 'Evidence', 'Xero bill', 'Status']] }],
  }, context)).pageId
  const receipt = buildPdf(['Receipt INV-1042', 'Makita drill GBP 42.00 including VAT GBP 7.00'])
  const mailbox = await seedGrantedGmailMailbox(f.prisma, {
    agentId: f.agentId, organizationId: f.organizationId, ownerUserId: f.userId, teamId: f.teamId,
  })
  let attachmentId = ''
  let todoId = ''
  let drafted = false
  let attached = false
  const xero = createXeroDouble((request) => {
    const { path } = routeOf(request)
    if (request.method === 'PUT' && path.endsWith('/Invoices')) {
      drafted = true
      const invoices = (request.json as { Invoices: Record<string, unknown>[] }).Invoices
      assert.equal(invoices[0]?.Status, 'DRAFT')
      assert.equal(invoices[0]?.Type, 'ACCPAY')
      return { json: { Invoices: [{ ...invoices[0], InvoiceID: BILL_ID }] } }
    }
    if (path.endsWith('/Attachments') && request.method === 'GET') {
      return { json: { Attachments: attached
        ? [{ FileName: 'receipt.pdf', ContentLength: receipt.length, AttachmentID: ATTACHMENT_ID }] : [] } }
    }
    if (path.includes('/Attachments/') && request.method === 'PUT') {
      assert.equal(drafted, true)
      assert.ok(request.body instanceof Uint8Array)
      assert.deepEqual(Buffer.from(request.body), Buffer.from(receipt))
      attached = true
      return { json: { Attachments: [{ FileName: 'receipt.pdf', AttachmentID: ATTACHMENT_ID }] } }
    }
    if (request.method === 'GET' && path.includes('/Invoices')) {
      return { json: { Invoices: drafted ? [{ InvoiceID: BILL_ID, Type: 'ACCPAY', Status: 'DRAFT' }] : [] } }
    }
    return undefined
  })
  const calls: string[] = []
  const execute = async (name: string, raw: Record<string, unknown>) => {
    calls.push(name)
    const args = JSON.parse(JSON.stringify(raw).replaceAll('__FILE__', attachmentId).replaceAll('__TODO__', todoId))
    if (name === 'gmail_attachment_save') {
      const result = await runGmailAttachmentSaveTool(context, args, {
        credentialFor: async () => ({ ...mailbox, credential: { accessToken: 'fixture' } }) as never,
        getGmailAttachment: async () => receipt,
        getGmailMessage: async () => ({ attachments: [{ attachmentId: 'mail-part', filename: 'receipt.pdf',
          mimeType: 'application/pdf', sizeBytes: receipt.length }], body: 'Receipt', cc: [], from: 'shop@example.test',
          messageId: 'mail-receipt', receivedAt: '2026-09-30T08:00:00Z', subject: 'Receipt',
          threadId: 'mail-thread', to: ['fixture@example.test'] }),
      })
      attachmentId = (await f.prisma.attachment.findFirstOrThrow({
        where: { organizationId: f.organizationId, filename: 'receipt.pdf' },
      })).id
      return { success: true, output: result.outputPreview, inputSummary: name }
    }
    if (name.startsWith('xero_')) {
      const result = await callXeroTool(name.slice(5), args, {
        accessToken: ACCESS_TOKEN, tenantId: TENANT_ID, http: xero.http,
        loadAttachment: createRunAttachmentLoader(f.prisma, {
          actorContext, organizationId: f.organizationId, channelId: context.channel.id, owningTeamId: f.teamId,
          consumedSources,
        }),
      })
      assert.equal(result.success, true, result.output)
      return { ...result, inputSummary: name }
    }
    const result = await executeBuiltinTool(name, args, { ...context, toolCallId: randomUUID() })
    assert.equal(result.success, true, `${name}: ${result.output}`)
    if (name === 'todo_start') todoId = answerOf<{ id: string }>(result).id
    return result
  }
  const turn = (toolName: string, args: Record<string, unknown>) => ({
    text: '', toolCalls: [{ toolName, toolCallId: randomUUID(), arguments: args }],
  })
  const run = async (turns: unknown[], text: string, threadId = context.run.threadId, checkPersistence = false) => {
    context.run.threadId = threadId
    runContext.run.threadId = threadId
    const inference = createMockRunInference(parseScenario({ name: 'cfo-method-fixture', turns,
      defaults: { latencyMs: 0, model: 'mock-model' } }))
    let persistenceObserved = false
    const result = await runAgenticLoop({
      budget, initialMessages: [{ role: 'user', content: text }], tools: [], executeTool: execute,
      runInference: async (messages, tools) => {
        const transcript = JSON.stringify(messages)
        if (checkPersistence && transcript.includes('Drafted')) {
          assert.ok(transcript.includes(BILL_ID), 'the register bill reaches the model')
          assert.ok(transcript.includes(attachmentId), 'the register evidence reaches the model')
          assert.ok(transcript.includes('429'), 'the saved account rule reaches the model')
          persistenceObserved = true
        }
        return inference(messages, tools)
      },
      callbacks: { onBudgetExhausted: async () => undefined, onIterationStart: async () => undefined,
        onTextDelta: async () => undefined, onToolCallEnd: async () => undefined,
        onToolCallStart: async () => undefined },
    })
    assert.equal(result.exhaustedBudget, null)
    if (checkPersistence) assert.equal(persistenceObserved, true, 'persisted reads must reach inference')
  }
  await run([
    turn('sheet_read_range', { pageId: rulebook, sheet: 'Rules', range: 'A1:B3' }),
    turn('todo_start', { title: 'Receipt reconciliation', steps: [{ key: 'draft', title: 'Draft receipts', instructions: 'Attach the evidence.' }] }),
    turn('gmail_attachment_save', { attachmentId: 'mail-part', messageId: 'mail-receipt' }),
    turn('attachment_read', { id: '__FILE__' }),
    turn('card_post', { card: choice, respondents: 'requester' }),
    { text: 'Waiting for the account choice.' },
  ], 'Reconcile this receipt.')
  assert.deepEqual(calls.slice(0, 5), ['sheet_read_range', 'todo_start', 'gmail_attachment_save', 'attachment_read', 'card_post'])
  const cards = await f.prisma.agentCard.findMany({ where: { agentId: f.agentId } })
  assert.equal(cards.length, 1, 'exactly one card for the one unknown')
  await run([
    turn('sheet_write_range', { pageId: rulebook, sheet: 'Rules', range: 'A4', rows: [['Drill account', '429']] }),
    turn('xero_bill_draft_create', { bills: [{ sourceKey: 'gmail:mail-receipt:mail-part', contactId: CONTACT_ID,
      date: '2026-09-30', reference: 'INV-1042', currency: 'GBP', amountsIncludeTax: true,
      lines: [{ description: 'Makita drill', unitAmount: 42, accountCode: '429' }] }] }),
    turn('xero_bill_attach', { billId: BILL_ID, attachmentId: '__FILE__' }),
    turn('sheet_write_range', { pageId: register, sheet: 'Purchases', range: 'A2',
      rows: [['gmail:mail-receipt:mail-part', 42, '__FILE__', BILL_ID, 'Drafted']] }),
    turn('todo_step_update', { todoId: '__TODO__', stepKey: 'draft', status: 'completed',
      progress: { done: 1, total: 1, failed: 0, unit: 'receipts' } }),
    { text: 'One receipt drafted with evidence. Nothing approved or paid.' },
  ], 'Card answer: account 429 — Tools and equipment.')
  assert.equal(attached, true)
  const todoRow = await f.prisma.agentTodo.findUniqueOrThrow({ where: { id: todoId }, select: { steps: true } })
  const counted = parseAgentTodoSteps(todoRow.steps).find((step) => step.key === 'draft')!
  assert.deepEqual(counted.progress, { done: 1, total: 1, failed: 0, unit: 'receipts' })
  assert.equal(counted.status, 'completed')
  const second = await f.prisma.thread.create({ data: { channelId: context.channel.id } })
  const writesBefore = xero.requests.filter((request) => request.method === 'PUT').length
  await run([
    turn('sheet_read_range', { pageId: rulebook, sheet: 'Rules', range: 'A1:B4' }),
    turn('sheet_read_range', { pageId: register, sheet: 'Purchases', range: 'A1:E2' }),
    { text: 'This receipt is already Drafted; no duplicate work.' },
  ], 'Reconcile the same receipt again.', second.id, true)
  assert.equal(xero.requests.filter((request) => request.method === 'PUT').length, writesBefore)
  assert.equal(await f.prisma.agentCard.count({ where: { agentId: f.agentId } }), 1)
  const saved = await f.prisma.attachment.findUniqueOrThrow({ where: { id: attachmentId } })
  assert.equal(saved.uploaderId, f.userId)
  const persisted = answerOf<{ rows: string[][] }>(await executeBuiltinTool('sheet_read_range', {
    pageId: register, sheet: 'Purchases', range: 'A2:E2',
  }, context))
  assert.equal(persisted.rows[0]?.[4], 'Drafted')
})
