import assert from 'node:assert/strict'
import test from 'node:test'
import { AgentCardSpecSchema, SseEventSchema, type StreamCardPreviewEvent } from '@nessie/schemas'
import { cardPreviewDisplay, createCardPreviewRecorder } from './card-preview.js'

const runId = '00000000-0000-4000-8000-000000000001'
const spec = AgentCardSpecSchema.parse({
  schemaVersion: 1, title: 'Review the estimate', subtitle: 'Three suppliers responded.',
  blocks: [{ type: 'input', input: 'text', key: 'note', label: 'Notes', default: 'private draft' }],
  actions: [{ key: 'approve', label: 'Approve', style: 'primary', submits: true }],
})

const fixture = () => {
  const frames: StreamCardPreviewEvent[] = []
  let restricted = false
  const recorder = createCardPreviewRecorder({
    runId, isRestricted: () => restricted,
    publish: async (event) => {
      SseEventSchema.parse({ event: 'stream.thinking.tool', data: { ...event, content: '' } })
      frames.push(event)
    },
  })
  return { frames, recorder, restrict: () => { restricted = true } }
}

test('the first provider fragment opens one skeleton, then validated copy updates the same card', async () => {
  const { frames, recorder } = fixture()
  await recorder.start('provider-id')
  await recorder.start('provider-id')
  assert.deepEqual(frames.map((e) => e.preview), [{ phase: 'preparing' }])
  const card = await recorder.claim('provider-id')
  assert.ok(card)
  await card.display(spec)
  assert.deepEqual(frames[1]?.preview, { phase: 'display', title: spec.title, detail: spec.subtitle })
  await card.close()
  assert.equal(frames.at(-1)?.preview.phase, 'closed')
  assert.ok(frames.every((e) => e.cardId === card.cardId))
  assert.doesNotMatch(JSON.stringify(frames), /private draft|approve|provider-id|actions/i)
  assert.equal(SseEventSchema.safeParse({ event: 'stream.thinking.tool', data: {
    ...frames[1], content: '', preview: { ...frames[1]!.preview, actions: [] },
  } }).success, false)
})

test('superseded attempts, restricted rooms and reused provider ids cannot reopen another card', async () => {
  const { frames, recorder, restrict } = fixture()
  await recorder.start('same')
  await recorder.reset()
  const first = await recorder.claim('same')
  const second = await recorder.claim('same')
  assert.ok(first && second)
  assert.notEqual(first.cardId, second.cardId)
  assert.equal(frames[1]?.preview.phase, 'closed')
  restrict()
  await first.display(spec)
  await first.close()
  await second.close()
  assert.equal(await recorder.claim('withheld'), undefined)
  assert.ok(frames.every((e) => e.preview.phase !== 'display'))
})

test('interrupting a claimed call closes its preview even while post validation is blocked', async () => {
  const { recorder, frames } = fixture()
  const stop = new AbortController()
  const card = await recorder.claim('blocked', stop.signal)
  assert.ok(card)
  stop.abort()
  await card.display(spec)
  await card.close()
  assert.deepEqual(frames.map((frame) => frame.preview.phase), ['preparing', 'closed'])
})

test('secret fields, credential-looking text and links stay out of the preview', () => {
  assert.equal(cardPreviewDisplay({ ...spec, title: 'password=hunter2hunter2hunter2' }), undefined)
  const secret = AgentCardSpecSchema.parse({ ...spec, blocks: [{
    type: 'secret', key: 'token', label: 'Token', destination: { kind: 'vault_secret', name: 'TOKEN' },
  }] })
  assert.equal(cardPreviewDisplay(secret), undefined)
  assert.equal(cardPreviewDisplay({ ...spec, title: 'Open https://example.org' }), undefined)
  assert.deepEqual(cardPreviewDisplay({ ...spec, subtitle: '[link](https://example.org)' }),
    { phase: 'display', title: spec.title })
})
