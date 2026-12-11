import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { link, readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export async function awaitWeeklyObserver(phase, fixture, evidence) {
  const directory = process.env.NESSIE_WEEKLY_OBSERVER_DIR
  if (!directory) return

  const sourceRevision = process.env.NESSIE_WEEKLY_PRODUCT_REVISION
  assert.match(sourceRevision ?? '', /^[0-9a-f]{40}$/)
  assert.match(phase, /^[A-Za-z0-9_-]{1,128}$/)
  const content = JSON.stringify({ phase, sourceRevision, fixture, evidence }) + '\n'
  const requestSha256 = createHash('sha256').update(content).digest('hex')
  const finalPath = join(directory, 'request-' + phase + '.json')
  const temporaryPath = join(directory, '.request-' + randomUUID())
  await writeFile(temporaryPath, content, { flag: 'wx' })
  try {
    // Publish a complete request, refuse reuse of a previously observed phase.
    await link(temporaryPath, finalPath)
  } finally {
    await unlink(temporaryPath)
  }

  const ackPath = join(directory, 'ack-' + phase + '.json')
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    let raw
    try {
      raw = await readFile(ackPath, 'utf8')
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      await delay(100)
      continue
    }
    const ack = JSON.parse(raw)
    assert.equal(ack.phase, phase)
    assert.equal(ack.requestSha256, requestSha256)
    assert.match(ack.snapshotSha256 ?? '', /^[0-9a-f]{64}$/)
    return
  }
  throw new Error('Independent weekly observer did not acknowledge ' + phase)
}
