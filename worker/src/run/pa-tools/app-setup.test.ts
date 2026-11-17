import assert from 'node:assert/strict'
import test from 'node:test'

import { AppConnectRequestToolOutputSchema } from '@nessie/schemas'

import { appConnectOffer, SUPERSEDABLE_APP_CONNECTION_REQUEST_STATUSES } from './app-setup.js'

test('a later offer cannot supersede an OAuth or App Management decision in progress', () => {
  assert.deepEqual(SUPERSEDABLE_APP_CONNECTION_REQUEST_STATUSES, [
    'offered',
    'needs_secret',
    'needs_client',
    'selecting_resources',
    'awaiting_scope_upgrade',
  ])
})

test('an offer that includes a built-in app never parks the run and says why', () => {
  const offer = appConnectOffer(true, true)
  assert.equal(offer.wait, false)
  assert.equal(offer.note, 'This app connects on its own page in Nessie, so the run did not pause. '
    + 'Tell the person you will carry on when they say it is connected.')
  assert.deepEqual(appConnectOffer(undefined, true), offer)
  // The note travels on the tool result the agent reads.
  assert.deepEqual(AppConnectRequestToolOutputSchema.parse({ status: 'offered', note: offer.note }),
    { status: 'offered', note: offer.note })
})

test('an offer of connector apps waits only when asked, and adds no note', () => {
  assert.deepEqual(appConnectOffer(true, false), { wait: true })
  assert.deepEqual(appConnectOffer(false, false), { wait: false })
  assert.deepEqual(appConnectOffer(undefined, false), { wait: false })
})
