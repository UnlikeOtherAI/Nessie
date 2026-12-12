import type { SectionSkill } from './skill.js'

export const clientsChannelsSkill: SectionSkill = {
  id: 'clients-channels',
  section: 'clients-channels',
  title: 'Clients · Channels',
  when: 'Set up customer channels: email accounts, Facebook and Instagram, website chats, access, agents and services.',
  scopes: { read: ['clients_read'], change: ['clients_write'] },
  things: [
    'channel `endpointId` ← nessie_clients_channel_list, nessie_clients_website_chat_create',
    'mailbox `mailboxConnectionId` ← nessie_clients_channel_mailboxes_list, nessie_clients_mailbox_list',
    'Google or Microsoft account `accountId` ← nessie_clients_mailbox_connect_result_get',
    'Facebook and Instagram sign-in `sessionId` ← nessie_clients_meta_connect_start',
    'member `userId` ← nessie_clients_channel_grant_candidates_list',
    'agent `agentId` ← nessie_clients_channel_agent_candidates_list',
    'service `serviceId` ← nessie_clients_service_list',
  ],
  rules: [
    'Provider consent is the person’s: give them the address nessie_clients_mailbox_connect_start or '
      + 'nessie_clients_meta_connect_start returns. For an IMAP mailbox they type the password themselves.',
    'Access, agents, disconnecting and website chat keys need manager access to the channel.',
    'One agent per channel may draft or reply; an agent in the read role never answers.',
    'Disconnecting a channel and removing access, a website chat or a service use the delete runner with '
      + '`confirm` or `remove` set.',
    'nessie_clients_website_chat_key_rotate stops existing embeds until their snippets are replaced.',
  ],
  elsewhere: [
    { section: 'clients-inbox', for: 'The channel list and conversations (nessie_clients_channel_list)' },
    { section: 'agents', for: 'The agents to add' },
  ],
  toolSetHash: 'b805866414dc7f20',
}
