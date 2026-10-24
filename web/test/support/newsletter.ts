import { NewsletterSignupFormPublicSchema, renderNewsletterSignupEmbedCode } from '@nessie/schemas'

const ORIGINS = { admin: 'https://app.nessie.works', api: 'https://api.nessie.works' }
const form = NewsletterSignupFormPublicSchema.parse({
  accepting: true,
  buttonLabel: 'Subscribe',
  challenge: null,
  description: 'What shipped and what is next, about once a month.',
  fields: [{ help: '', kind: 'email', label: 'Email address', options: [], required: true, tag: 'EMAIL' }],
  id: '7b4d7c3e-2a1f-4c7b-9f0e-1a2b3c4d5e6f',
  language: 'en-GB',
  style: 'classic',
  successMessage: '',
  brandName: 'Nessie',
  title: 'The Nessie letter',
})
export const code = renderNewsletterSignupEmbedCode(form, ORIGINS)
