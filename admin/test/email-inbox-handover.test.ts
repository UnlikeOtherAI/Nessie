import assert from 'node:assert/strict'
import test from 'node:test'
import { inboxHandover } from '../src/components/features/triggers/email-inbox-handover'
import { emailAccountRouteId, emailLabelAddress } from '../src/components/features/triggers/email-trigger-form'

const FIN = '10000000-0000-4000-8000-000000000001'
const LENA = '10000000-0000-4000-8000-000000000002'
const quiet = { defaultAction: 'none' as const, inboxFolderAction: 'inherit' as const,
  inboxEffectiveAction: 'none' as const, inboxReaderHasTrigger: false }

test('nothing is said when nobody else answers Inbox', () => {
  assert.equal(inboxHandover(quiet, FIN, 'reader'), null)
  assert.equal(inboxHandover(quiet, FIN, 'watch'), null)
  assert.equal(inboxHandover(quiet, FIN, 'clients'), null)
  assert.equal(inboxHandover({ ...quiet, defaultAction: FIN, inboxEffectiveAction: FIN, inboxReaderHasTrigger: true },
    FIN, 'reader'), null, 'the agent already reads the whole mailbox')
})

test('a reader takes the whole mailbox and drops only a conflicting Inbox choice', () => {
  const root = inboxHandover({ ...quiet, defaultAction: LENA, inboxEffectiveAction: LENA, inboxReaderHasTrigger: true },
    FIN, 'reader')
  assert.equal(root?.blocker, LENA)
  assert.deepEqual(root?.next({ defaultAction: LENA, folderActions: { Work: 'none' } }),
    { defaultAction: FIN, folderActions: { Work: 'none' } })
  const inbox = inboxHandover({ ...quiet, inboxFolderAction: LENA, inboxEffectiveAction: LENA }, FIN, 'reader')
  assert.equal(inbox?.blocker, LENA)
  assert.deepEqual(inbox?.next({ defaultAction: 'none', folderActions: { INBOX: LENA, SENT: FIN } }),
    { defaultAction: 'none', folderActions: { SENT: FIN } })
  const off = inboxHandover({ ...quiet, inboxFolderAction: 'none' }, FIN, 'reader')
  assert.equal(off?.blocker, 'none', 'an explicit Inbox No action also keeps a reader out')
})

test('a private watch and a Clients responder need Inbox to be No action', () => {
  const taken = { ...quiet, defaultAction: LENA, inboxEffectiveAction: LENA, inboxReaderHasTrigger: true }
  for (const role of ['watch', 'clients'] as const) {
    const handover = inboxHandover(taken, FIN, role)
    assert.equal(handover?.blocker, LENA)
    assert.deepEqual(handover?.next({ defaultAction: LENA, folderActions: { Work: FIN } }),
      { defaultAction: LENA, folderActions: { Work: FIN, INBOX: 'none' } }, 'other folders keep their reader')
  }
  assert.equal(inboxHandover({ ...quiet, inboxEffectiveAction: FIN }, FIN, 'clients'), null,
    'the responder itself, without a reader trigger, is the Clients intake')
  assert.equal(inboxHandover({ ...quiet, inboxEffectiveAction: FIN }, FIN, 'watch')?.blocker, FIN,
    'a private watch cannot share Inbox even with its own agent as reader')
})

test('addresses come from the registered label, and account routes from the reference', () => {
  assert.equal(emailLabelAddress('Business · business@example.test'), 'business@example.test')
  assert.equal(emailLabelAddress('Team · Sales · sales@example.test'), 'sales@example.test')
  assert.equal(emailLabelAddress('person@gmail.example'), 'person@gmail.example')
  const account = { account: { kind: 'provider' as const, id: FIN }, label: 'x', personal: true, readerEligible: true,
    automaticReplyEligible: true, explicitFolderCount: 0, incomingMailActions: quiet }
  assert.equal(emailAccountRouteId(account), `comms:${FIN}`)
  assert.equal(emailAccountRouteId({ ...account, account: { kind: 'mailbox', id: FIN } }), `mailbox:${FIN}`)
})
