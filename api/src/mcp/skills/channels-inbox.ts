import type { SectionSkill } from './skill.js'

export const channelsInboxSkill: SectionSkill = {
  id: 'channels-inbox',
  section: 'channels-inbox',
  title: 'Channels · Inbox',
  when: 'Read the team’s Channels inbox: unreads, followed threads, rooms and direct messages; mark read and reply.',
  scopes: { read: ['channels_read'], change: ['channels_write'] },
  things: [
    'room or direct message `channelId` ← nessie_channels_list, nessie_channels_inbox_unread',
    'followed thread `threadId` ← nessie_channels_threads_list',
    'message `rootMessageId` ← nessie_channels_messages_read',
    'project bucket `projectId` ← nessie_channels_inbox_unread',
  ],
  rules: [
    'Reading marks nothing read; nessie_channels_mark_read does.',
    'nessie_channels_message_send posts as the person who connected this program and refuses text that looks like '
      + 'a secret.',
    'Sharing a personal mail excerpt into a shared room needs `confirmSharedChannel`.',
  ],
  elsewhere: [
    { section: 'mail', for: 'The mailboxes a shared excerpt comes from' },
    { section: 'clients-inbox', for: 'Customer conversations' },
  ],
  toolSetHash: '667b9103a4fc8546',
}
