import type { SectionSkill } from './skill.js'

export const clientsFormsSkill: SectionSkill = {
  id: 'clients-forms',
  section: 'clients-forms',
  title: 'Clients · Forms',
  when: 'Manage newsletter signup forms, website contact forms, signups and form submissions.',
  scopes: { read: ['clients_read'], change: ['clients_send', 'clients_write'] },
  things: [
    'signup form `formId` ← nessie_newsletter_signup_form_get',
    'signup `signupId` ← nessie_newsletter_signup_list',
    'contact form `formId` ← nessie_contactform_get',
    'submission `submissionId` ← nessie_contactform_submission_get',
  ],
  rules: [
    'Resending a signup confirmation via nessie_newsletter_signup_act (`action` resend) requires `clients_send`.',
    'Deleting a signup form or contact form uses the delete runner.',
    'Set `recordLocation` (approximate city, region and country, a year) or `recordIpAddress` (as long as the row) in `changes` only when asked; the site’s privacy notice must say so. A null location was not recorded; one with every part null is unknown.',
    'Use nessie_contactform_submission_act to mark spam, restore or delete submissions.',
  ],
  elsewhere: [
    { section: 'clients-newsletters', for: 'Newsletter campaigns and lists' },
    { section: 'clients-contacts', for: 'Contacts created from forms' },
  ],
  toolSetHash: '4b68f8a97215d385',
}
