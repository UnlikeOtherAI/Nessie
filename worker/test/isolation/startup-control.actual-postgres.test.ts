import assert from 'node:assert/strict'
import test from 'node:test'

import { TeamScopeError } from '@nessie/db'
import { createWorkerControlServices } from '@nessie/runtime'
import { startupControlFixture } from '../helpers/startup-control-fixture.js'

/** The actual fixed AUTH308 action, never a completion fake or an environment-only check. */
test('worker startup control validates each original boot and exact deployment configuration', async (t) => {
  const previous = { mode: process.env.NESSIE_MODE, appKey: process.env.DEEPSIGNAL_MCP_APP_KEY }
  const configuration = (mode: string, appKey: string | undefined) => {
    process.env.NESSIE_MODE = mode
    if (appKey === undefined) delete process.env.DEEPSIGNAL_MCP_APP_KEY
    else process.env.DEEPSIGNAL_MCP_APP_KEY = appKey
  }
  const f = await startupControlFixture()
  try {
    for (const key of [undefined, '']) {
      await t.test(`local ${key === undefined ? 'absent' : 'empty'} key runs the real fixed action on both boots`, async () => {
        configuration('local', key)
        for (let index = 0; index < 2; index += 1) {
          const runtime = await f.createDispatch()
          const services = createWorkerControlServices(runtime)
          let completed = false
          await runtime.runControlTick('deepsignal_key_separation', async () => {
            await services.deepSignalKeySeparation()
            completed = true
          })
          assert.equal(completed, true, 'A shared cadence cannot skip a second boot configuration check.')
          await assert.rejects(services.deepSignalKeySeparation(), TeamScopeError)
        }
      })
    }
    for (const mode of ['hosted', 'selfHosted']) {
      await t.test(`${mode} cannot use the local disabled action`, async () => {
        for (const key of [undefined, '']) {
          configuration(mode, key)
          const runtime = await f.createDispatch()
          const services = createWorkerControlServices(runtime)
          let completed = false
          await assert.rejects(runtime.runControlTick('deepsignal_key_separation', async () => {
            await services.deepSignalKeySeparation()
            completed = true
          }), TeamScopeError)
          assert.equal(completed, false)
        }
      })
    }
    await t.test('whitespace bytes cannot become an absent or normalized deployment credential', async () => {
      for (const key of [' ', '\t', ' padded-provider-key']) {
        configuration('local', key)
        const runtime = await f.createDispatch()
        const services = createWorkerControlServices(runtime)
        await assert.rejects(runtime.runControlTick('deepsignal_key_separation',
          services.deepSignalKeySeparation), TeamScopeError)
      }
    })
    await t.test('copied runtime and a retired boot cannot adopt a fresh configuration tick', async () => {
      configuration('local', undefined)
      const first = await f.createDispatch(), second = await f.createDispatch()
      assert.throws(() => createWorkerControlServices({ ...first }), TeamScopeError)
      const original = createWorkerControlServices(first)
      await first.close()
      await assert.rejects(second.runControlTick('deepsignal_key_separation',
        original.deepSignalKeySeparation), TeamScopeError)
    })
  } finally {
    try { await f.close() } finally {
      if (previous.mode === undefined) delete process.env.NESSIE_MODE
      else process.env.NESSIE_MODE = previous.mode
      if (previous.appKey === undefined) delete process.env.DEEPSIGNAL_MCP_APP_KEY
      else process.env.DEEPSIGNAL_MCP_APP_KEY = previous.appKey
    }
  }
})
