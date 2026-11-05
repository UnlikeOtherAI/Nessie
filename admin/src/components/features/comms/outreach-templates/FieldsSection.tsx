import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  OUTREACH_BUILTIN_MERGE_KEYS,
  OUTREACH_MERGE_KEY_PATTERN,
  isOutreachCrmField,
  type MessageTemplate,
  type OutreachMergeField,
} from '@nessie/schemas'

import { useUpdateOutreachTemplate } from '../../../../facades/comms-outreach-templates/hooks'
import { useCustomerAuthorities } from '../../../../facades/comms-crm/hooks'
import { useCrmRecordSchemas } from '../../../../facades/comms-crm/records'
import { Input, Select } from '../../../shared/FormControls'
import { FormError } from '../../../shared/FormActions'
import { Section } from '../../../shared/PageBody'
import { FormField } from '../../../shared/FormField'
import { QueryState } from '../../../shared/QueryState'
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
  const { t: common } = useTranslation('common')
  const { t: crmWords } = useTranslation('commsCrm')
  const refusal = useTemplateRefusal()
  const update = useUpdateOutreachTemplate()
  const [label, setLabel] = useState('')
  const [source, setSource] = useState<'custom' | 'crm'>('custom')
  const [attribute, setAttribute] = useState('')
  const [error, setError] = useState('')
  const [attempted, setAttempted] = useState(false)
  const authorities = useCustomerAuthorities(canWrite && source === 'crm')
  const schemas = useCrmRecordSchemas(canWrite && source === 'crm'
    ? (authorities.data?.authorities ?? []).map((authority) => ({ kind: 'contacts' as const,
      provider: authority.provider, teamId: authority.teamId })) : [])
  const crmFields = [...new Map(schemas.flatMap((query) => query.data?.fields ?? [])
    .filter((field) => isOutreachCrmField(field) && /^[A-Za-z0-9_.-]{1,80}$/u.test(field.key))
    .map((field) => [field.key, field])).values()]
  const schemaQuery = { isLoading: authorities.isLoading || schemas.some((query) => query.isLoading),
    isError: authorities.isError || schemas.some((query) => query.isError),
    refetch: () => Promise.all([authorities.refetch(), ...schemas.map((query) => query.refetch())]) }
  const key = mergeKeyFor(label)
  const taken = [...OUTREACH_BUILTIN_MERGE_KEYS, ...template.mergeFields.map((field) => field.key)] as string[]
  const nameError = !label.trim() ? common('required') : !OUTREACH_MERGE_KEY_PATTERN.test(key)
    ? t('fields.keyInvalid') : taken.includes(key) ? t('fields.keyTaken') : undefined
  const attributeReady = !schemaQuery.isLoading && !schemaQuery.isError
    && crmFields.some((field) => field.key === attribute)
  const ready = !nameError && (source === 'custom' || attributeReady)

  const save = (mergeFields: OutreachMergeField[]) => {
    setError('')
    return update.mutateAsync({ id: template.id, patch: { mergeFields } })
      .catch((failure: unknown) => { setError(refusal(failure, t('fields.failed'))); throw failure })
  }
  const add = (event: FormEvent) => {
    event.preventDefault()
    setAttempted(true)
    if (!ready) return
    void save([...template.mergeFields, { key, label: label.trim(),
      source: source === 'custom' ? 'custom' : `crm:${attribute.trim()}` }])
      .then(() => { setLabel(''); setAttribute(''); setAttempted(false) }, () => undefined)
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
        <form className="grid gap-3" noValidate onSubmit={add}>
          <div className="flex flex-wrap items-start gap-2">
          <FormField className="w-full sm:w-64" error={attempted ? nameError : undefined} label={t('fields.name')}>
            <Input maxLength={60} onChange={(event) => setLabel(event.target.value)} size="compact" value={label} />
          </FormField>
          <FormField className="w-full sm:w-44" label={t('fields.source')}>
            <Select onChange={(event) => setSource(event.target.value as 'crm' | 'custom')} size="compact" value={source}>
              <option value="custom">{t('fields.perBatch')}</option>
              <option value="crm">{t('fields.crm')}</option>
            </Select>
          </FormField>
          {source === 'crm' ? (
            <FormField className="w-full sm:w-56" error={attempted && !attributeReady ? common('required') : undefined}
              label={t('fields.attribute')}>
              <QueryState className="py-0" errorLabel={crmWords('fields.loadFailed')} loadingLabel={crmWords('loading')}
                query={schemaQuery}>
                {() => <Select disabled={crmFields.length === 0} onChange={(event) => setAttribute(event.target.value)}
                  size="compact" value={attributeReady ? attribute : ''}>
                  <option value="">{crmFields.length === 0 ? t('fields.noCrmFields') : common('identitySelect.choose')}</option>
                  {crmFields.map((field) => <option key={field.key} value={field.key}>{field.label}</option>)}
                </Select>}
              </QueryState>
            </FormField>
          ) : null}
          </div>
          <button className="admin-button admin-button-secondary admin-button-compact justify-self-start"
            disabled={update.isPending} type="submit">
            {key ? t('fields.addNamed', { key }) : t('fields.add')}
          </button>
        </form>
      ) : null}
      <FormError>{error}</FormError>
    </Section>
  )
}
