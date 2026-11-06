import assert from 'node:assert/strict'
import test from 'node:test'
import { WhatsAppAddress, whatsappContactKey } from '../src/whatsapp-address.js'

test('phone and opaque username identities cannot collapse into each other', () => {
  for (const value of ['447700900123', '+447700900123']) {
    assert.deepEqual(whatsappContactKey(value, 'account'), { providerScope: '', senderKey: '+447700900123' })
  }
  for (const value of ['US.ABC447700900123', 'BR.ENT.ABC447700900123']) {
    assert.equal(WhatsAppAddress.safeParse(`whatsapp:${value}`).success, true)
    assert.deepEqual(whatsappContactKey(value, 'first'), { providerScope: 'first', senderKey: value })
    assert.notDeepEqual(whatsappContactKey(value, 'first'), whatsappContactKey(value, 'second'))
    assert.equal(whatsappContactKey(value, ''), null)
  }
})

test('malformed identifiers never become routable telephone numbers', () => {
  for (const value of ['hello447700900123', 'US.ABC-123', 'US.', 'US.' + 'a'.repeat(129),
    '+44 7700 900123', '+0447700900123', '447700900123\n', ' US.ABC123', 'US.ENT.ENT.ABC']) {
    assert.equal(whatsappContactKey(value, 'account'), null, value)
    assert.equal(WhatsAppAddress.safeParse(`whatsapp:${value}`).success, false, value)
  }
  assert.equal(WhatsAppAddress.safeParse('whatsapp:+447700900123').success, true)
})
