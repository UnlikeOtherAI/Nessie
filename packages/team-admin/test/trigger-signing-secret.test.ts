import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'
import { sealSecret, verifyHmacSignature } from '@nessie/runtime'
import { openTriggerSigningSecret, rotateTriggerSigningSecrets, sealTriggerSigningSecret }
  from '../src/trigger-signing-secret.js'

const oldRing = { activeVersion: 'old', keys: { old: 'old-encryption-root-for-tests' } }
const ring = { activeVersion: 'new', keys: { ...oldRing.keys, new: 'new-encryption-root-for-tests' } }

test('trigger credentials are encrypted, purpose bound, retained-key readable and usable for HMAC', () => {
  const plaintext = 'sentry-client-secret'
  const ciphertext = sealTriggerSigningSecret(plaintext, oldRing)
  assert.ok(!ciphertext.includes(plaintext))
  assert.equal(openTriggerSigningSecret(ciphertext, ring), plaintext)
  assert.throws(() => openTriggerSigningSecret(sealSecret(ring, plaintext, 'board-source.webhook'), ring))
  assert.throws(() => openTriggerSigningSecret(ciphertext, { activeVersion: 'new', keys: { new: ring.keys.new } }))
  const payload = Buffer.from('{ "event": "test" }')
  const signature = createHmac('sha256', plaintext).update(payload).digest('hex')
  const secret = openTriggerSigningSecret(ciphertext, ring)
  assert.equal(verifyHmacSignature({ encoding: 'hex', payload, signature, secret }), true)
  assert.equal(verifyHmacSignature({ encoding: 'hex', payload, signature: '0'.repeat(64), secret }), false)
})

test('migration clears plaintext and rotation cannot overwrite a concurrent replacement', async () => {
  const rows = [
    { id: 'a', signingSecret: 'legacy-secret' as string | null, signingSecretCiphertext: null as string | null },
    { id: 'b', signingSecret: null, signingSecretCiphertext: sealTriggerSigningSecret('old-secret', oldRing) },
  ]
  const prisma = { agentTrigger: {
    findMany: async ({ where }: { where: { id?: { gt: string } } }) =>
      rows.filter(row => row.id > (where.id?.gt ?? '')).map(row => ({ ...row })),
    updateMany: async ({ where, data }: { where: typeof rows[number]; data: Partial<typeof rows[number]> }) => {
      const row = rows.find(entry => entry.id === where.id)!
      if (row.id === 'b') row.signingSecretCiphertext = sealTriggerSigningSecret('replacement-secret', ring)
      if (row.signingSecret !== where.signingSecret || row.signingSecretCiphertext !== where.signingSecretCiphertext) {
        return { count: 0 }
      }
      Object.assign(row, data)
      return { count: 1 }
    },
  } } as unknown as Parameters<typeof rotateTriggerSigningSecrets>[0]
  assert.deepEqual(await rotateTriggerSigningSecrets(prisma, ring), { rotated: 1, conflicts: 1 })
  assert.equal(rows[0]!.signingSecret, null)
  assert.equal(openTriggerSigningSecret(rows[0]!.signingSecretCiphertext!, ring), 'legacy-secret')
  assert.equal(openTriggerSigningSecret(rows[1]!.signingSecretCiphertext!, ring), 'replacement-secret')
  assert.doesNotMatch(JSON.stringify(rows), /legacy-secret|old-secret|replacement-secret/)
})
