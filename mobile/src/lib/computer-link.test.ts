import assert from 'node:assert/strict'
import test from 'node:test'
import { normaliseFingerprint, parsePairingLink, shortFingerprint, validManualCode } from './computer-link'

const fp = 'ab'.repeat(32)
const link = (query: string) => `nessie-dictation://pair?${query}`
const valid = `v=1&host=192.168.1.20&port=47321&id=mac-7f3a&fp=${fp}&code=K9x-2_q`

test('a complete v1 pairing code parses', () => {
  assert.deepEqual(parsePairingLink(link(valid)),
    { host: '192.168.1.20', port: 47321, id: 'mac-7f3a', fingerprint: fp, code: 'K9x-2_q' })
  assert.equal(parsePairingLink(link(valid.replace('192.168.1.20', 'studio.local')))?.host, 'studio.local')
  assert.equal(parsePairingLink(link(valid.replace(`fp=${fp}`, `fp=${'AB:'.repeat(31)}AB`)))?.fingerprint, fp)
  assert.equal(parsePairingLink(link(valid.replace('code=K9x-2_q', 'code=a%2Fb')))?.code, 'a/b')
})

test('anything outside the contract is refused rather than guessed', () => {
  for (const value of [
    'https://nessie.works/pair?' + valid,
    'nessie-dictation://dictation?' + valid,
    link(valid.replace('v=1', 'v=2')),
    link(valid.replace('&code=K9x-2_q', '')),
    link(valid + '&code=other'),
    link(valid.replace('47321', '0')),
    link(valid.replace('47321', '65536')),
    link(valid.replace('47321', '4e3')),
    link(valid.replace('192.168.1.20', '192.168.1.256')),
    link(valid.replace('192.168.1.20', 'bad host')),
    link(valid.replace(`fp=${fp}`, 'fp=abcd')),
    link(valid.replace('id=mac-7f3a', 'id=')),
    link(valid.replace('code=K9x-2_q', 'code=%E0%A4%A')),
    link(valid.replace('code=K9x-2_q', 'code=two words')),
  ]) assert.equal(parsePairingLink(value), null, value)
})

test('manual codes are six digits and fingerprints compare in short groups', () => {
  assert.ok(validManualCode('048213'))
  for (const value of ['48213', '0482133', '04821a', ' 048213']) assert.equal(validManualCode(value), false, value)
  assert.equal(shortFingerprint('0123456789abcdef'.repeat(4)), '0123 4567 89AB CDEF')
  assert.equal(normaliseFingerprint('xyz'), null)
})
