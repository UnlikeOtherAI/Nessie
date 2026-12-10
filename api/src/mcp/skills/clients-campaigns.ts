import type { SectionSkill } from './skill.js'

export const clientsCampaignsSkill: SectionSkill = {
  id: 'clients-campaigns',
  section: 'clients-campaigns',
  title: 'Clients · Campaigns',
  when: 'Prepare and send outreach batches and newsletters; keep message templates, signup forms and contact forms.',
  scopes: { read: ['clients_read'], change: ['clients_send', 'clients_write'] },
  things: [
    'outreach batch `batchId` ← nessie_clients_outreach_list, nessie_clients_outreach_create',
    'message template `templateId` ← nessie_clients_template_list',
    'newsletter `campaignId` ← nessie_newsletter_campaign_list, nessie_newsletter_campaign_create',
    'newsletter design `designId` ← nessie_newsletter_design_list',
    'sender `senderConnectionId` ← nessie_newsletter_senders_list',
    'signup or contact form `formId` ← nessie_newsletter_signup_form_list, nessie_contactform_list',
    'submission `submissionId` ← nessie_contactform_submission_list · signup `signupId` ← nessie_newsletter_signup_list',
    'contact list `listId` ← nessie_clients_contactlists_list',
  ],
  rules: [
    'Sending needs `clients_send`: outreach send and resume, newsletter send, schedule, test send and resume, and '
      + 'resending a signup confirmation. Drafting, reviewing and resolving an audience send nothing.',
    'nessie_clients_outreach_send sends only the exact `expectedRevision` a completed nessie_clients_outreach_review '
      + 'returned. Unknown outcomes are not resent on resume.',
    'Before sending or scheduling a newsletter, finish nessie_newsletter_campaign_audience_resolve and review its '
      + 'counts. nessie_newsletter_content_edit and the other email edits name the current `baseRevision`.',
    'A held newsletter resumes only through nessie_newsletter_campaign_resume with the values '
      + 'nessie_newsletter_campaign_send_authorization_get returns.',
    'The person enters a form challenge secret on the settings page nessie_newsletter_settings_update returns.',
  ],
  elsewhere: [
    { section: 'clients-people', for: 'Contact lists and the people on them' },
    { section: 'clients-inbox', for: 'Channels to send outreach on (nessie_clients_channel_list)' },
  ],
  toolSetHash: 'e18b1bff15c4bc01',
}
