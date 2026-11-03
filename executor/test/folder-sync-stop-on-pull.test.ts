import assert from 'node:assert/strict'
import test from 'node:test'

import { EXECUTOR_FOLDER_SYNC_ERROR_CODES as CODES } from '@nessie/schemas'

import { ExecutorApiError } from '../src/api-client.js'
import { createSyncHarness } from './support/folder-sync-harness.js'

/**
 * Found by the real-stack rehearsal: Turn off in Nessie reached a live
 * daemon as a 409 DISABLED on its next pull, not on the handshake. The engine
 * treated it as a failure — "folder sync failed: Sync was turned off in
 * Nessie." every backoff — and the console kept showing the old state.
 */
for (const [code, state] of [[CODES.DISABLED, 'off'], [CODES.REAUTHORIZE, 'needs_reauthorization']] as const) {
  test(`a pull refused with ${code} stops the pass and the console says ${state}`, async (t) => {
    let refuse = false
    const refusal = () => new ExecutorApiError('Stopped in Nessie.', { code, status: 409 })
    const h = await createSyncHarness({
      wrap: (transport) => ({
        ...transport,
        changes: (...args) => (refuse ? Promise.reject(refusal()) : transport.changes(...args)),
        snapshot: (...args) => (refuse ? Promise.reject(refusal()) : transport.snapshot(...args)),
        report: (...args) => (refuse ? Promise.reject(refusal()) : transport.report(...args)),
      }),
    })
    t.after(h.cleanup)
    h.server.actor.create({ spaceId: h.space.id, parentPageId: null, kind: 'file', title: 'a.txt', content: 'a' })
    await h.enable()
    await h.settle()
    refuse = true
    await h.pass({ scope: null })
    assert.equal((await h.state()).state, state)
    assert.equal(await h.read('Projects/a.txt'), 'a', 'files stay in place')
  })
}
