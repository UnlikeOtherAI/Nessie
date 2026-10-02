import assert from 'node:assert/strict'
import test from 'node:test'

import type { Prisma } from '@prisma/client'

import { bindStagedPageAttachment } from '../src/staged-page-attachment.js'

const scope = {
  attachmentId: 'attachment-1',
  organizationId: 'organization-1',
  pageId: 'page-1',
  teamId: 'team-1',
}

const transaction = (input: {
  attachment?: Record<string, unknown> | null
  updateCount?: number
}) => {
  const calls: { find?: unknown; update?: unknown } = {}
  const tx = {
    attachment: {
      findFirst: async (args: unknown) => {
        calls.find = args
        return input.attachment === undefined
          ? {
            knowledgePageId: null,
            messageId: null,
            emailMessageId: null,
            taskId: null,
            taskCommentId: null,
            executorCommandId: null,
          }
          : input.attachment
      },
      updateMany: async (args: unknown) => {
        calls.update = args
        return { count: input.updateCount ?? 1 }
      },
    },
  } as unknown as Prisma.TransactionClient
  return { calls, tx }
}

test('claims only an active unbound attachment in the exact organization and team', async () => {
  const fake = transaction({})
  await bindStagedPageAttachment(fake.tx, scope)
  assert.deepEqual(fake.calls.find, {
    where: {
      id: scope.attachmentId,
      organizationId: scope.organizationId,
      teamId: scope.teamId,
      isolationState: 'active',
    },
    select: {
      knowledgePageId: true,
      messageId: true,
      emailMessageId: true,
      taskId: true,
      taskCommentId: true,
      executorCommandId: true,
    },
  })
  assert.deepEqual(fake.calls.update, {
    where: {
      id: scope.attachmentId,
      organizationId: scope.organizationId,
      teamId: scope.teamId,
      isolationState: 'active',
      knowledgePageId: null,
      messageId: null,
      emailMessageId: null,
      taskId: null,
      taskCommentId: null,
      executorCommandId: null,
    },
    data: { knowledgePageId: scope.pageId },
  })
})

test('refuses attachments already bound to a page or another source', async () => {
  for (const attachment of [
    { knowledgePageId: 'other-page', messageId: null, emailMessageId: null,
      taskId: null, taskCommentId: null, executorCommandId: null },
    { knowledgePageId: null, messageId: 'message-1', emailMessageId: null,
      taskId: null, taskCommentId: null, executorCommandId: null },
  ]) {
    const fake = transaction({ attachment })
    await assert.rejects(
      bindStagedPageAttachment(fake.tx, scope),
      /outside its staged ownership scope/,
    )
    assert.equal(fake.calls.update, undefined)
  }
})

test('refuses a binding that changes between validation and the conditional claim', async () => {
  const fake = transaction({ updateCount: 0 })
  await assert.rejects(
    bindStagedPageAttachment(fake.tx, scope),
    /ownership changed during publication/,
  )
})
