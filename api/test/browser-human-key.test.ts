import assert from 'node:assert/strict'
import test from 'node:test'

import type { CdpClient } from '@nessie/browser-cloud'

import { dispatchHumanBrowserInput } from '../src/routes/browser-cloud-live-session.js'

const recordingCdp = () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const cdp = {
    call: async (method: string, params?: Record<string, unknown>) => {
      calls.push({ method, params })
      return {}
    },
  } as unknown as CdpClient
  return { calls, cdp }
}

test('a person’s Enter goes down with its text, so the page’s form submits', async () => {
  const { calls, cdp } = recordingCdp()

  await dispatchHumanBrowserInput(cdp, { type: 'key', key: 'Enter' })

  assert.deepEqual(calls, [
    { method: 'Input.dispatchKeyEvent',
      params: { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' } },
    { method: 'Input.dispatchKeyEvent',
      params: { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 } },
  ])
})

test('a person’s key that types nothing stays a raw key down', async () => {
  const { calls, cdp } = recordingCdp()

  await dispatchHumanBrowserInput(cdp, { type: 'key', key: 'Escape' })

  assert.equal(calls[0]?.params?.type, 'rawKeyDown')
  assert.equal(calls[0]?.params?.text, undefined)
})
