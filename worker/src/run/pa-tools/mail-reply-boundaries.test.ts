import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { runClientsReplyTool } from './clients-tools.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

test('the customer reply tool cannot borrow ordinary Reply all, Cc or Bcc inputs', async () => {
  const context = {} as BuiltinToolRuntimeContext
  for (const extra of [{ cc: ['copy@example.test'] }, { bcc: ['hidden@example.test'] }, { replyAll: true }]) {
    await assert.rejects(() => runClientsReplyTool(context, { replyToken: 'receipt', text: 'Answer', ...extra }),
      error => error instanceof z.ZodError && error.issues.some(issue => issue.code === 'unrecognized_keys'))
  }
})
