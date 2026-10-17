import type { UiLanguage } from './identity.js'

/**
 * The fixed words of a contact form, in the form's language: what the snippet
 * and the hosted page say around the team's own title and labels, what a
 * submit answers, the default labels of a new form's fields, the marketing
 * confirmation email, the email that tells the team, and the hosted pages.
 * Like a signup form's words they are shown to the world by code with no
 * session and no catalogue, so the renderer, the embed script, the worker and
 * the public routes all read this one table. `{{team}}` is the team's name,
 * `{{email}}` the address, `{{name}}` the person's name, `{{title}}` the
 * form's title.
 */
export type ContactFormWords = {
  /** The default label of the submit button. */
  button: string
  /** The default labels of a new form's fields. */
  defaults: {
    consent: string
    email: string
    firstName: string
    lastName: string
    message: string
    phone: string
  }
  errors: {
    challenge: string
    email: string
    failed: string
    notAccepting: string
    required: string
    tooLong: string
    tooMany: string
  }
  indicatesRequired: string
  /** The hosted page for a marketing link that names nobody or lapsed. */
  invalidPage: { lead: string; title: string }
  /** The marketing confirmation email, sent only when the box was ticked. */
  marketingEmail: {
    because: string
    button: string
    lead: string
    notYou: string
    preview: string
    subject: string
  }
  /** The hosted page after the marketing link is pressed. */
  marketingConfirmedPage: { lead: string; title: string }
  notAcceptingPage: { lead: string }
  /** The email that tells the team; a reply goes to the person who wrote. */
  notifyEmail: {
    /** Over the answers. */
    lead: string
    /** Under the answers: what replying does. */
    reply: string
    subject: string
    /** Shown when the person ticked the marketing box. */
    ticked: string
  }
  /** The hosted page after a plain submit. */
  sentPage: { lead: string; title: string }
  /** What the embedded form says after a submit, when the form has no words of its own. */
  thanks: string
  /** The default title of a new form. */
  title: string
}

const ENGLISH: ContactFormWords = {
  button: 'Send',
  defaults: {
    consent: 'Send me news and offers by email. I can unsubscribe at any time.',
    email: 'Email address',
    firstName: 'First name',
    lastName: 'Last name',
    message: 'Message',
    phone: 'Phone',
  },
  errors: {
    challenge: 'Please complete the check above the button and try again.',
    email: 'Please enter a valid email address.',
    failed: 'Your message could not be sent. Please try again in a moment.',
    notAccepting: 'This form is not taking messages right now.',
    required: 'This field is required.',
    tooLong: 'This is too long.',
    tooMany: 'Too many messages from this address for now. Please try again later.',
  },
  indicatesRequired: 'indicates required',
  invalidPage: {
    lead: 'This link has expired or was already used. You can still write to {{team}} through their form.',
    title: 'Link no longer valid',
  },
  marketingEmail: {
    because: 'You got this email because someone asked {{team}} to send news and offers to {{email}}.',
    button: 'Yes, send me news',
    lead: 'Thanks for writing to {{team}}. You also asked for their news and offers by email. Please confirm that by pressing the button.',
    notYou: 'If that was not you, ignore this email. Nothing will be sent.',
    preview: 'Confirm that you want news and offers from {{team}}.',
    subject: 'Confirm your email for news from {{team}}',
  },
  marketingConfirmedPage: {
    lead: '{{email}} will get news and offers from {{team}}. Every email has a link to stop them.',
    title: 'Confirmed',
  },
  notAcceptingPage: { lead: 'This form is not taking messages right now.' },
  notifyEmail: {
    lead: '{{name}} wrote through "{{title}}".',
    reply: 'Reply to this email to answer {{name}}.',
    subject: '{{title}}: a message from {{name}}',
    ticked: 'They also asked for news and offers. A confirmation email is on its way to them.',
  },
  sentPage: {
    lead: 'Thanks for writing to {{team}}. They will reply to {{email}}.',
    title: 'Message sent',
  },
  thanks: 'Thanks! Your message has been sent.',
  title: 'Get in touch',
}

/** Every language until the translation pass fills its own; each is a full, separate copy. */
export const CONTACT_FORM_WORDS: Record<UiLanguage, ContactFormWords> = {
  cs: structuredClone(ENGLISH),
  de: structuredClone(ENGLISH),
  'en-GB': ENGLISH,
  'en-US': structuredClone(ENGLISH),
  es: structuredClone(ENGLISH),
  fr: structuredClone(ENGLISH),
  it: structuredClone(ENGLISH),
}

/** One phrase with its placeholders filled; an unknown placeholder is left as written. */
export const fillContactFormWords = (text: string, values: Record<string, string>): string =>
  text.replace(/\{\{(\w+)\}\}/g, (whole, key: string) => values[key] ?? whole)
