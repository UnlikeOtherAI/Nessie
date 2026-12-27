import { MESSAGE_PRESENTS_LINK } from '@nessie/schemas'

import type { SectionSkill } from './skill.js'

export const channelsInboxSkill: SectionSkill = {
  id: 'channels-inbox',
  section: 'channels-inbox',
  title: 'Channels · Inbox',
  when: 'Search and read the team’s Channels inbox: unreads, threads, rooms and DMs; mark read, reply or leave a room.',
  scopes: { read: ['channels_read'], change: ['channels_write'] },
  things: [
    { kind: 'channel', text: '`channelId` ← nessie_channels_list, nessie_channels_search, nessie_channels_inbox_unread' },
    'followed thread `threadId` ← nessie_channels_threads_list',
    { kind: 'message', text: '`rootMessageId` ← nessie_channels_messages_read, nessie_channels_search' },
    'live progress `id` ← nessie_live_progress_list',
    { kind: 'project', text: '`projectId` ← nessie_channels_inbox_unread' },
  ],
  links: [
    { link: MESSAGE_PRESENTS_LINK, via: 'nessie_channels_search' },
  ],
  rules: [
    'Reading marks nothing read; nessie_channels_mark_read does.',
    'nessie_channels_search searches readable rooms and messages with per-kind coverage; pass `channelId` to narrow '
      + 'to one room, and pass the returned cursor as `cursor` for the next page.',
    'nessie_channels_message_send posts as the person who connected this program and refuses text that looks like '
      + 'a secret; sharing a personal mail excerpt into a shared room needs `confirmSharedChannel`.',
    'nessie_channels_leave removes only the connected person from a room; a protected room must be requested again.',
    'Live progress is what agents show on this person’s phone; nessie_live_progress_stop takes it off the phone and '
      + 'leaves the work running.',
  ],
  elsewhere: [
    { section: 'mail', for: 'The mailboxes a shared excerpt comes from' },
    { section: 'clients-inbox', for: 'Customer conversations' },
  ],
  toolSetHash: '74cbacf41f29ef4e',
}
