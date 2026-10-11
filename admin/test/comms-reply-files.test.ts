import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { ApiClientError } from '@nessie/client-core'
import type { CommsLatestMessage } from '@nessie/schemas'
import type { TFunction } from 'i18next'

import { providerSendsFiles } from '../src/components/features/comms/reply-files.js'
import { latestMessagePreview } from '../src/components/features/comms/latest-preview.js'
import {
  beginReply,
  emptyReplyDraft,
  replyRequest,
  resetRejectedReply,
  retryFailedReply,
  settleReply,
} from '../src/components/features/comms/reply-draft-state.js'
import { classifyReplyFailure } from '../src/components/features/comms/reply-failure.js'

/*
 * Files in the Clients reply card and the list rows
 * (docs/plans/2026-09-28-comms/inbox.md §5–§6).
 */

const catalog = JSON.parse(readFileSync(
  new URL('../src/i18n/locales/en-GB/comms.json', import.meta.url), 'utf8',
)) as { reader: Record<string, unknown>; attachments: Record<string, string>; queue: Record<string, string> }

test('only email and a Facebook Page send files', () => {
  assert.deepEqual(['email', 'facebook', 'instagram', 'sms', undefined].map((provider) =>
    providerSendsFiles(provider as never)), [true, true, false, false, false])
})

test('a reply carries its files through an uncertain delivery, and keeps them for a retry', () => {
  const draft = { ...emptyReplyDraft(), body: '', attachments: [{
    clientId: 'c-1', filename: 'faktura.pdf', sizeBytes: 2048, pct: 100, status: 'done' as const, attachmentId: 'file-1',
  }] }
  const started = beginReply(draft, {
    body: '', attachmentIds: ['file-1'], expectedRevision: 3, expectedSendFenceRevision: 2,
    streamId: 'stream-1', inReplyToMessageId: 'message-1',
  })
  assert.deepEqual(replyRequest(settleReply(started, 'delivery_unknown').submitted!).attachmentIds, ['file-1'])
  const retried = retryFailedReply(settleReply(started, 'failed'))
  assert.equal(retried.attachments?.[0]?.attachmentId, 'file-1', 'Edit and try again keeps the files')
  assert.equal(resetRejectedReply(started).attachments?.length, 1)
  // A draft saved before files could be sent still makes a request.
  const old = beginReply({ body: 'Hi', idempotencyKey: 'k', submitted: null }, {
    body: 'Hi', expectedRevision: 1, expectedSendFenceRevision: 1, streamId: 's', inReplyToMessageId: 'm',
  })
  assert.deepEqual(replyRequest(old.submitted!).attachmentIds, [])
})

test('each file refusal has its own sentence and keeps the draft editable', () => {
  for (const [code, status, sentence] of [
    ['ATTACHMENTS_UNAVAILABLE', 409, 'filesUnavailable'],
    ['ATTACHMENTS_TOO_LARGE', 413, 'filesTooLarge'],
    ['ATTACHMENTS_UNSUPPORTED', 422, 'filesUnsupported'],
  ] as const) {
    const failure = classifyReplyFailure(new ApiClientError('refused', code, status))
    assert.equal(failure.message, sentence, code)
    assert.equal(failure.draft, 'reset', code)
    assert.equal(typeof catalog.reader[sentence], 'string', `${sentence} has a sentence`)
  }
})

test('a wordless row says what it carried, in the reader\'s words', () => {
  const t = ((key: string, options?: { label?: string }) => {
    if (key === 'queue.attachmentPreview') return catalog.queue.attachmentPreview!.replace('{{label}}', options?.label ?? '')
    return catalog.attachments[key.replace('attachments.', '')] ?? key
  }) as unknown as TFunction<'comms'>
  const latest = (preview: string, attachment: CommsLatestMessage['attachment']): CommsLatestMessage => ({
    kind: 'inbound', preview, occurredAt: '2026-09-28T10:00:00.000Z', attachment,
  })
  assert.equal(latestMessagePreview(t, latest('(Photo)', 'image')), '(Photo)')
  assert.equal(latestMessagePreview(t, latest('(Voice message)', 'audio')), '(Voice message)')
  assert.equal(latestMessagePreview(t, latest('Dobrý den', null)), 'Dobrý den')
  assert.equal(latestMessagePreview(t, latest('', null)), '')
})
