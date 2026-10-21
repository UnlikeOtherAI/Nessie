import assert from 'node:assert/strict'
import test from 'node:test'
import { SiteAgentActionSchema, SiteAgentChatInputSchema } from '../site-agent-chat.js'

const id = '82bef2fb-6ce3-425b-8f97-27ad14803ce6'
const page = {
  instanceId: id, epoch: id, routeTemplate: '/', title: 'Fixture', text: 'Current page',
  tools: [{ name: 'page_screenshot', description: 'Capture viewport',
    inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false } }],
  capabilityFingerprint: 'a'.repeat(64), capabilityStatus: 'ready', capabilities: [],
}

test('page_screenshot is a closed page action and chat accepts only screenshot metadata', () => {
  assert.deepEqual(SiteAgentActionSchema.parse({ name: 'page_screenshot', arguments: {} }),
    { name: 'page_screenshot', arguments: {} })
  assert.equal(SiteAgentActionSchema.safeParse({ name: 'page_screenshot', arguments: { selector: 'body' } }).success, false)
  const request = { page, messages: [{ role: 'user', content: 'Take a screenshot.' }],
    result: { name: 'page_screenshot', status: 'observed', value: {
      mime: 'image/jpeg', width: 1280, height: 900, pixelsAvailableToAssistant: false, shownInChat: true,
    } } }
  assert.equal(SiteAgentChatInputSchema.safeParse(request).success, true)
  assert.equal(SiteAgentChatInputSchema.safeParse({ ...request, result: { ...request.result,
    value: { ...request.result.value, dataUrl: 'data:image/jpeg;base64,PRIVATE_IMAGE_BYTES' } } }).success, false)
  assert.equal(SiteAgentChatInputSchema.safeParse({ ...request, result: {
    name: 'page_screenshot', status: 'failed', value: { dataUrl: 'data:image/jpeg;base64,PRIVATE_IMAGE_BYTES' },
  } }).success, false, 'failed screenshot results may not carry unvalidated image bytes')
  assert.equal(SiteAgentChatInputSchema.safeParse({ ...request, result: {
    name: 'page_screenshot', status: 'failed', error: 'data:image/jpeg;base64,PRIVATE_IMAGE_BYTES',
  } }).success, false, 'screenshot errors are closed codes, never a byte channel')
})
