import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  NEWSLETTER_SIGNUP_LIMITS,
  newsletterSignupFieldKindFor,
  type NewsletterSignupField,
  type NewsletterSignupProperty,
} from '@nessie/schemas'

import { Icon } from '../../../../primitives/icons'
import { Switch } from '../../../../primitives/Switch'
import { Input, Select } from '../../../../shared/FormControls'
import { signupTagFor } from './signup-model'

const ADD = '__add__'

/**
 * The fields a form asks for, in the order it shows them. A signup form asks
 * who someone is: the email address, which cannot be removed or made
 * optional, and at most a first and a last name, written to the CRM's name
 * property. Anything more is a contact form's job. A field added before
 * this rule keeps its property until it is removed. A field is moved with its arrows, taken away
 * with its cross, and added by choosing a property under the list. Labels
 * save when the person leaves them; everything else as it changes.
 */
export const SignupFieldsEditor = ({ disabled = false, fields, onChange, properties }: {
  disabled?: boolean
  fields: readonly NewsletterSignupField[]
  /** Writes the whole list; rejects with the server's refusal. */
  onChange: (fields: NewsletterSignupField[]) => void
  properties: readonly NewsletterSignupProperty[]
}) => {
  const { t } = useTranslation('commsNewsletter')
  const [labels, setLabels] = useState<Record<string, string>>({})
  const propertyOf = (key: string) => properties.find((property) => property.key === key) ?? null
  const taken = new Set(fields.map((field) => field.tag))
  // Only a name is offered, and twice at most: a given and a family name.
  const names = properties.filter((property) => property.isName && property.identity !== 'email')
  const offered = fields.filter((field) => names.some((name) => name.key === field.propertyKey)).length < 2 ? names : []
  const write = (next: NewsletterSignupField[]) => onChange(next)
  const replace = (index: number, patch: Partial<NewsletterSignupField>) =>
    write(fields.map((field, at) => (at === index ? { ...field, ...patch } : field)))
  const move = (index: number, by: -1 | 1) => {
    const target = index + by
    if (target < 0 || target >= fields.length) return
    const next = [...fields]
    const [moved] = next.splice(index, 1)
    if (moved) next.splice(target, 0, moved)
    write(next)
  }
  const add = (key: string) => {
    const property = propertyOf(key)
    if (!property || fields.length >= NEWSLETTER_SIGNUP_LIMITS.fieldsPerForm) return
    write([...fields, {
      help: '',
      kind: newsletterSignupFieldKindFor(property),
      label: property.label.slice(0, NEWSLETTER_SIGNUP_LIMITS.fieldLabelCharacters),
      options: property.type === 'enum' ? property.options : [],
      propertyKey: property.key,
      required: false,
      tag: signupTagFor(property.key, taken),
    }])
  }
  const retarget = (index: number, key: string) => {
    const property = propertyOf(key)
    if (!property) return
    replace(index, {
      kind: newsletterSignupFieldKindFor(property),
      options: property.type === 'enum' ? property.options : [],
      propertyKey: property.key,
    })
  }

  return (
    <div className="grid gap-2">
      <ol className="grid gap-2">
        {fields.map((field, index) => {
          const email = field.kind === 'email'
          const label = labels[field.tag] ?? field.label
          const commitLabel = () => {
            const next = label.trim()
            setLabels(({ [field.tag]: _own, ...rest }) => rest)
            if (next && next !== field.label) replace(index, { label: next })
          }
          return (
            <li className="grid gap-2 rounded-md border border-[color:var(--sep)] p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
              key={field.tag}>
              <label className="grid gap-1 text-xs text-[color:var(--tx3)]">
                {t('forms.fields.label')}
                <Input
                  disabled={disabled}
                  maxLength={NEWSLETTER_SIGNUP_LIMITS.fieldLabelCharacters}
                  onBlur={commitLabel}
                  onChange={(event) => setLabels((current) => ({ ...current, [field.tag]: event.target.value }))}
                  onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commitLabel() } }}
                  size="compact"
                  value={label}
                />
              </label>
              <label className="grid gap-1 text-xs text-[color:var(--tx3)]">
                {t('forms.fields.property')}
                {email ? (
                  <span className="admin-input admin-input-compact flex items-center text-[color:var(--tx2)]">
                    {propertyOf(field.propertyKey)?.label ?? field.propertyKey} · {t('forms.fields.emailFixed')}
                  </span>
                ) : (
                  <Select disabled={disabled} onChange={(event) => retarget(index, event.target.value)} size="compact"
                    value={field.propertyKey}>
                    {!propertyOf(field.propertyKey)
                      ? <option value={field.propertyKey}>{field.propertyKey}</option> : null}
                    {names.map((property) => (
                      <option key={property.key} value={property.key}>{property.label}</option>
                    ))}
                  </Select>
                )}
              </label>
              <div className="flex items-end justify-between gap-3 sm:justify-end">
                <span className="flex items-center gap-2 text-xs text-[color:var(--tx3)]">
                  {t('forms.fields.required')}
                  <Switch
                    checked={field.required}
                    disabled={disabled || email}
                    label={t('forms.fields.requiredFor', { label: field.label })}
                    onChange={(checked) => replace(index, { required: checked })}
                  />
                </span>
                <span className="flex items-center">
                  <button aria-label={t('forms.fields.moveUp', { label: field.label })}
                    className="inline-flex h-8 w-8 items-center justify-center rounded text-[color:var(--tx3)] hover:bg-[color:var(--main-hover)] hover:text-[color:var(--tx)] disabled:opacity-40"
                    disabled={disabled || index === 0} onClick={() => move(index, -1)} type="button">
                    <Icon name="arrowUp" size="sm" />
                  </button>
                  <button aria-label={t('forms.fields.moveDown', { label: field.label })}
                    className="inline-flex h-8 w-8 items-center justify-center rounded text-[color:var(--tx3)] hover:bg-[color:var(--main-hover)] hover:text-[color:var(--tx)] disabled:opacity-40"
                    disabled={disabled || index === fields.length - 1} onClick={() => move(index, 1)} type="button">
                    <Icon name="arrowDown" size="sm" />
                  </button>
                  <button aria-label={t('forms.fields.remove', { label: field.label })}
                    className="inline-flex h-8 w-8 items-center justify-center rounded text-[color:var(--tx3)] hover:bg-[color:var(--main-hover)] hover:text-[color:var(--danger-text)] disabled:opacity-40"
                    disabled={disabled || email} onClick={() => write(fields.filter((_field, at) => at !== index))} type="button">
                    <Icon name="x" size="sm" />
                  </button>
                </span>
              </div>
            </li>
          )
        })}
      </ol>
      {offered.length > 0 && fields.length < NEWSLETTER_SIGNUP_LIMITS.fieldsPerForm ? (
        <Select aria-label={t('forms.fields.add')} className="max-w-xs" disabled={disabled}
          onChange={(event) => { if (event.target.value !== ADD) add(event.target.value) }} size="compact" value={ADD}>
          <option value={ADD}>{t('forms.fields.add')}</option>
          {offered.map((property) => <option key={property.key} value={property.key}>{property.label}</option>)}
        </Select>
      ) : null}
    </div>
  )
}
