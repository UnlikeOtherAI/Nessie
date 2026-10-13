import assert from 'node:assert/strict'
import test from 'node:test'
import { GmailClient } from '../src/client.js'

test('current Gmail placement excludes Spam, Trash and missing mail using no body or header read', async () => {
  let labels = ['INBOX']
  let status = 200
  const client = new GmailClient({ clientId: 'fixture', fetchImpl: async (url) => {
    const parsed = new URL(url)
    assert.equal(parsed.searchParams.get('format'), 'minimal')
    assert.equal(parsed.searchParams.get('fields'), 'id,labelIds')
    return { ok: status === 200, status, json: async () => ({ id: 'message', labelIds: labels }),
      text: async () => '' }
  } })
  assert.equal(await client.isMailAutomationEligible('synthetic-token', 'message'), true)
  for (const placement of [['SPAM'], ['INBOX', 'SPAM'], ['TRASH']]) {
    labels = placement
    assert.equal(await client.isMailAutomationEligible('synthetic-token', 'message'), false)
  }
  status = 404
  assert.equal(await client.isMailAutomationEligible('synthetic-token', 'message'), false)
})
