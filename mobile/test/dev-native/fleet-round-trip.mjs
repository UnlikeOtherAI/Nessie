import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createCipheriv, createDecipheriv, createECDH, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { gzipSync } from 'node:zlib'

// Match the controller's Node wire implementation independently of Swift.
export async function checkFleetExchange(executable) {
  const server = createECDH('prime256v1')
  const publicKey = server.generateKeys().toString('base64url')
  const child = spawn(executable, [publicKey], { stdio: ['pipe', 'pipe', 'inherit'], timeout: 15_000 })
  const exit = once(child, 'exit')
  const reader = createInterface({ input: child.stdout })
  try {
    const envelope = JSON.parse((await reader[Symbol.asyncIterator]().next()).value)
    assert.equal(envelope.publicKey, publicKey)
    assert.equal(envelope.executorId, 'fixture')
    assert.equal('token' in envelope || 'path' in envelope, false)
    const key = server.computeSecret(Buffer.from(envelope.clientKey, 'base64url'))
    const context = [envelope.id, envelope.expiresAt, envelope.fleetId, publicKey].join('|')
    const bytes = Buffer.from(envelope.payload, 'base64url')
    const request = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
    request.setAAD(Buffer.from('request|' + context))
    request.setAuthTag(bytes.subarray(-16))
    const body = Buffer.concat([request.update(bytes.subarray(12, -16)), request.final()])
    assert.deepEqual(JSON.parse(body), { method: 'GET', path: '/whoami', token: 'demo' })
    const iv = randomBytes(12)
    const response = createCipheriv('aes-256-gcm', key, iv)
    response.setAAD(Buffer.from('response|' + context))
    const text = JSON.stringify({ name: 'Studio', fleet_id: envelope.fleetId })
    const part = response.update(gzipSync(JSON.stringify({ status: 200, text })))
    const payload = Buffer.concat([iv, part, response.final(), response.getAuthTag()]).toString('base64url')
    child.stdin.end(JSON.stringify({ id: envelope.id, payload }) + '\n')
    assert.equal((await exit)[0], 0)
    console.log('Swift and Node Builderella exchange passed')
  } finally {
    reader.close()
    child.stdin.end()
  }
}
