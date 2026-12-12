import { useTranslation } from 'react-i18next'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'

type Definition = {
  type: string
  title?: string
  properties?: Record<string, Definition>
  required?: string[]
  items?: Definition
  additionalProperties?: boolean
  maxItems?: number
}
const scalarTypes = ['string', 'number', 'integer', 'boolean']
/** A bounded structured definition editor; no executable or remotely resolved schema input. */
export const CrmJsonSchemaBuilder = ({
  value,
  onChange,
  disabled,
  errors = {},
  onErrorClear,
  depth = 0,
  path = '',
}: {
  value: Definition
  onChange: (value: Definition) => void
  disabled: boolean
  errors?: Record<string, string | undefined>
  onErrorClear?: (name: string) => void
  depth?: number
  path?: string
}) => {
  const { t } = useTranslation('commsCrm')
  const properties = Object.entries(value.properties ?? {})
  const replace = (index: number, key: string, definition: Definition) => {
    const rows = properties.map((entry, position) =>
      position === index ? ([key, definition] as const) : entry,
    )
    onChange({
      ...value,
      properties: Object.fromEntries(rows),
      required: (value.required ?? []).map((name) => (name === properties[index]?.[0] ? key : name)),
    })
  }
  return (
    <fieldset className="grid gap-3 border-l border-[color:var(--sep)] pl-3" disabled={disabled}>
      <FormField label={t('profiles.json.valueType')}>
        <Select
          value={value.type}
          onChange={(event) =>
            onChange(
              event.target.value === 'object'
                ? { type: 'object', properties: {}, additionalProperties: false, required: [] }
                : event.target.value === 'array'
                  ? { type: 'array', maxItems: 50, items: { type: 'string' } }
                  : { type: event.target.value },
            )
          }
        >
          {[...scalarTypes, ...(depth < 3 ? ['object', 'array'] : [])].map((type) => (
            <option key={type} value={type}>
              {t(`profiles.json.types.${type}`)}
            </option>
          ))}
        </Select>
      </FormField>
      {value.type === 'object' ? (
        <>
          {properties.map(([key, definition], index) => (
            <div className="grid gap-3" key={index}>
              <div className="grid gap-2 sm:grid-cols-2">
                <FormField error={errors[`json:${path}${index}:key`]} label={t('profiles.json.key')}>
                  <Input
                    name={`json:${path}${index}:key`}
                    required
                    pattern="[a-z][a-z0-9_]*"
                    maxLength={63}
                    value={key}
                    onChange={(event) => {
                      onErrorClear?.(`json:${path}${index}:key`)
                      replace(index, event.target.value, definition)
                    }}
                  />
                </FormField>
                <FormField error={errors[`json:${path}${index}:title`]} label={t('profiles.json.label')}>
                  <Input
                    name={`json:${path}${index}:title`}
                    required
                    maxLength={200}
                    value={definition.title ?? key}
                    onChange={(event) => {
                      onErrorClear?.(`json:${path}${index}:title`)
                      replace(index, key, { ...definition, title: event.target.value })
                    }}
                  />
                </FormField>
                <FormField label={t('import.required')}>
                  <Select
                    value={String(value.required?.includes(key) === true)}
                    onChange={(event) =>
                      onChange({
                        ...value,
                        required:
                          event.target.value === 'true'
                            ? [...(value.required ?? []), key]
                            : value.required?.filter((name) => name !== key),
                      })
                    }
                  >
                    <option value="false">{t('fields.no')}</option>
                    <option value="true">{t('fields.yes')}</option>
                  </Select>
                </FormField>
                <button
                  className="admin-button admin-button-secondary self-end"
                  type="button"
                  onClick={() =>
                    onChange({
                      ...value,
                      properties: Object.fromEntries(properties.filter((_, position) => position !== index)),
                      required: value.required?.filter((name) => name !== key),
                    })
                  }
                >
                  {t('fields.remove')}
                </button>
              </div>
              <CrmJsonSchemaBuilder
                disabled={disabled}
                depth={depth + 1}
                errors={errors}
                onErrorClear={onErrorClear}
                path={`${path}${index}.`}
                value={definition}
                onChange={(next) => replace(index, key, { ...next, title: definition.title })}
              />
            </div>
          ))}
          <button
            className="admin-button admin-button-secondary justify-self-start"
            disabled={properties.length >= 20}
            type="button"
            onClick={() =>
              onChange({
                ...value,
                properties: {
                  ...value.properties,
                  [`field_${properties.length + 1}`]: { type: 'string', title: '' },
                },
              })
            }
          >
            {t('profiles.json.add')}
          </button>
        </>
      ) : value.type === 'array' ? (
        <CrmJsonSchemaBuilder
          disabled={disabled}
          depth={depth + 1}
          errors={errors}
          onErrorClear={onErrorClear}
          path={`${path}items.`}
          value={value.items ?? { type: 'string' }}
          onChange={(items) => onChange({ ...value, items })}
        />
      ) : null}
    </fieldset>
  )
}
