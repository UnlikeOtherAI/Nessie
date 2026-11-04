import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  OUTREACH_BUILTIN_MERGE_KEYS,
  OUTREACH_MERGE_KEY_PATTERN,
  type MessageTemplate,
  type OutreachMergeField,
} from '@nessie/schemas'

import { useUpdateOutreachTemplate } from '../../../../facades/comms-outreach-templates/hooks'
import { Input, Select } from '../../../shared/FormControls'
import { FormError } from '../../../shared/FormActions'
import { Section } from '../../../shared/PageBody'
import { useTemplateRefusal } from './template-errors'

/** A field's key from the name a person gives it: lowercase letters, digits and underscores. */
export const mergeKeyFor = (label: string): string => label.normalize('NFKD').replace(/[̀-ͯ]/gu, '')
  .toLowerCase().replace(/[^a-z0-9]+/gu, '_').replace(/^[^a-z]+|_+$/gu, '').slice(0, 40)

/**
 * The values a template's wording may name besides the person's name: one
 * set on each batch, or one read from a CRM field as the person sending. A
 * field shows as `{{key}}` in the wording.
 */
export const FieldsSection = ({ canWrite, template }: { canWrite: boolean; template: MessageTemplate }) => {
  const { t } = useTranslation('outreachTemplates')
  const refusal = useTemplateRefusal()
  const update = useUpdateOutreachTemplate()
  const [label, setLabel] = useState('')
  const [source, setSource] = useState<'custom' | 'crm'>('custom')
  const [attribute, setAttribute] = useState('')
  const [error, setError] = useState('')
  const key = mergeKeyFor(label)
  const taken = [...OUTREACH_BUILTIN_MERGE_KEYS, ...template.mergeFields.map((field) => field.key)] as string[]
  const ready = OUTREACH_MERGE_KEY_PATTERN.test(key) && !taken.includes(key)
    && (source === 'custom' || /^[A-Za-z0-9_.-]{1,80}$/u.test(attribute.trim()))

  const save = (mergeFields: OutreachMergeField[]) => {
    setError('')
    return update.mutateAsync({ id: template.id, patch: { mergeFields } })
      .catch((failure: unknown) => { setError(refusal(failure, t('fields.failed'))); throw failure })
  }
  const add = (event: FormEvent) => {
    event.preventDefault()
    if (!ready) return
    void save([...template.mergeFields, { key, label: label.trim(),
      source: source === 'custom' ? 'custom' : `crm:${attribute.trim()}` }])
      .then(() => { setLabel(''); setAttribute('') }, () => undefined)
  }

  return (
    <Section description={t('fields.lead')} title={t('fields.title')}>
      <ul className="grid gap-1 text-sm">
        {OUTREACH_BUILTIN_MERGE_KEYS.map((builtin) => (
          <li className="flex flex-wrap items-center gap-2" key={builtin}>
            <code className="rounded bg-[color:var(--overlay-weak)] px-1.5">{`{{${builtin}}}`}</code>
            <span className="text-[color:var(--tx2)]">{t(`fields.builtin.${builtin}`)}</span>
          </li>
        ))}
        {template.mergeFields.map((field) => (
          <li className="flex flex-wrap items-center gap-2" key={field.key}>
            <code className="rounded bg-[color:var(--overlay-weak)] px-1.5">{`{{${field.key}}}`}</code>
            <span>{field.label}</span>
            <span className="text-[color:var(--tx3)]">
              {field.source.startsWith('crm:') ? t('fields.fromCrm', { attribute: field.source.slice(4) })
                : field.source === 'contact:first_name' ? t('fields.builtin.first_name')
                  : field.source === 'contact:name' ? t('fields.builtin.name') : t('fields.perBatch')}
            </span>
            {canWrite ? (
              <button className="comms-text-button" disabled={update.isPending}
                onClick={() => void save(template.mergeFields.filter((entry) => entry.key !== field.key))
                  .catch(() => undefined)}
                type="button">{t('fields.remove')}</button>
            ) : null}
          </li>
        ))}
      </ul>
      {canWrite ? (
        <form className="flex flex-wrap items-end gap-2" noValidate onSubmit={add}>
          <label className="grid gap-1 text-sm">
            <span>{t('fields.name')}</span>
            <Input maxLength={60} onChange={(event) => setLabel(event.target.value)} size="compact" value={label} />
          </label>
          <label className="grid gap-1 text-sm">
            <span>{t('fields.source')}</span>
            <Select onChange={(event) => setSource(event.target.value as 'crm' | 'custom')} size="compact" value={source}>
              <option value="custom">{t('fields.perBatch')}</option>
              <option value="crm">{t('fields.crm')}</option>
            </Select>
          </label>
          {source === 'crm' ? (
            <label className="grid gap-1 text-sm">
              <span>{t('fields.attribute')}</span>
              <Input maxLength={80} onChange={(event) => setAttribute(event.target.value)} size="compact"
                value={attribute} />
            </label>
          ) : null}
          <button className="admin-button admin-button-secondary admin-button-compact"
            disabled={!ready || update.isPending} type="submit">
            {key ? t('fields.addNamed', { key }) : t('fields.add')}
          </button>
        </form>
      ) : null}
      <FormError>{error}</FormError>
    </Section>
  )
}
