import assert from 'node:assert/strict'
import test from 'node:test'

import { createExecutorBrowserControl } from './executor-browser-control.js'
import { ExecutorUnknownOutcomeError } from './executor-command-timing.js'
import type { ExecutorToolset } from './executor-toolset.js'

const request = (method: string, params: Record<string, unknown> = {}, tabId?: string) => ({
  request: { version: 1, method, params, ...(tabId ? { tabId } : {}) },
})
const tabId = 'session_admitted-session'
const create = (dispatch: ExecutorToolset['dispatch'], allowedNames = new Set([
  'executor_browser_open', 'executor_browser_observe', 'executor_browser_act',
])) => createExecutorBrowserControl({ sessionId: 'admitted-session', allowedNames, dispatch })
const outputOf = (output: string) => JSON.parse(output) as { ok: boolean;
  value: { methods?: string[]; elements?: Array<{ ref: string }> }; error?: { code: string } }

test('common executor operations call one signed command with the original provider id and deadline', async () => {
  const calls: unknown[][] = []
  const controller = create(async (...args) => {
    calls.push(args)
    const document = args[0] === 'executor_browser_observe' ? {
      success: true, snapshotVersion: 1, accessibilityTree: [{ nodeId: 7, role: 'textbox', name: 'Comment', value: 'secret' }],
      targets: [{ url: 'https://example.test', title: 'Page' }],
    } : { success: true, status: 'acted' }
    return { inputSummary: '', output: JSON.stringify(document), success: true, toolCallRecordId: 'durable-row' }
  })
  const expiresBy = new Date(Date.now() + 10_000)
  const signal = new AbortController().signal
  const snapshot = await controller.execute(request('tab.snapshot', {}, tabId), 'provider-snapshot', { expiresBy, signal })
  const ref = outputOf(snapshot.output).value.elements![0]!.ref
  assert.equal(snapshot.toolCallRecordId, 'durable-row')
  assert.ok(!snapshot.output.includes('secret'))
  await controller.execute(request('tab.type', { ref, text: 'čau 字' }, tabId), 'provider-action', { expiresBy, signal })
  assert.deepEqual(calls.map((call) => call.slice(0, 3)), [
    ['executor_browser_observe', { includeScreenshot: false }, 'provider-snapshot'],
    ['executor_browser_act', { action: 'type', nodeId: 7, text: 'čau 字' }, 'provider-action'],
  ])
  assert.deepEqual(calls[1]![3], { expiresBy, signal })
  const stale = await controller.execute(request('tab.click', { ref }, tabId), 'stale')
  assert.equal(outputOf(stale.output).error?.code, 'STALE_REF')
  const foreign = await controller.execute(request('tab.snapshot', {}, 'foreign-tab'), 'foreign')
  assert.equal(outputOf(foreign.output).error?.code, 'TAB_NOT_FOUND')
  assert.equal(calls.length, 2, 'preflight refusals dispatch nothing')
})

test('capabilities include only admitted operations; unsupported locators and blank open dispatch nothing', async () => {
  let calls = 0
  const controller = create(async () => { calls++; throw new Error('not reached') }, new Set(['executor_browser_observe']))
  const capabilities = await controller.execute(request('capabilities'), 'caps')
  assert.deepEqual(outputOf(capabilities.output).value.methods, ['capabilities', 'documentation', 'tabs.list', 'tab.snapshot', 'tab.screenshot'])
  assert.equal(outputOf((await controller.execute(request('tab.goto', { url: 'https://example.test' }, tabId), 'goto')).output)
    .error?.code, 'UNSUPPORTED')
  const all = create(async () => { calls++; throw new Error('not reached') })
  assert.equal(outputOf((await all.execute(request('tabs.new'), 'blank')).output).error?.code, 'INVALID_ARGUMENTS')
  assert.equal(calls, 0)
})

test('executor unknown outcomes retain the fatal fence and durable row, with no automatic replay', async () => {
  for (const code of [null, 'EXECUTOR_COMMAND_UNKNOWN_OUTCOME', 'EXECUTOR_RESULT_REFUSED']) {
    let commands = 0
    const controller = create(async () => {
      commands++
      if (!code) throw new ExecutorUnknownOutcomeError('durable-unknown')
      return { inputSummary: '', output: JSON.stringify({ success: false, code }), success: false,
        toolCallRecordId: 'durable-unknown' }
    })
    await assert.rejects(controller.execute(request('tab.goto', { url: 'https://example.test' }, tabId), 'provider-id'),
      (error: unknown) => error instanceof ExecutorUnknownOutcomeError && error.toolCallRecordId === 'durable-unknown')
    assert.equal(commands, 1)
  }
})


test('common screenshots issue one signed observe and reject unsupported screenshot options before dispatch', async () => {
  const calls: unknown[] = []
  const controller = createExecutorBrowserControl({ sessionId: 'signed-browser',
    allowedNames: new Set(['executor_browser_observe']),
    dispatch: async (...args) => {
      calls.push(args)
      return { inputSummary: '', success: true, toolCallRecordId: 'image-row',
        output: JSON.stringify({ screenshot: { mime: 'image/webp', dataBase64: 'aW1hZ2U=' } }) }
    },
  })
  const tab = 'session_signed-browser'
  const shot = await controller.execute(request('tab.screenshot', {}, tab), 'image-call')
  assert.equal(shot.success, true)
  assert.deepEqual(outputOf(shot.output).value, { type: 'image', mimeType: 'image/webp', data: 'aW1hZ2U=' })
  assert.deepEqual(calls, [['executor_browser_observe', { includeScreenshot: true }, 'image-call', undefined]])
  const refused = await controller.execute(request('tab.screenshot', { format: 'png' }, tab), 'unsupported')
  assert.equal(refused.success, false)
  assert.equal(calls.length, 1)
})

test('older guest snapshots refuse with an upgrade code while tab metadata remains usable', async () => {
  let calls = 0
  const controller = create(async () => {
    calls++
    return { inputSummary: '', success: true, output: JSON.stringify({ success: true,
      accessibilityTree: [{ nodeId: 7, role: 'StaticText', name: 'existing-editable-private-text' }],
      targets: [{ url: 'https://example.test', title: 'Page' }],
    }) }
  })
  const tabs = await controller.execute(request('tabs.list'), 'list')
  assert.equal(outputOf(tabs.output).ok, true)
  const snapshot = await controller.execute(request('tab.snapshot', {}, tabId), 'snapshot')
  assert.equal(outputOf(snapshot.output).error?.code, 'GUEST_UPGRADE_REQUIRED')
  assert.ok(!snapshot.output.includes('existing-editable-private-text'))
  assert.equal(calls, 2)
})
