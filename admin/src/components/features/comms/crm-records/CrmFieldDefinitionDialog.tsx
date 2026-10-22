import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { CrmFieldDefinitionSchema, clientJsonForm, type CrmField, type CrmObject } from '@nessie/schemas'
import { useCrmAction } from '../../../../facades/comms-crm/records'
import { Checkbox } from '../../../primitives/Checkbox'
import { Dialog } from '../../../shared/Dialog'
import { FormField } from '../../../shared/FormField'
import { Input, Select, Textarea } from '../../../shared/FormControls'
import { Notice } from '../../../primitives/Notice'
import { useCrmCatalog } from '../../../../facades/comms-crm/profiles'
import { CrmJsonSchemaBuilder } from './CrmJsonSchemaBuilder'
import { CrmMutationFeedback } from './CrmMutationFeedback'

/** The everyday types first, then the structured ones a person rarely needs. */
const TYPES = [
  'text', 'textarea', 'number', 'boolean', 'date', 'datetime', 'email', 'phone', 'url', 'select',
  'personal_name', 'location', 'currency', 'hours', 'decimal', 'reference', 'json',
] as const
type FieldType = (typeof TYPES)[number]

/** A key the CRM accepts, made from what a person typed: letters, digits and underscores, starting with a letter. */
export const fieldKeyFromLabel = (label: string, maxLength = 63): string => {
  const slug = label
    .normalize('NFD')
    .replace(/[̀-ͯ]/gu, '')
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/gu, '_')
    .replace(/^_+|_+$/gu, '')
  const keyed = /^[a-z]/u.test(slug) ? slug : slug ? `f_${slug}` : ''
  return keyed.slice(0, maxLength).replace(/_+$/u, '')
}

/** Choice keys from their labels, each unique among the choices already there. */
const choiceKey = (label: string, taken: Set<string>, maxLength: number): string => {
  const base = fieldKeyFromLabel(label, maxLength - 3) || 'choice'
  let key = base
  for (let count = 2; taken.has(key); count++) key = `${base}_${count}`
  return key
}

/**
 * Add or edit a custom field as a person thinks of it: what it is called,
 * what kind of value it holds, and its choices by name. The key the CRM
 * stores the field under is made from the label and shown under Technical
 * details for the one person who needs it; it never changes afterwards.
 */
