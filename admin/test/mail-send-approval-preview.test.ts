import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { approvalKeys } from '../src/facades/approvals/keys.js'

const source = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

test('both private mail-send approvals use one frozen-draft preview contract', () => {
  const hooks = source('../src/facades/approvals/hooks.ts')
  const gate = source('../src/components/features/channels/ApprovalGate.tsx')

  assert.deepEqual(
    approvalKeys.mailSendDraft('mailbox_send', 'approval-1'),
    ['approvals', 'approval-1', 'mail-send-draft', 'mailbox_send'],
  )
  assert.deepEqual(
    approvalKeys.mailSendDraft('gmail_draft_send', 'approval-1'),
    ['approvals', 'approval-1', 'mail-send-draft', 'gmail_draft_send'],
  )
  assert.deepEqual(
    approvalKeys.mailSendDraft('email_send', 'approval-1'),
    ['approvals', 'approval-1', 'mail-send-draft', 'email_send'],
  )
  assert.match(hooks, /\/api\/v1\/comms\/gmail\/drafts\/approvals\/\$\{approvalId\}\/draft/)
  assert.match(hooks, /\/api\/v1\/comms\/mailbox-connections\/approvals\/\$\{approvalId\}\/draft/)
  // An email to an agent's subscribers is shown whole on its review card too.
  assert.match(hooks, /\/api\/v1\/comms\/agent-email\/approvals\/\$\{approvalId\}\/subscriber-email/)
  assert.match(gate, /gate\?\.toolName === 'mailbox_send'\s*\|\| gate\?\.toolName === 'gmail_draft_send'/)
  assert.match(gate, /\|\| gate\?\.toolName === 'email_subscribers_send'/)
  assert.match(gate, /active && isMailSend && mailDraft\.data/)
  assert.match(gate, /active && isGmailSend && mailDraft\.data/)
  assert.match(gate, /<MailboxSendApprovalPreview draft=\{mailDraft\.data\}/)
  // There is no second surface to keep in step any more: an approval is
  // answered on its card, so the frozen draft has exactly one renderer.
  assert.match(gate, /const deciding = grant\.isPending \|\| resolve\.isPending/)
  assert.match(gate, /data-testid="approval-gate-approve"\s+disabled=\{deciding \|\| !canApprove\}/)
  assert.match(gate, /data-testid="approval-gate-cancel"\s+disabled=\{deciding\}/)
  // An email is sent by the button that says so; anything else is approved.
  assert.match(gate, /t\(isMailSend \? 'child\.approvalGate\.send' : 'child\.approvalGate\.approve'\)/)
  assert.match(hooks, /active: boolean/)
  const mailTools = hooks.match(/const MAIL_SEND_TOOLS[^=]*= \[([^\]]+)\]/)?.[1] ?? ''
  assert.match(mailTools, /'gmail_draft_send'/)
  assert.match(mailTools, /'mailbox_send'/)
  assert.match(hooks, /for \(const tool of MAIL_SEND_TOOLS\) \{\s+queryClient\.removeQueries\(/)
  assert.match(hooks, /queryKey: approvalKeys\.mailSendDraft\(tool, input\.id\)/)
  assert.doesNotMatch(gate, /inputSummary.*gmail_draft_send/)
})
