import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { createToolExecutionRecorder, type RecordedToolResult } from '../loop-resume.js'
import { createToolEffectLedger } from './tool-effect-ledger.js'

test('recorder and durable ledger refuse collisions through both seams before and after restoration', async () => {
  const rows = new Map<string, Record<string, unknown>>()
  const prisma = { runToolEffect: {
    findUnique: async ({ where }: { where: { runId_toolCallId: { toolCallId: string } } }) =>
      rows.get(where.runId_toolCallId.toolCallId) ?? null,
    createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
      const row = data[0]!, id = String(row.toolCallId)
      if (rows.has(id)) return { count: 0 }
      rows.set(id, { ...row, result: null })
      return { count: 1 }
    },
    updateMany: async ({ where, data }: {
      where: { toolCallId: string; state: string }; data: Record<string, unknown>
    }) => {
      const row = rows.get(where.toolCallId)
      if (!row || row.state !== where.state) return { count: 0 }
      Object.assign(row, data)
      return { count: 1 }
    },
  } } as unknown as PrismaClient
  let executed = 0, prepared = 0
  const normalizeToolName = (name: string) => name.replace(/^functions\./, '')
  const executeTool = async () => {
    executed += 1
    return { inputSummary: 'sent', output: 'original receipt', success: true }
  }
  const ledger = createToolEffectLedger(prisma, {
    runId: 'run', normalizeToolName, isExternalDispatch: () => true,
  }, { executeTool, prepareTool: async () => {
    prepared += 1
    return { kind: 'execute', execute: executeTool }
  } })
  const makeRecorder = (restored?: Record<string, RecordedToolResult>) => createToolExecutionRecorder({
    ...ledger, normalizeToolName, onRecorded: async () => undefined, restored,
  })
  const original = makeRecorder()
  const args = { body: { text: 'Ahoj', priority: 1 }, recipients: ['person'] }
  await original.executeTool('functions.mail_send', args, 'call')
  const receipt = original.recorded()
  const durable = structuredClone(rows.get('call'))
  for (const recorder of [original, makeRecorder(receipt), makeRecorder()]) {
    for (const [name, arguments_] of [
      ['ticket_delete', args], ['mail_send', { ...args, recipients: ['someone-else'] }],
    ] as const) {
      const direct = await recorder.executeTool(name, arguments_, 'call')
      assert.equal(direct.success, false)
      assert.notEqual(direct.output, 'original receipt')
      const plan = await recorder.prepareTool!(name, arguments_, 'call')
      assert.equal(plan.kind, 'execute')
      if (plan.kind === 'execute') assert.equal((await plan.execute()).success, false)
    }
    const reordered = { recipients: ['person'], body: { priority: 1, text: 'Ahoj' } }
    assert.equal((await recorder.executeTool('mail_send', reordered, 'call')).output, 'original receipt')
    const plan = await recorder.prepareTool!('mail_send', reordered, 'call')
    if (plan.kind === 'execute') assert.equal((await plan.execute()).output, 'original receipt')
  }
  assert.equal(executed, 1)
  assert.equal(prepared, 0)
  assert.deepEqual(rows.get('call'), durable)
  assert.deepEqual(original.recorded(), receipt)
})

test('concurrent identical replay dispatches once; a checkpoint without identity cannot claim success', async () => {
  let executions = 0
  const executeTool = async () => {
    executions += 1
    return { inputSummary: '', output: 'done', success: true }
  }
  const recorder = createToolExecutionRecorder({ executeTool, onRecorded: async () => undefined })
  await Promise.all([recorder.executeTool('mail_send', {}, 'call'), recorder.executeTool('mail_send', {}, 'call')])
  assert.equal(executions, 1)
  const historical = createToolExecutionRecorder({ executeTool, onRecorded: async () => undefined,
    restored: { old: { inputSummary: '', output: 'old success', success: true, toolName: 'mail_send' } } })
  assert.equal((await historical.executeTool('mail_send', {}, 'old')).success, false)
  assert.equal(executions, 1)
})
