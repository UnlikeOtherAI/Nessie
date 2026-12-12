import type { SectionSkill } from './skill.js'

export const clientsOutreachSkill: SectionSkill = {
  id: 'clients-outreach',
  section: 'clients-outreach',
  title: 'Clients · Outreach',
  when: 'Draft, review, send and cancel outreach batches and manage reusable message templates.',
  scopes: { read: ['clients_read'], change: ['clients_send', 'clients_write'] },
  things: [
    'outreach batch `batchId` ← nessie_clients_outreach_list, nessie_clients_outreach_create',
    'message template `templateId` ← nessie_clients_template_list',
    'contact list `listId` ← nessie_clients_contactlists_list',
    'channel `endpointId` ← nessie_clients_channel_list',
  ],
  rules: [
    'Sending and resuming an outreach batch require `clients_send`; drafting, reviewing and cancelling send nothing.',
    'nessie_clients_outreach_send sends only the exact `expectedRevision` returned by a completed review.',
    'Unknown delivery outcomes are not resent on resume.',
  ],
  elsewhere: [
    { section: 'clients-contacts', for: 'Contact lists to target' },
    { section: 'clients-channels', for: 'Channels to send outreach on (nessie_clients_channel_list)' },
    { section: 'clients-newsletters', for: 'Newsletter campaigns' },
  ],
  toolSetHash: 'b633950003dd86ec',
}
