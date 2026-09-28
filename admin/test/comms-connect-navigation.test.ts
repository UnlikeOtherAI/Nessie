import assert from 'node:assert/strict'
import { test } from 'node:test'

import { routeBackLabelKey } from '../src/navigation/route-back-labels'
import { SURFACES, matchSurface } from '../src/navigation/surfaces'

test('the connect flow is its own screen, not a channel whose id is "connect"', () => {
  const connect = matchSurface('/comms/accounts/connect')?.surface
  assert.equal(connect?.type, 'flow')
  assert.equal(connect?.section, 'comms')
  assert.equal(connect?.depth, 2)
  assert.deepEqual(connect?.intent?.state, ['session'])
  assert.deepEqual(connect?.parentOf?.([] as unknown as RegExpMatchArray), {
    label: 'Back to Channels', pathname: '/comms/accounts',
  })
  const channel = matchSurface('/comms/accounts/11111111-1111-4111-8111-111111111111')?.surface
  assert.equal(channel?.type, 'detail')
  assert.notEqual(channel, connect)
})

test('every Clients screen’s Back label has a translation', () => {
  const clients = SURFACES.filter((surface) => surface.section === 'comms' && surface.parentOf)
  assert.ok(clients.length > 5)
  for (const surface of clients) {
    const match = ['/comms/x/y/z', 'x', 'y', 'z'] as unknown as RegExpMatchArray
    const parent = surface.parentOf?.(match)
    if (!parent) continue
    assert.ok(routeBackLabelKey(parent.label), `missing route-parent translation for ${parent.label}`)
  }
})
