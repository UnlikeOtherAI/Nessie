import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CONTACT_FORM_LIMITS,
  type ContactFormField,
  type ContactFormFieldKind,
  type NewsletterSignupProperty,
  type UiLanguage,
} from '@nessie/schemas'

import { Icon } from '../../../primitives/icons'
import { Switch } from '../../../primitives/Switch'
import { Input, Select, Textarea } from '../../../shared/FormControls'
import { ADDABLE_KINDS, contactDefaultWords, contactTagFor, isChoiceKind, optionsFromLines } from './contact-form-model'

const ADD = '__add__'
const KEPT = ''

const iconButton = 'inline-flex h-8 w-8 items-center justify-center rounded text-[color:var(--tx3)] '
  + 'hover:bg-[color:var(--main-hover)] hover:text-[color:var(--tx)] disabled:opacity-40'

/**
 * The fields a contact form asks for, in the order it shows them. Each says
 * what to call it, what kind of answer it takes, where the answer goes (a
 * CRM property, or kept with the message only), and whether it is required.
 * A dropdown, radio buttons or several tick boxes list their options, one
 * per line. The email field cannot be removed, retyped or made optional; the
 * marketing tick box can never be required, and is added once. Labels and
 * options save when the person leaves them; everything else as it changes.
 */
export const ContactFieldsEditor = ({ disabled = false, fields, language, onChange, properties }: {
  disabled?: boolean
  fields: readonly ContactFormField[]
  language: UiLanguage
  /** Writes the whole list; rejects with the server's refusal. */
  onChange: (fields: ContactFormField[]) => void
  properties: readonly NewsletterSignupProperty[]
}) => {
  const { t } = useTranslation('contactForms')
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const words = contactDefaultWords(language)
  const taken = new Set(fields.map((field) => field.tag))
  const writable = properties.filter((property) => property.identity !== 'email')
  const replace = (index: number, patch: Partial<ContactFormField>) =>
    onChange(fields.map((field, at) => (at === index ? { ...field, ...patch } : field)))
  const move = (index: number, by: -1 | 1) => {
    const target = index + by
    if (target < 0 || target >= fields.length) return
    const next = [...fields]
    const [moved] = next.splice(index, 1)
    if (moved) next.splice(target, 0, moved)
    onChange(next)
  }
  const add = (kind: ContactFormFieldKind) => {
    if (fields.length >= CONTACT_FORM_LIMITS.fieldsPerForm) return
    const label = kind === 'consent' ? words.defaults.consent : t(`fields.kinds.${kind}`)
    onChange([...fields, {
      help: '', kind, label,
      options: isChoiceKind(kind) ? optionsFromLines(t('fields.sampleOptions')) : [],
      propertyKey: null, required: false, tag: contactTagFor(kind, taken),
    }])
  }
  const draftKey = (tag: string, part: 'label' | 'options') => `${tag}:${part}`
  const commit = (index: number, field: ContactFormField, part: 'label' | 'options') => {
    const key = draftKey(field.tag, part)
    const text = drafts[key]
    setDrafts(({ [key]: _own, ...rest }) => rest)
    if (text === undefined) return
    if (part === 'label' && text.trim() && text.trim() !== field.label) replace(index, { label: text.trim() })
    if (part === 'options') {
      const options = optionsFromLines(text)
      if (options.length > 0) replace(index, { options })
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
                    onBlur={() => commit(index, field, 'label')}
                    onChange={(event) => setDrafts((current) => ({ ...current, [draftKey(field.tag, 'label')]: event.target.value }))}
                    onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commit(index, field, 'label') } }}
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
                      onChange={(event) => {
                        const kind = event.target.value as ContactFormFieldKind
                        replace(index, {
                          kind,
                          options: isChoiceKind(kind)
                            ? (field.options.length > 0 ? field.options : optionsFromLines(t('fields.sampleOptions'))) : [],
                        })
                      }}>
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
                      onChange={(event) => replace(index, { propertyKey: event.target.value || null })}>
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
                  <Textarea disabled={disabled} onBlur={() => commit(index, field, 'options')} rows={Math.min(6, Math.max(2, field.options.length))}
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
                        onChange={(checked) => replace(index, { required: checked })} />
                    </>
                  )}
                </span>
                <span className="flex items-center">
                  <button aria-label={t('fields.moveUp', { label: field.label })} className={iconButton}
                    disabled={disabled || index === 0} onClick={() => move(index, -1)} type="button">
                    <Icon name="arrowUp" size="sm" />
                  </button>
                  <button aria-label={t('fields.moveDown', { label: field.label })} className={iconButton}
                    disabled={disabled || index === fields.length - 1} onClick={() => move(index, 1)} type="button">
                    <Icon name="arrowDown" size="sm" />
                  </button>
                  <button aria-label={t('fields.remove', { label: field.label })} className={iconButton}
                    disabled={disabled || email} onClick={() => onChange(fields.filter((_field, at) => at !== index))} type="button">
                    <Icon name="x" size="sm" />
                  </button>
                </span>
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
