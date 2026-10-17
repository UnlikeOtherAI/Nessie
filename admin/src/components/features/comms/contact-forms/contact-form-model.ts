import {
  CONTACT_FORM_CHOICE_KINDS,
  CONTACT_FORM_CONSENT_TAG,
  CONTACT_FORM_WORDS,
  type ContactForm,
  type ContactFormFieldKind,
  type ContactFormPublic,
  type NewsletterChallengeSettings,
  type UiLanguage,
} from '@nessie/schemas'

/** Clients › Contacts › Contact forms, and one form under it. */
export const CONTACT_FORMS_PATH = '/comms/contact-forms'
export const contactFormPath = (id: string): string => `${CONTACT_FORMS_PATH}/${encodeURIComponent(id)}`

/** The form as the world sees it, drawn from the team's own view of it and its challenge provider, if any. */
export const publicContactView = (
  form: ContactForm,
  teamName: string,
  provider: NewsletterChallengeSettings | null,
): ContactFormPublic => ({
  accepting: form.blocked === null,
  buttonLabel: form.buttonLabel,
  challenge: form.challenge && provider ? { provider: provider.provider, siteKey: provider.siteKey } : null,
  description: form.description,
  fields: form.fields.map(({ propertyKey: _property, ...field }) => field),
  id: form.id,
  language: form.language,
  style: form.style,
  successMessage: form.successMessage,
  teamName,
  title: form.title,
})

export const contactDefaultWords = (language: UiLanguage) => CONTACT_FORM_WORDS[language]

/** The kinds a person may add; the email field is every form's own and the marketing box is added once. */
export const ADDABLE_KINDS: readonly ContactFormFieldKind[] = [
  'text', 'textarea', 'phone', 'select', 'radio', 'checkbox', 'checkboxes', 'consent',
]

export const isChoiceKind = (kind: ContactFormFieldKind): boolean => CONTACT_FORM_CHOICE_KINDS.includes(kind)

/** A tag for a new field, from its kind, that no field on the form has yet: `TEXT`, `TEXT2`, `MESSAGE`. */
export const contactTagFor = (kind: ContactFormFieldKind, taken: ReadonlySet<string>): string => {
  if (kind === 'consent') return CONTACT_FORM_CONSENT_TAG
  const base = ({
    checkbox: 'TICK', checkboxes: 'TICKS', email: 'EMAIL', phone: 'PHONE', radio: 'CHOICE', select: 'OPTION',
    text: 'TEXT', textarea: 'MESSAGE',
  } as const)[kind]
  if (!taken.has(base)) return base
  for (let n = 2; ; n += 1) {
    if (!taken.has(`${base}${n}`)) return `${base}${n}`
  }
}

/**
 * Options typed one per line become the options a choice field offers. The
 * value posted is the label made safe: lower case, words joined by dashes,
 * and made unique with a number when two labels would collide.
 */
export const optionsFromLines = (text: string): Array<{ label: string; value: string }> => {
  const seen = new Set<string>()
  return text.split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 50).map((label) => {
    const base = label.toLocaleLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'option'
    let value = base
    for (let n = 2; seen.has(value); n += 1) value = `${base}-${n}`
    seen.add(value)
    return { label: label.slice(0, 200), value }
  })
}

/** Newest first. */
export const sortContactForms = (forms: readonly ContactForm[]): ContactForm[] =>
  [...forms].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
