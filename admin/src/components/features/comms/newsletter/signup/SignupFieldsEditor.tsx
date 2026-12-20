import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  NEWSLETTER_SIGNUP_LIMITS,
  newsletterSignupFieldKindFor,
  type NewsletterSignupField,
  type NewsletterSignupProperty,
} from '@nessie/schemas'

import { Switch } from '../../../../primitives/Switch'
import { Input, Select } from '../../../../shared/FormControls'
import { FieldOrderActions } from '../../public-forms/PublicFormGroups'
import type { PublicFormFieldsUpdater } from '../../public-forms/public-form-autosave'
import { moveListItem } from '../../public-forms/public-form-model'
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
export const SignupFieldsEditor = ({ disabled = false, fields, onMutate, properties }: {
  disabled?: boolean
  fields: readonly NewsletterSignupField[]
  /** Applies a functional edit against the latest local fields list and queues a save. */
  onMutate: (updater: PublicFormFieldsUpdater<NewsletterSignupField>) => void
  properties: readonly NewsletterSignupProperty[]
}) => {
  const { t } = useTranslation('commsNewsletter')
  const [labels, setLabels] = useState<Record<string, string>>({})
  const propertyOf = (key: string) => properties.find((property) => property.key === key) ?? null
  // Only a name is offered, and twice at most: a given and a family name.
  const names = properties.filter((property) => property.isName && property.identity !== 'email')
  const offered = fields.filter((field) => names.some((name) => name.key === field.propertyKey)).length < 2 ? names : []
  const replace = (tag: string, patch: Partial<NewsletterSignupField>) =>
    onMutate((current) => current.map((field) => (field.tag === tag ? { ...field, ...patch } : field)))
  const move = (tag: string, by: -1 | 1) =>
    onMutate((current) => {
      const index = current.findIndex((field) => field.tag === tag)
      return index < 0 ? null : moveListItem(current, index, by)
    })
  const remove = (tag: string) =>
    onMutate((current) => current.filter((field) => field.tag !== tag))
  const add = (key: string) => {
    const property = propertyOf(key)
    if (!property) return
    onMutate((current) => {
      if (current.length >= NEWSLETTER_SIGNUP_LIMITS.fieldsPerForm) return null
      const taken = new Set(current.map((field) => field.tag))
      return [...current, {
        help: '',
        kind: newsletterSignupFieldKindFor(property),
        label: property.label.slice(0, NEWSLETTER_SIGNUP_LIMITS.fieldLabelCharacters),
        options: property.type === 'enum' ? property.options : [],
        propertyKey: property.key,
        required: false,
        tag: signupTagFor(property.key, taken),
      }]
    })
  }
  const retarget = (tag: string, key: string) => {
    const property = propertyOf(key)
    if (!property) return
    replace(tag, {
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
            if (next && next !== field.label) replace(field.tag, { label: next })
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
                  <Select
                    disabled={disabled}
                    onChange={(event) => retarget(field.tag, event.target.value)}
                    size="compact"
                    value={field.propertyKey}
                  >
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
                    onChange={(checked) => replace(field.tag, { required: checked })}
                  />
                </span>
                <FieldOrderActions
                  canMoveDown={index < fields.length - 1}
                  canMoveUp={index > 0}
                  canRemove={!email}
                  dangerRemove
                  disabled={disabled}
                  labels={{
                    moveDown: t('forms.fields.moveDown', { label: field.label }),
                    moveUp: t('forms.fields.moveUp', { label: field.label }),
                    remove: t('forms.fields.remove', { label: field.label }),
                  }}
                  onMoveDown={() => move(field.tag, 1)}
                  onMoveUp={() => move(field.tag, -1)}
                  onRemove={() => remove(field.tag)}
                />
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
