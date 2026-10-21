import {
  NEWSLETTER_CONSENT_SOURCES,
  NEWSLETTER_CONSENT_STATES,
  NewsletterConsentSourceSchema,
  NewsletterConsentStateSchema,
  type NewsletterConsent,
} from './newsletter.js'

/**
 * Where each CRM keeps a person's marketing consent
 * (docs/standards/newsletter-signup-forms.md → "Consent"), named once for the API, which
 * reads and sets it as a person, and the worker, which writes it on the
 * person's own act.
 */

/** DeepCRM's person attributes; `crm_consent_get` and `crm_consent_set` read and write these. */
export const NEWSLETTER_CONSENT_DEEPCRM_ATTRIBUTES = {
  at: 'marketing_consent_at',
  source: 'marketing_consent_source',
  state: 'marketing_consent',
} as const

/** HubSpot contact properties Nessie defines the first time it writes consent there. */
export const NEWSLETTER_CONSENT_HUBSPOT_PROPERTIES = {
  at: 'nessie_marketing_consent_at',
  source: 'nessie_marketing_consent_source',
  state: 'nessie_marketing_consent',
} as const

const STATE_LABELS: Record<(typeof NEWSLETTER_CONSENT_STATES)[number], string> = {
  confirmed: 'Confirmed',
  declined: 'Declined',
  not_confirmed: 'Not confirmed',
}

const SOURCE_LABELS: Record<(typeof NEWSLETTER_CONSENT_SOURCES)[number], string> = {
  contact_form: 'Contact form',
  import: 'Import',
  manual: 'Recorded by a colleague',
  resubscribe: 'Subscribed again',
  signup_form: 'Signup form',
  unsubscribe: 'Unsubscribed',
}

/** The three properties as HubSpot's properties API creates them, in the standard contact group. */
export const NEWSLETTER_CONSENT_HUBSPOT_DEFINITIONS = [
  {
    fieldType: 'select',
    groupName: 'contactinformation',
    label: 'Marketing consent (Nessie)',
    name: NEWSLETTER_CONSENT_HUBSPOT_PROPERTIES.state,
    options: NEWSLETTER_CONSENT_STATES.map((value, displayOrder) =>
      ({ displayOrder, label: STATE_LABELS[value], value })),
    type: 'enumeration',
  },
  {
    fieldType: 'date',
    groupName: 'contactinformation',
    label: 'Marketing consent changed (Nessie)',
    name: NEWSLETTER_CONSENT_HUBSPOT_PROPERTIES.at,
    type: 'datetime',
  },
  {
    fieldType: 'select',
    groupName: 'contactinformation',
    label: 'Marketing consent source (Nessie)',
    name: NEWSLETTER_CONSENT_HUBSPOT_PROPERTIES.source,
    options: NEWSLETTER_CONSENT_SOURCES.map((value, displayOrder) =>
      ({ displayOrder, label: SOURCE_LABELS[value], value })),
    type: 'enumeration',
  },
] as const

/** A select's stored value: the option's own value, or an option object carrying it. */
const optionValue = (value: unknown): string | null => {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const option = value as Record<string, unknown>
    for (const key of ['id', 'value', 'slug']) if (typeof option[key] === 'string') return option[key] as string
  }
  return null
}

const moment = (value: unknown): string | null => {
  const said = typeof value === 'number' ? new Date(value) : typeof value === 'string' && value ? new Date(value) : null
  return said && Number.isFinite(said.getTime()) ? said.toISOString() : null
}

/**
 * The `at` of a write that asserts no consent of its own: a contact form's
 * record on DeepCRM, whose subject-attested consent tool is the one way to
 * write a record as the person and takes a state with every call
 * (docs/standards/contact-forms.md). Older than any act, it never replaces
 * one, and it reads as consent nobody set.
 */
export const NEWSLETTER_CONSENT_NO_ACT_AT = '1970-01-01T00:00:00.000Z'

/**
 * A record's stored consent. A record that holds none has the CRM's default,
 * `not_confirmed`, never set by anybody.
 */
export const newsletterConsentFrom = (
  stored: { at?: unknown; source?: unknown; state?: unknown },
): NewsletterConsent => {
  const state = NewsletterConsentStateSchema.safeParse(optionValue(stored.state))
  if (!state.success) return { at: null, source: null, state: 'not_confirmed' }
  const at = moment(stored.at)
  if (at === NEWSLETTER_CONSENT_NO_ACT_AT) return { at: null, source: null, state: state.data }
  const source = NewsletterConsentSourceSchema.safeParse(optionValue(stored.source))
  return { at, source: source.success ? source.data : null, state: state.data }
}
