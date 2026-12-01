import { isDeepStrictEqual } from 'node:util'

// The provider accepted one message but the response was lost. While the grant is
// revoked the API rejects even an exact replay before it can look up that result.
export function createFirstEmail(marker, ids) {
  let access = 'off'
  let original = null
  let attempts = 0
  let refused = 0
  let mismatches = 0
  const control = action => {
    if (action === 'arm-first-email-' + marker && access === 'off') access = 'allowed'
    else if (action === 'restore-first-email-' + marker && access === 'revoked' && refused > 0) access = 'restored'
    else return false
    return true
  }
  const state = () => ({ attempts, refused, mismatches, originalKey: original?.idempotencyKey ?? null })
  const endpoints = data => ({ ...data, endpoints: data.endpoints.map(row => row.id === ids.endpoint
    ? { ...row, id: marker, address: 'proof-' + marker + '@example.invalid' } : row) })
  function post(body, json, error) {
    if (access === 'off') return error(403, 'FIXTURE_SEND_DISABLED', 'First email fixture is inactive')
    const expected = { endpointId: marker, to: 'proof@recipient.invalid', subject: 'Studio proof',
      body: 'Fixture first email ' + marker, attachmentIds: [], idempotencyKey: body?.idempotencyKey }
    if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(body?.idempotencyKey ?? '')
      || !isDeepStrictEqual(body, original ?? expected)) {
      mismatches++
      return error(409, 'SEND_KEY_REUSED', 'First email does not match this fixture and its original receipt')
    }
    attempts++
    if (access === 'allowed') {
      original = body
      access = 'revoked'
      return error(503, 'DELIVERY_UNKNOWN', 'Delivery is unconfirmed')
    }
    if (access === 'revoked') {
      refused++
      return error(404, 'NOT_FOUND', 'Email account not found')
    }
    return json({ existing: false, conversationId: ids.conversation, messageId: ids.reply, deliveryState: 'sent' })
  }
  return { active: () => access !== 'off', control, endpoints, post, state }
}