export const CrmFieldDefinitionDialog = ({
  schema,
  field,
  onClose,
}: {
  schema: CrmObject
  field?: CrmField
  onClose: () => void
}) => {
  const { t } = useTranslation('commsCrm')
  const { t: commonT } = useTranslation('common')
  const deepcrm = schema.provider === 'deepcrm'
  const keyLength = 63
  const [label, setLabel] = useState(field?.label ?? '')
  const [keyEdited, setKeyEdited] = useState(Boolean(field))
  const [key, setKey] = useState(field?.key ?? '')
  const [description, setDescription] = useState(field?.description ?? '')
  const [type, setType] = useState<FieldType>(field?.type === 'unsupported' ? 'text' : (field?.type ?? 'text'))
  const [multiple, setMultiple] = useState(field?.multiple ?? false)
  const [options, setOptions] = useState(field?.options ?? [])
  const catalog = useCrmCatalog(schema)
  const [targets, setTargets] = useState(field?.targetObjectIds ?? [])
  const [jsonSchema, setJsonSchema] = useState({
    type: 'object',
    properties: {},
    required: [],
    additionalProperties: false,
  })
  const [invalid, setInvalid] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | undefined>>({})
  const action = useCrmAction(schema, onClose)
  const availableTypes = TYPES.filter((value) =>
    deepcrm ? value !== 'textarea' && value !== 'decimal' : value !== 'reference' && value !== 'json',
  )
  const frozen = action.pending || action.result?.state === 'confirmation'
  const optionKeyLength = deepcrm ? 63 : 200
  const fixedOption = (value: string) => Boolean(field?.options.some((item) => item.value === value))
  const canBeMultiple = !['hours', 'json'].includes(type)
    && (deepcrm || !['number', 'boolean', 'date', 'datetime'].includes(type))

  const changeLabel = (next: string) => {
    setLabel(next)
    if (!keyEdited) setKey(fieldKeyFromLabel(next, keyLength))
  }
  const changeOptionLabel = (index: number, next: string) =>
    setOptions((current) => {
      const taken = new Set(current.filter((_, position) => position !== index).map((item) => item.value))
      return current.map((item, position) => position !== index ? item : {
        ...item, label: next,
        value: fixedOption(item.value) ? item.value : choiceKey(next, taken, optionKeyLength),
      })
    })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (frozen) return
    const errors: Record<string, string> = {}
    for (const control of Array.from(event.currentTarget.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[name]'))) {
      if (!control.validity.valid) errors[control.name] = control.validity.valueMissing ? commonT('required') : t('fields.invalid')
    }
    if (type === 'select' && options.length === 0) errors.options = commonT('required')
    if (type === 'reference' && !targets.length) errors.targets = commonT('required')
    setFieldErrors(errors)
    if (Object.keys(errors).length) { setInvalid(false); return }
    const parsed = CrmFieldDefinitionSchema.safeParse({
      key,
      label,
      description,
      type,
      multiple: canBeMultiple && multiple,
      options,
      ...(type === 'reference' ? { targetObjectIds: targets } : {}),
      ...(type === 'json' ? { config: field?.config ?? { schema: jsonSchema } } : {}),
    })
    if (
      !parsed.success ||
      new Set(options.map((option) => option.value)).size !== options.length ||
      (type === 'select' && options.length === 0) ||
      (type === 'reference' && !targets.length) ||
      (type === 'json' && !clientJsonForm(field?.config?.schema ?? jsonSchema))
    ) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    void action.run({
      method: field ? 'put' : 'post',
      path: `/fields${field ? `/${encodeURIComponent(field.key)}` : ''}`,
      body: {
        authorityVersion: schema.authorityVersion,
        schemaVersion: schema.schemaVersion,
        field: parsed.data,
      },
    })
  }
  return (
    <Dialog
      dismissDisabled={action.pending}
      onClose={onClose}
      open
      title={t(field ? 'fields.edit' : 'fields.add')}
    >
    <form className="grid gap-4" noValidate onSubmit={submit}>
        <CrmMutationFeedback action={action} />
        {invalid ? (
          <Notice role="alert" tone="danger">
            {t('fields.invalid')}
          </Notice>
        ) : null}
        <fieldset className="grid gap-4" disabled={frozen}>
          <FormField error={fieldErrors.label} label={t('fields.label')} required>
            <Input
              maxLength={deepcrm ? 120 : 200}
              name="label"
              onChange={(event) => {
                setFieldErrors((current) => ({ ...current, label: undefined }))
                changeLabel(event.target.value)
              }}
              required
              value={label}
            />
          </FormField>
          <FormField help={field ? t('fields.typeFixed') : undefined} label={t('fields.type')}>
            <Select
              disabled={Boolean(field)}
              onChange={(event) => {
                setType(event.target.value as FieldType)
                setMultiple(false)
              }}
              value={type}
            >
              {availableTypes.map((value) => (
                <option key={value} value={value}>
                  {t(`fields.types.${value}`)}
                </option>
              ))}
            </Select>
          </FormField>
          {canBeMultiple ? (
            <Checkbox
              checked={multiple}
              disabled={Boolean(field)}
              label={t('fields.multipleLabel')}
              onChange={setMultiple}
            />
          ) : null}
          {type === 'select' ? (
            <FormField error={fieldErrors.options} label={t('fields.options')} required>
              <div className="grid gap-2">
              {options.map((option, index) => (
                <div className="flex items-center gap-2" key={index}>
                  <FormField error={fieldErrors[`option:${index}`]} label={t('fields.optionLabel', { number: index + 1 })}>
                  <Input
                    aria-label={t('fields.optionLabel', { number: index + 1 })}
                    maxLength={deepcrm ? 120 : 200}
                    name={`option:${index}`}
                    onChange={(event) => { setFieldErrors((current) => ({ ...current, [`option:${index}`]: undefined, options: undefined })); changeOptionLabel(index, event.target.value) }}
                    required
                    value={option.label}
                  />
                  </FormField>
                  {fixedOption(option.value) ? null : (
                    <button
                      aria-label={t('fields.removeValue', { number: index + 1 })}
                      className="admin-button admin-button-secondary admin-button-compact"
                      onClick={() => setOptions(options.filter((_, position) => position !== index))}
                      type="button"
                    >
                      {t('fields.remove')}
                    </button>
                  )}
                </div>
              ))}
              <button
                className="admin-button admin-button-secondary justify-self-start"
                onClick={() => { setFieldErrors((current) => ({ ...current, options: undefined })); setOptions([...options, { value: '', label: '' }]) }}
                type="button"
              >
                {t('fields.addOption')}
              </button>
              </div>
            </FormField>
          ) : null}
          {type === 'reference' ? (
            <FormField error={fieldErrors.targets} help={t('fields.targetObjectsHelp')} label={t('profiles.targetObjects')} required>
              <Select
                disabled={Boolean(field)}
                multiple
                name="targets"
                required
                value={targets}
                onChange={(event) => {
                  setFieldErrors((current) => ({ ...current, targets: undefined }))
                  setTargets(Array.from(event.target.selectedOptions).map((option) => option.value))
                }}
              >
                {catalog.data?.objects.map((object) => (
                  <option key={object.id} value={object.id}>
                    {object.label}
                  </option>
                ))}
              </Select>
            </FormField>
          ) : type === 'json' ? (
            <CrmJsonSchemaBuilder
              value={jsonSchema}
              disabled={Boolean(field) || frozen}
              errors={fieldErrors}
              onErrorClear={(name) => setFieldErrors((current) => ({ ...current, [name]: undefined }))}
              onChange={(value) => setJsonSchema(value as typeof jsonSchema)}
            />
          ) : null}
          <FormField help={t('fields.descriptionHelp')} label={t('fields.description')}>
            <Textarea
              maxLength={deepcrm ? 500 : 2000}
              onChange={(event) => setDescription(event.target.value)}
              rows={2}
              value={description}
            />
          </FormField>
          <details className="grid gap-3" open={field ? undefined : invalid || undefined}>
            <summary className="cursor-pointer text-sm font-medium text-[color:var(--lnk)] hover:underline">
              {t('fields.technical')}
            </summary>
            <FormField error={fieldErrors.key} help={t(field ? 'fields.keyFixed' : 'fields.keyHelp')} label={t('fields.key')} required>
              <Input
                autoCapitalize="off"
                autoComplete="off"
                disabled={Boolean(field)}
                maxLength={keyLength}
                mono
                name="key"
                onChange={(event) => {
                  setKeyEdited(true)
                  setKey(event.target.value)
                  setFieldErrors((current) => ({ ...current, key: undefined }))
                }}
                pattern="[a-z][a-z0-9_]+"
                required
                spellCheck={false}
                value={key}
              />
            </FormField>
            {type === 'select' && options.length > 0 ? (
              <p className="text-xs text-[color:var(--tx3)]">
                {t('fields.optionKeys', { keys: options.map((option) => option.value).filter(Boolean).join(', ') })}
              </p>
            ) : null}
          </details>
        </fieldset>
        <div className="flex justify-end gap-2">
          <button
            className="admin-button admin-button-secondary"
            disabled={action.pending}
            onClick={onClose}
            type="button"
          >
            {t('fields.cancel')}
          </button>
          <button
            className="admin-button admin-button-primary"
            disabled={action.pending || action.result?.state === 'confirmation'}
            type="submit"
          >
            {t(action.pending ? 'fields.saving' : 'fields.save')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
