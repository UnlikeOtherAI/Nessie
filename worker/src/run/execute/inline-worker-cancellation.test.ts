import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { createToolExecutionRecorder } from '../loop-resume.js'
import { createToolEffectLedger } from './tool-effect-ledger.js'

for (const prepared of [false, true]) {
  test(`worker cancellation survives both persistence wrappers (${prepared ? 'prepared' : 'direct'})`, async () => {
    const controller = new AbortController()
    const signals: Array<AbortSignal | undefined> = []
    const execute = async (signal?: AbortSignal) => {
      signals.push(signal)
      return { inputSummary: 'delegate', output: 'complete', success: true }
    }
    const prisma = { runToolEffect: {
      findUnique: async () => null,
      createMany: async () => ({ count: 1 }),
      updateMany: async () => ({ count: 1 }),
    } } as unknown as PrismaClient
    const ledger = createToolEffectLedger(prisma, {
      isExternalDispatch: () => true, normalizeToolName: (name) => name, runId: 'run',
    }, {
      executeTool: (_name, _args, _id, signal) => execute(signal),
      prepareTool: async () => ({ kind: 'execute', execute }),
    })
    const recorder = createToolExecutionRecorder({ ...ledger, onRecorded: async () => undefined })
    if (prepared) {
      const call = await recorder.prepareTool!('delegate', {}, 'worker-1')
      assert.equal(call.kind, 'execute')
      if (call.kind === 'execute') await call.execute(controller.signal)
    } else {
      await recorder.executeTool('delegate', {}, 'worker-1', controller.signal)
    }
    assert.deepEqual(signals, [controller.signal])
    controller.abort()
    assert.equal(signals[0]?.aborted, true)
  })
}
