import type { Ref } from 'react'
import type { ConnectionField } from '@nessie/schemas'

import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { connectionFieldHelp, connectionFieldLabel } from './connection-field-copy'

/**
 * The inputs for an app's connection fields: what a person enters besides the
 * credential when the app lives at their own address (a Freshdesk subdomain,
 * an Odoo server). One implementation serves the Apps connect dialog and the
 * chat connection card. Each field's words come from its kind; its
 * placeholder is the field's example value.
 */
export const ConnectionFieldInputs = ({
  appName,
  disabled,
  errors,
  fields,
  firstFieldRef,
  help,
  onChange,
  values,
}: {
  appName: string
  disabled?: boolean
  errors: Readonly<Record<string, string>>
  fields: readonly ConnectionField[]
  firstFieldRef?: Ref<HTMLInputElement>
  help?: Readonly<Record<string, string>>
  onChange: (key: string, value: string) => void
  values: Readonly<Record<string, string>>
}) => (
  <>
    {fields.map((field, index) => (
      <FormField
        error={errors[field.key]}
        help={help?.[field.key] ?? connectionFieldHelp(field, appName)}
        key={field.key}
        label={connectionFieldLabel(field, appName)}
        required={field.required}
      >
        <Input
          autoCapitalize="none"
          autoComplete="off"
          data-testid={`connection-field-${field.key}`}
          disabled={disabled}
          inputMode={field.kind === 'server_url' ? 'url' : field.kind === 'account_email' ? 'email' : undefined}
          maxLength={field.kind === 'server_url' ? 2048 : 253}
          onChange={(event) => onChange(field.key, event.target.value)}
          placeholder={field.example}
          ref={index === 0 ? firstFieldRef : undefined}
          spellCheck={false}
          type={field.kind === 'server_url' ? 'url' : field.kind === 'account_email' ? 'email' : 'text'}
          value={values[field.key] ?? ''}
        />
      </FormField>
    ))}
  </>
)
