import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CONTACT_FORM_LIMITS,
  type ContactFormField,
  type ContactFormFieldKind,
  type NewsletterSignupProperty,
  type UiLanguage,
} from '@nessie/schemas'

import { Switch } from '../../../primitives/Switch'
import { Input, Select, Textarea } from '../../../shared/FormControls'
import { FieldOrderActions } from '../public-forms/PublicFormGroups'
import type { PublicFormFieldsUpdater } from '../public-forms/public-form-autosave'
import { moveListItem } from '../public-forms/public-form-model'
import { ADDABLE_KINDS, contactDefaultWords, contactTagFor, isChoiceKind, optionsFromLines } from './contact-form-model'

const ADD = '__add__'
const KEPT = ''

/**
 * The fields a contact form asks for, in the order it shows them. Each says
 * what to call it, what kind of answer it takes, where the answer goes (a
 * CRM property, or kept with the message only), and whether it is required.
 * A dropdown, radio buttons or several tick boxes list their options, one
 * per line. The email field cannot be removed, retyped or made optional; the
 * marketing tick box can never be required, and is added once. Labels and
 * options save when the person leaves them; everything else as it changes.
 */
export const ContactFieldsEditor = ({ disabled = false, fields, language, onMutate, properties }: {
  disabled?: boolean
  fields: readonly ContactFormField[]
  language: UiLanguage
  /** Applies a functional edit against the latest local fields list and queues a save. */
  onMutate: (updater: PublicFormFieldsUpdater<ContactFormField>) => void
  properties: readonly NewsletterSignupProperty[]
}) => {
  const { t } = useTranslation('contactForms')
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const words = contactDefaultWords(language)
  const writable = properties.filter((property) => property.identity !== 'email')
  const replace = (tag: string, patch: Partial<ContactFormField>) =>
    onMutate((current) => current.map((field) => (field.tag === tag ? { ...field, ...patch } : field)))
  const changeKind = (tag: string, kind: ContactFormFieldKind) =>
    onMutate((current) => current.map((field) => (field.tag === tag ? {
      ...field,
      kind,
      options: isChoiceKind(kind)
        ? (field.options.length > 0 ? field.options : optionsFromLines(t('fields.sampleOptions')))
        : [],
    } : field)))
  const move = (tag: string, by: -1 | 1) =>
    onMutate((current) => {
      const index = current.findIndex((field) => field.tag === tag)
      return index < 0 ? null : moveListItem(current, index, by)
    })
  const remove = (tag: string) =>
    onMutate((current) => current.filter((field) => field.tag !== tag))
  const add = (kind: ContactFormFieldKind) =>
    onMutate((current) => {
      if (current.length >= CONTACT_FORM_LIMITS.fieldsPerForm) return null
      if (kind === 'consent' && current.some((field) => field.kind === 'consent')) return null
      const taken = new Set(current.map((field) => field.tag))
      const label = kind === 'consent' ? words.defaults.consent : t(`fields.kinds.${kind}`)
      return [...current, {
        help: '', kind, label,
        options: isChoiceKind(kind) ? optionsFromLines(t('fields.sampleOptions')) : [],
        propertyKey: null, required: false, tag: contactTagFor(kind, taken),
      }]
    })
  const draftKey = (tag: string, part: 'label' | 'options') => `${tag}:${part}`
  const commit = (field: ContactFormField, part: 'label' | 'options') => {
    const key = draftKey(field.tag, part)
    const text = drafts[key]
    setDrafts(({ [key]: _own, ...rest }) => rest)
    if (text === undefined) return
    if (part === 'label' && text.trim() && text.trim() !== field.label) replace(field.tag, { label: text.trim() })
    if (part === 'options') {
      const options = optionsFromLines(text)
      if (options.length > 0) replace(field.tag, { options })
    }
  }
  const addable = ADDABLE_KINDS.filter((kind) => kind !== 'consent' || !fields.some((field) => field.kind === 'consent'))

  return (
    <div className="grid gap-2">
      <ol className="grid gap-2">
        {fields.map((field, index) => {
          const email = field.kind === 'email'
          const consent = field.kind === 'consent'
          const label = drafts[draftKey(field.tag, 'label')] ?? field.label
          const options = drafts[draftKey(field.tag, 'options')] ?? field.options.map((option) => option.label).join('\n')
          return (
            <li className="grid gap-3 rounded-md border border-[color:var(--sep)] p-3" key={field.tag}>
              <div className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
                <label className="grid gap-1 text-xs text-[color:var(--tx3)]">
                  {consent ? t('fields.sentence') : t('fields.label')}
                  <Input disabled={disabled} maxLength={CONTACT_FORM_LIMITS.fieldLabelCharacters}
                    onBlur={() => commit(field, 'label')}
                    onChange={(event) => setDrafts((current) => ({ ...current, [draftKey(field.tag, 'label')]: event.target.value }))}
                    onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commit(field, 'label') } }}
                    size="compact" value={label} />
                </label>
                <label className="grid gap-1 text-xs text-[color:var(--tx3)]">
                  {t('fields.kind')}
                  {email || consent ? (
                    <span className="admin-input admin-input-compact flex items-center text-[color:var(--tx2)]">
                      {t(`fields.kinds.${field.kind}`)}
                    </span>
                  ) : (
                    <Select disabled={disabled} size="compact" value={field.kind}
                      onChange={(event) => changeKind(field.tag, event.target.value as ContactFormFieldKind)}>
                      {ADDABLE_KINDS.filter((kind) => kind !== 'consent').map((kind) => (
                        <option key={kind} value={kind}>{t(`fields.kinds.${kind}`)}</option>
                      ))}
                    </Select>
                  )}
                </label>
                <label className="grid gap-1 text-xs text-[color:var(--tx3)]">
                  {t('fields.savedTo')}
                  {email || consent ? (
                    <span className="admin-input admin-input-compact flex items-center text-[color:var(--tx2)]">
                      {email ? t('fields.emailFixed') : t('fields.consentFixed')}
                    </span>
                  ) : (
                    <Select disabled={disabled} size="compact" value={field.propertyKey ?? KEPT}
                      onChange={(event) => replace(field.tag, { propertyKey: event.target.value || null })}>
                      <option value={KEPT}>{t('fields.keptOnly')}</option>
                      {field.propertyKey && !writable.some((property) => property.key === field.propertyKey)
                        ? <option value={field.propertyKey}>{field.propertyKey}</option> : null}
                      {writable.map((property) => (
                        <option key={property.key} value={property.key}>{property.label}</option>
                      ))}
                    </Select>
                  )}
                </label>
              </div>
              {isChoiceKind(field.kind) ? (
                <label className="grid gap-1 text-xs text-[color:var(--tx3)]">
                  {t('fields.options')}
                  <Textarea disabled={disabled} onBlur={() => commit(field, 'options')} rows={Math.min(6, Math.max(2, field.options.length))}
                    onChange={(event) => setDrafts((current) => ({ ...current, [draftKey(field.tag, 'options')]: event.target.value }))}
                    value={options} />
                  <span>{t('fields.optionsHelp')}</span>
                </label>
              ) : null}
              <div className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-2 text-xs text-[color:var(--tx3)]">
                  {consent ? t('fields.consentNeverRequired') : (
                    <>
                      {t('fields.required')}
                      <Switch checked={field.required} disabled={disabled || email}
                        label={t('fields.requiredFor', { label: field.label })}
                        onChange={(checked) => replace(field.tag, { required: checked })} />
                    </>
                  )}
                </span>
                <FieldOrderActions
                  canMoveDown={index < fields.length - 1}
                  canMoveUp={index > 0}
                  canRemove={!email}
                  disabled={disabled}
                  labels={{
                    moveDown: t('fields.moveDown', { label: field.label }),
                    moveUp: t('fields.moveUp', { label: field.label }),
                    remove: t('fields.remove', { label: field.label }),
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
      {fields.length < CONTACT_FORM_LIMITS.fieldsPerForm ? (
        <Select aria-label={t('fields.add')} className="max-w-xs" disabled={disabled} size="compact" value={ADD}
          onChange={(event) => { if (event.target.value !== ADD) add(event.target.value as ContactFormFieldKind) }}>
          <option value={ADD}>{t('fields.add')}</option>
          {addable.map((kind) => <option key={kind} value={kind}>{t(`fields.kinds.${kind}`)}</option>)}
        </Select>
      ) : null}
    </div>
  )
}
