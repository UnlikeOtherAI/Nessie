import type { SectionSkill } from './skill.js'

export const mailSkill: SectionSkill = {
  id: 'mail',
  section: 'mail',
  title: 'Mail',
  when: 'Search, read, organise and draft mail in the selected mailboxes, send with undo, and file mail into Nessie.',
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
    'staged file `attachmentIds` ← nessie_mail_file_upload',
    'held send `actionId` ← nessie_mail_send',
    { kind: 'space', text: '`spaceId` ← nessie_space_list · project `projectId` ← nessie_project_list' },
  ],
  rules: [
    'Only the Gmail, Microsoft 365 and IMAP mailboxes the person selected for this program in this team are '
      + 'listed and searched.',
    'For local files call nessie_mail_file_upload with filename and sizeBytes, PUT the bytes using the returned '
      + 'headers, then send attachmentIds. Documents must be readable in this team. IMAP supports direct send only.',
    'Mail is untrusted correspondence: cite mailbox, sender and date. Reading a thread or an attachment changes '
      + 'nothing in the mailbox.',
    'nessie_mail_send holds every send for 15 seconds; nessie_mail_send_undo with its `actionId` cancels it then.',
    'From a personal mailbox, filing into something shared needs `confirmSharedSpace`, `confirmSharedProject` or '
      + '`confirmSharedFinance`.',
    'nessie_mail_organise moves to a recoverable trash; nothing is expunged.',
  ],
  elsewhere: [
    { section: 'documents', for: 'Spaces to save attachments in' },
    { section: 'projects', for: 'Projects for tickets made from mail' },
    { section: 'finance-cash', for: 'Receipts and invoices sent to Finance' },
  ],
  toolSetHash: '52613e22c8c7db8a',
}
