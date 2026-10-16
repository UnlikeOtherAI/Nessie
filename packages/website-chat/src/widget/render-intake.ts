import type { WebsiteChatIntake } from '@nessie/schemas'
import type { Words } from '../words.js'
import type { RenderContext } from './context.js'
import { h } from './dom.js'

/*
 * The pre-chat card: Name and Email with "optional" in the label where they
 * may be skipped, the consent tick box with the team's sentence and a "Read
 * them" link when there is a URL. It submits with the first message
 * (mount.ts), and a reason under a field keeps the message in the composer.
 * Offline (`leave_message`) asks for the email as required so the team can
 * answer, whatever intake says.
 */

export type IntakeField = 'name' | 'email' | 'consent'
export type IntakeValues = { name: string; email: string; consent: boolean }
export type IntakeErrors = Partial<Record<IntakeField, string>>

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export const validateIntake = (
  intake: WebsiteChatIntake,
  offline: boolean,
  values: IntakeValues,
  words: Words,
): IntakeErrors => {
  const errors: IntakeErrors = {}
  const name = values.name.trim()
  const email = values.email.trim()
  if (intake.name === 'required' && !name) errors.name = words.nameRequired
  if ((intake.email === 'required' || offline) && !email) errors.email = words.emailRequired
  else if (email && !EMAIL.test(email)) errors.email = words.emailInvalid
  if (intake.consent.required && !values.consent) errors.consent = words.consentRequired
  return errors
}

export type IntakeView = {
  card: HTMLElement
  values(): IntakeValues
  fill(values: IntakeValues): void
  setEmailRequired(required: boolean): void
  /** Shows each reason under its field and moves focus to the first; `{}` clears them. */
  showErrors(errors: IntakeErrors): void
  /** Whether there is anything to ask; without it there is no card. */
  asksAnything(offline: boolean): boolean
}

type Field = { wrap: HTMLElement; input: HTMLInputElement; error: HTMLElement; optional: HTMLElement | null }

export const createIntake = (ctx: RenderContext): IntakeView => {
  const { doc, words, config } = ctx
  const { intake } = config

  const textField = (name: 'name' | 'email', label: string, attrs: Record<string, string>): Field => {
    const id = `nc-${name}`
    const optional = h(doc, 'small', {}, [` · ${words.optional}`])
    const input = h(doc, 'input', { id, name, ...attrs })
    const error = h(doc, 'p', { class: 'err', id: `${id}-err`, hidden: true })
    const wrap = h(doc, 'div', { class: 'field' }, [h(doc, 'label', { for: id }, [label, optional]), input, error])
    return { wrap, input, error, optional }
  }

  const name = textField('name', words.name, { type: 'text', autocomplete: 'name', maxlength: '80' })
  const email = textField('email', words.email, {
    type: 'email',
    autocomplete: 'email',
    inputmode: 'email',
    maxlength: '254',
  })
  name.wrap.hidden = intake.name === 'off'
  if (name.optional) name.optional.hidden = intake.name !== 'optional'

  const consentInput = h(doc, 'input', { id: 'nc-consent', type: 'checkbox' })
  const consentText = h(doc, 'span', {}, [intake.consent.text])
  if (intake.consent.url) {
    consentText.append(' ', h(doc, 'a', { href: intake.consent.url, target: '_blank', rel: 'noopener' }, [words.readThem]))
  }
  const consentError = h(doc, 'p', { class: 'err', id: 'nc-consent-err', hidden: true })
  const consent: Field = {
    wrap: h(doc, 'div', { class: 'field' }, [h(doc, 'label', { class: 'consent' }, [consentInput, consentText]), consentError]),
    input: consentInput,
    error: consentError,
    optional: null,
  }
  consent.wrap.hidden = !intake.consent.required

  const fields: Record<IntakeField, Field> = { name, email, consent }
  const card = h(doc, 'div', { class: 'card' }, [name.wrap, email.wrap, consent.wrap])

  const setError = (field: IntakeField, reason: string | undefined): void => {
    const { input, error } = fields[field]
    error.textContent = reason ?? ''
    error.hidden = !reason
    if (reason) {
      input.setAttribute('aria-invalid', 'true')
      input.setAttribute('aria-describedby', error.id)
    } else {
      input.removeAttribute('aria-invalid')
      input.removeAttribute('aria-describedby')
    }
  }

  return {
    card,
    values: () => ({ name: name.input.value, email: email.input.value, consent: consentInput.checked }),
    fill: (values) => {
      name.input.value = values.name
      email.input.value = values.email
      consentInput.checked = values.consent
    },
    setEmailRequired: (required) => {
      email.wrap.hidden = intake.email === 'off' && !required
      if (email.optional) email.optional.hidden = required || intake.email !== 'optional'
      if (required) email.input.setAttribute('required', '')
      else email.input.removeAttribute('required')
    },
    showErrors: (errors) => {
      const order: IntakeField[] = ['name', 'email', 'consent']
      for (const field of order) setError(field, errors[field])
      const first = order.find((field) => errors[field])
      if (first) fields[first].input.focus({ preventScroll: true })
    },
    asksAnything: (offline) =>
      intake.name !== 'off' || intake.email !== 'off' || intake.consent.required || offline,
  }
}
