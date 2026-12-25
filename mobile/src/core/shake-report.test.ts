import assert from 'node:assert/strict'
import test from 'node:test'
import { reportsAt, shakeReporter, type ShakeHost } from './navigation/shake-report'

const setUp = (over: Partial<ShakeHost> = {}) => {
  const did: string[] = []
  const report = shakeReporter({
    session: () => 'one',
    photograph: session => {
      did.push(`photograph ${session}`)
      return Promise.resolve(true)
    },
    open: address => { did.push(`open ${address}`) },
    failed: () => { did.push('failed') },
    ...over,
  })
  return { did, report }
}

test('a shake photographs the screen and then opens Feedback', async () => {
  const { did, report } = setUp()
  await report()
  assert.deepEqual(did, ['photograph one', 'open /feedback'])
})

test('nothing is photographed while nobody is signed in', async () => {
  const { did, report } = setUp({ session: () => null })
  await report()
  assert.deepEqual(did, [])
})

test('Feedback stays closed when the screen may not be photographed, or that failed', async () => {
  const refused = setUp({ photograph: () => Promise.resolve(false) })
  await refused.report()
  assert.deepEqual(refused.did, [])
  const broken = setUp({ photograph: () => Promise.reject(new Error('no picture')) })
  await broken.report()
  assert.deepEqual(broken.did, ['failed'])
})

test('the picture of one session never opens Feedback in the next', async () => {
  let session = 'one'
  const { did, report } = setUp({
    session: () => session,
    photograph: () => {
      session = 'two'
      return Promise.resolve(true)
    },
  })
  await report()
  assert.deepEqual(did, [])
})

test('shaking on while the picture is taken opens Feedback once, and later again', async () => {
  const { did, report } = setUp()
  await Promise.all([report(), report()])
  assert.deepEqual(did, ['photograph one', 'open /feedback'])
  await report()
  assert.equal(did.length, 4)
})

test('Feedback itself and an empty screen are not reported about', () => {
  assert.equal(reportsAt('/channels/one'), true)
  assert.equal(reportsAt('/feedback'), false)
  assert.equal(reportsAt('/feedback?from=help'), false)
  assert.equal(reportsAt(null), false)
})
