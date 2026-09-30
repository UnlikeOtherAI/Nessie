import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { CrmFieldDefinitionSchema, clientJsonForm, type CrmField, type CrmObject } from '@nessie/schemas'
import { useCrmAction } from '../../../../facades/comms-crm/records'
import { Dialog } from '../../../shared/Dialog'
import { FormField } from '../../../shared/FormField'
import { Input, Select, Textarea } from '../../../shared/FormControls'
import { Notice } from '../../../primitives/Notice'
import { useCrmCatalog } from '../../../../facades/comms-crm/profiles'
import { CrmJsonSchemaBuilder } from './CrmJsonSchemaBuilder'
import { CrmMutationFeedback } from './CrmMutationFeedback'

const TYPES = [
  'text',
  'textarea',
  'number',
  'boolean',
  'date',
  'datetime',
  'email',
  'phone',
  'url',
  'select',
  'personal_name',
  'location',
  'currency',
  'hours',
  'json',
  'reference',
  'decimal',
] as const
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
  const [key, setKey] = useState(field?.key ?? '')
  const [label, setLabel] = useState(field?.label ?? '')
  const [description, setDescription] = useState(field?.description ?? '')
  const [type, setType] = useState<(typeof TYPES)[number]>(
    field?.type === 'unsupported' ? 'text' : (field?.type ?? 'text'),
  )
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
  const action = useCrmAction(schema, onClose)
  const availableTypes = TYPES.filter((value) =>
    schema.provider === 'deepcrm'
      ? value !== 'textarea' && value !== 'decimal'
      : value !== 'reference' && value !== 'json',
  )
  const frozen = action.pending || action.result?.state === 'confirmation'
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (frozen) return
    const parsed = CrmFieldDefinitionSchema.safeParse({
      key,
      label,
      description,
      type,
      multiple,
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
      <form className="grid gap-4" onSubmit={submit}>
        <CrmMutationFeedback action={action} />
        {invalid ? (
          <Notice role="alert" tone="danger">
            {t('fields.invalid')}
          </Notice>
        ) : null}
        <fieldset className="grid gap-4" disabled={frozen}>
          <FormField label={t('fields.label')} required>
            <Input
              maxLength={schema.provider === 'deepcrm' ? 120 : 200}
              onChange={(event) => setLabel(event.target.value)}
              required
              value={label}
            />
          </FormField>
          <FormField help={t('fields.keyHelp')} label={t('fields.key')} required>
            <Input
              disabled={Boolean(field)}
              maxLength={63}
              onChange={(event) => setKey(event.target.value)}
              pattern="[a-z][a-z0-9_]+"
              required
              value={key}
            />
          </FormField>
          <FormField label={t('fields.description')}>
            <Textarea
              maxLength={schema.provider === 'deepcrm' ? 500 : 2000}
              onChange={(event) => setDescription(event.target.value)}
              rows={2}
              value={description}
            />
          </FormField>
          <FormField label={t('fields.type')}>
            <Select
              disabled={Boolean(field)}
              onChange={(event) => {
                setType(event.target.value as (typeof TYPES)[number])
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
          {!['hours', 'json'].includes(type) &&
          (schema.provider === 'deepcrm' || !['number', 'boolean', 'date', 'datetime'].includes(type)) ? (
            <FormField label={t('fields.multiple')}>
              <Select
                disabled={Boolean(field)}
                onChange={(event) => setMultiple(event.target.value === 'true')}
                value={String(multiple)}
              >
                <option value="false">{t('fields.no')}</option>
                <option value="true">{t('fields.yes')}</option>
              </Select>
            </FormField>
          ) : null}
          {type === 'select' ? (
            <div className="grid gap-3">
              <p className="text-sm font-semibold text-[color:var(--tx)]">{t('fields.options')}</p>
              {options.map((option, index) => (
                <div className="grid gap-2 sm:grid-cols-2" key={index}>
                  <FormField label={t('fields.optionKey', { number: index + 1 })} required>
                    <Input
                      disabled={Boolean(field?.options.some((item) => item.value === option.value))}
                      maxLength={schema.provider === 'deepcrm' ? 63 : 200}
                      pattern={schema.provider === 'deepcrm' ? '[a-z][a-z0-9_]{1,62}' : undefined}
                      onChange={(event) =>
                        setOptions(
                          options.map((item, position) =>
                            position === index ? { ...item, value: event.target.value } : item,
                          ),
                        )
                      }
                      required
                      value={option.value}
                    />
                  </FormField>
                  <FormField label={t('fields.optionLabel', { number: index + 1 })} required>
                    <Input
                      maxLength={schema.provider === 'deepcrm' ? 120 : 200}
                      onChange={(event) =>
                        setOptions(
                          options.map((item, position) =>
                            position === index ? { ...item, label: event.target.value } : item,
                          ),
                        )
                      }
                      required
                      value={option.label}
                    />
                  </FormField>
                </div>
              ))}
              <button
                className="admin-button admin-button-secondary justify-self-start"
                onClick={() => setOptions([...options, { value: '', label: '' }])}
                type="button"
              >
                {t('fields.addOption')}
              </button>
            </div>
          ) : null}
          {type === 'reference' ? (
            <FormField label={t('profiles.targetObjects')} required>
              <Select
                disabled={Boolean(field)}
                multiple
                value={targets}
                onChange={(event) =>
                  setTargets(Array.from(event.target.selectedOptions).map((option) => option.value))
                }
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
              onChange={(value) => setJsonSchema(value as typeof jsonSchema)}
            />
          ) : null}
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
