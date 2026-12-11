import type { SectionSkill } from './skill.js'

export const clientsInboxSkill: SectionSkill = {
  id: 'clients-inbox',
  section: 'clients-inbox',
  title: 'Clients · Inbox',
  when: 'Work customer conversations on email, SMS, Facebook, Instagram and chat: reply, translate, set sales stages.',
  scopes: { read: ['clients_read'], change: ['clients_send', 'clients_write'] },
  things: [
    'conversation `conversationId` ← nessie_clients_conversation_list',
    'stream `streamId`, customer message `inReplyToMessageId`, `messageId` ← nessie_clients_conversation_get',
    'sender `identityId` ← nessie_clients_conversation_get',
    'channel `endpointId` ← nessie_clients_channel_list',
    'assignee `assignedUserId` ← nessie_clients_assignee_list',
    'proposal `approvalId` ← nessie_clients_conversation_records_list',
    'saved reply space `spaceId` ← nessie_clients_saved_reply_spaces_list',
  ],
  rules: [
    'Messaging customers needs `clients_send`: a reply, a first email or text, and handing a conversation back '
      + 'to the channel agent.',
    'nessie_clients_reply_send answers only a conversation assigned to this account (nessie_clients_conversation_claim '
      + 'first), with the revisions nessie_clients_conversation_get returns; it is refused once the conversation moved on.',
    'Drafts and internal notes reach no customer. Show a draft to the person before sending it.',
    'The person approves or declines stage and next-step proposals and emails awaiting approval in Nessie, at the '
      + 'review path the tool returns.',
    'nessie_clients_sms_start spends the team’s SMS credit; a new translation spends its model credits.',
  ],
  elsewhere: [
    { section: 'clients-outbox', for: 'Prepared replies and file uploads' },
    { section: 'clients-people', for: 'Contacts and CRM records' },
    { section: 'projects', for: 'Projects for tickets made from a conversation' },
  ],
  toolSetHash: '200739e5af358617',
}
