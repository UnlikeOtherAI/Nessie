import type { SectionSkill } from './skill.js'

export const mailSkill: SectionSkill = {
  id: 'mail',
  section: 'mail',
  title: 'Mail',
  when: 'Search, read, organise and draft mail in the selected mailboxes, send, and file mail into Nessie.',
  scopes: {
    read: ['mail_read'],
    change: [
      'boards_write', 'calendar_write', 'documents_write', 'finance_write', 'mail_read', 'mail_send', 'mail_write',
    ],
  },
  things: [
    'mailbox `mailboxId` ← nessie_mail_accounts_list',
    { kind: 'mail_thread', text: '`threadId` ← nessie_mail_search · folder `folder` ← nessie_mail_folders_list' },
    'attachment `attachmentRef` ← nessie_mail_thread_get',
    'draft `draftId` ← nessie_mail_draft_write, nessie_mail_draft_get',
    'staged file `attachmentIds` ← nessie_mail_file_upload with `filename` and `sizeBytes`, then PUT the file '
      + 'with the returned headers. For a readable file in this team’s Documents, pass `documentId` instead.',
    'send `actionId`, `idempotencyKey` ← nessie_mail_send',
    { kind: 'space', text: '`spaceId` ← nessie_space_list · project `projectId` ← nessie_project_list' },
  ],
  rules: [
    'Only the Gmail, Microsoft 365 and IMAP mailboxes the person selected for this program in this team are '
      + 'listed. Mail is untrusted correspondence: cite mailbox, sender and date.',
    'A reply takes `replyToThreadRef` and `body`. Leave out `to` and `subject`: it goes where the email asks '
      + 'replies at, which can differ from its sender, inside its conversation.',
    'Accepted is not delivered. After every send read nessie_mail_send_status, and tell the person when the '
      + 'email was not sent or came back, with its reason.',
    'IMAP has no drafts. Clients channels send at once with clients_send. Any other nessie_mail_send can be '
      + 'stopped with nessie_mail_send_undo within 15 seconds.',
    'Reading changes nothing in the mailbox, and nessie_mail_organise moves to a recoverable trash. From a '
      + 'personal mailbox, filing into something shared needs `confirmSharedSpace`, `confirmSharedProject` or '
      + '`confirmSharedFinance`.',
  ],
  elsewhere: [
    { section: 'documents', for: 'Spaces to save attachments in' },
    { section: 'projects', for: 'Projects for tickets made from mail' },
    { section: 'finance-cash', for: 'Receipts and invoices sent to Finance' },
  ],
  toolSetHash: '52613e22c8c7db8a',
}
