import assert from 'node:assert/strict'
import test from 'node:test'

import { loadConfig } from '@nessie/config'
import type { PrismaClient } from '@prisma/client'

import { buildFeedbackIssueBody, createFeedback } from '../src/services/feedback.js'

const FEEDBACK_ID = '00000000-0000-4000-8000-0000000000f1'
const owner = {
  organizationId: '00000000-0000-4000-8000-000000000001',
  teamId: '00000000-0000-4000-8000-000000000002',
  userId: '00000000-0000-4000-8000-000000000003',
}
const person = { displayName: 'Jana Nováková', email: 'jana@example.test' }

const fakePrisma = (writes: Record<string, unknown>[]) => {
  let row: Record<string, unknown> = { id: FEEDBACK_ID, createdAt: new Date('2026-12-26T10:00:00Z') }
  const write = ({ data }: { data: Record<string, unknown> }) => {
    writes.push(data)
    row = { ...row, ...data }
    return Promise.resolve(row)
  }
  return {
    user: { findUnique: async () => person },
    feedback: { create: write, update: write },
  } as unknown as PrismaClient
}

const config = loadConfig({ argv: [], env: { NESSIE_GITHUB_TOKEN: 'fixture-token' } })
const input = { title: 'The board is slow', body: '  It takes ten seconds to open.  ' }

/** The issue is the one request `createFeedback` makes; the test answers it in GitHub's place. */
const withGithub = async (status: number, run: (sent: string[]) => Promise<void>) => {
  const original = globalThis.fetch
  const sent: string[] = []
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    sent.push(String(init?.body))
    return new Response(JSON.stringify({ number: 7, html_url: 'https://github.com/o/r/issues/7' }), { status })
  }) as typeof fetch
  try {
    await run(sent)
  } finally {
    globalThis.fetch = original
  }
}

test('the public issue names the stored feedback and nothing about its sender', () => withGithub(201, async (sent) => {
  const writes: Record<string, unknown>[] = []
  const record = await createFeedback(fakePrisma(writes), config, owner, input)

  assert.equal(sent.length, 1)
  assert.deepEqual(JSON.parse(sent[0]!), {
    title: 'The board is slow',
    body: `It takes ten seconds to open.\n\n---\nNessie feedback ${FEEDBACK_ID}`,
  })
  for (const personal of [person.email, person.displayName, owner.organizationId, owner.userId, owner.teamId]) {
    assert.ok(!sent[0]!.includes(personal), personal)
  }
  assert.equal(record.status, 'submitted')
  assert.equal(record.githubIssueNumber, 7)
  assert.equal(writes[0]!.status, 'saved')
}))

test('feedback is kept as failed when GitHub refuses it', () => withGithub(500, async () => {
  const record = await createFeedback(fakePrisma([]), config, owner, input)
  assert.equal(record.id, FEEDBACK_ID)
  assert.equal(record.status, 'failed')
  assert.equal(record.githubIssueUrl, null)
}))

test('an attachment is named by its internal id only', () => {
  assert.equal(
    buildFeedbackIssueBody({ body: 'See the picture.', feedbackId: FEEDBACK_ID, attachmentId: 'attachment-1' }),
    `See the picture.\n\n---\nNessie feedback ${FEEDBACK_ID}\nNessie attachment attachment-1`,
  )
})
