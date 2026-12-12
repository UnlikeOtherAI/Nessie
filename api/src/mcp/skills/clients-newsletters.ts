import type { SectionSkill } from './skill.js'

export const clientsNewslettersSkill: SectionSkill = {
  id: 'clients-newsletters',
  section: 'clients-newsletters',
  title: 'Clients · Newsletters',
  when: 'Create, design, resolve audiences, send, schedule and manage newsletter campaigns, assets, templates and settings.',
  scopes: { read: ['clients_read'], change: ['clients_send', 'clients_write'] },
  things: [
    'newsletter `campaignId` ← nessie_newsletter_campaign_list, nessie_newsletter_campaign_create',
    'design or picture ← nessie_newsletter_assets_list',
    'sender `senderConnectionId` ← nessie_newsletter_settings_get',
    'contact list `listId` ← nessie_clients_contactlists_list',
  ],
  rules: [
    'Sending, scheduling, test sending and resuming via nessie_newsletter_campaign_send require `clients_send`.',
    'Finish nessie_newsletter_campaign_audience_resolve and review counts before sending or scheduling.',
    'Content edits name the current `baseRevision`; a held campaign resumes with authorization from nessie_newsletter_campaign_get (`includeAuthorization`).',
    'Deleting a campaign or template uses the delete runner.',
    'The person enters a form challenge secret on the settings page returned by nessie_newsletter_settings_update.',
  ],
  elsewhere: [
    { section: 'clients-contacts', for: 'Subscriber contact lists' },
    { section: 'clients-forms', for: 'Signup forms feeding newsletter lists' },
  ],
  toolSetHash: '0000000000000000',
}
