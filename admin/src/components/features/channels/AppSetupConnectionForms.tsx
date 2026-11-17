import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConnectionField, ConnectionFieldValues } from '@nessie/schemas'

import { useTranscriptRowRetention } from '../../primitives/transcript-row-state'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { ConnectionFieldInputs } from '../apps/ConnectionFieldInputs'
import { checkConnectionFields } from '../apps/connection-field-copy'
import { appText } from '../../../i18n/apps'

/**
 * The connection card's forms for an app's connection fields, built on the
 * same `ConnectionFieldInputs` the Apps connect dialog uses. The key form asks
 * for the fields and the key together; the sign-in form asks where an OAuth
 * app signs in before its sign-in opens.
 */

const without = (errors: Record<string, string>, key: string): Record<string, string> =>
  Object.fromEntries(Object.entries(errors).filter(([name]) => name !== key))

/** An app's key, with its connection fields above it. The key is cleared as soon as it is sent. */
export const AppSetupKeyForm = ({
  appName,
  fields,
  initialValues,
  onSubmit,
  pending,
  refusedFields,
}: {
  appName: string
  fields: readonly ConnectionField[]
  /** Values already typed before connecting, shown filled. */
  initialValues?: Readonly<Record<string, string>>
  onSubmit: (secret: string, connectionFields: ConnectionFieldValues | undefined) => void
  pending: boolean
  /** The server's refusal of the last submission, by field. */
  refusedFields?: Readonly<Record<string, string>> | null
}) => {
  const { t } = useTranslation('channels')
  const { t: commonT } = useTranslation('common')
  const [secret, setSecret] = useState('')
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...initialValues }))
  const [errors, setErrors] = useState<Record<string, string>>({})
  // A refusal shows until the person edits that field.
  const [edited, setEdited] = useState<ReadonlySet<string>>(new Set())
  const stillRefused = Object.entries(refusedFields ?? {}).filter(([key]) => !edited.has(key))
  const shown = { ...Object.fromEntries(stillRefused), ...errors }
  useTranscriptRowRetention(Boolean(secret) || pending)
  return (
    <form
      className="mt-3 grid gap-2"
      data-testid="app-setup-key-form"
      noValidate
      onClick={(event) => event.stopPropagation()}
      onSubmit={(event) => {
        event.preventDefault(); event.stopPropagation()
        const checked = checkConnectionFields(fields, values, appName)
        const next = { ...checked.errors, ...(!secret.trim() ? { secret: commonT('required') } : {}) }
        setErrors(next)
        if (Object.keys(next).length) return
        setEdited(new Set())
        const value = secret
        setSecret('')
        onSubmit(value, fields.length ? checked.values : undefined)
      }}
    >
      <ConnectionFieldInputs
        appName={appName}
        disabled={pending}
        errors={shown}
        fields={fields}
        onChange={(key, value) => {
          setValues((current) => ({ ...current, [key]: value }))
          setErrors((current) => without(current, key))
          setEdited((current) => new Set([...current, key]))
        }}
        values={values}
      />
      <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
        {/* The same words as the Apps key dialog, so a person meets one name for one thing. */}
        <FormField className="min-w-0" error={shown.secret} label={appText('secret.keyLabel')} required>
          <Input type="password" autoComplete="off" value={secret} disabled={pending} required
            onChange={(event) => { setErrors((current) => without(current, 'secret')); setSecret(event.target.value) }} />
        </FormField>
        <button type="submit" className="admin-button admin-button-primary self-end" disabled={pending}>
          {t('child.appSetup.saveKey')}
        </button>
      </div>
    </form>
  )
}

/** Where an app signs in or lives, asked before it connects. */
export const AppSetupSignInFields = ({
  appName,
  fields,
  onChange,
  onSubmit,
  pending,
  refusedFields,
  values,
}: {
  appName: string
  fields: readonly ConnectionField[]
  onChange: (key: string, value: string) => void
  onSubmit: (connectionFields: ConnectionFieldValues) => void
  pending: boolean
  /** The server's refusal of the last submission, by field, shown until the person edits it. */
  refusedFields?: Readonly<Record<string, string>> | null
  values: Readonly<Record<string, string>>
}) => {
  const { t } = useTranslation('channels')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [edited, setEdited] = useState<ReadonlySet<string>>(new Set())
  const shown = { ...Object.fromEntries(Object.entries(refusedFields ?? {}).filter(([key]) => !edited.has(key))),
    ...errors }
  useTranscriptRowRetention(Object.values(values).some(Boolean) || pending)
  return (
    <form
      className="mt-3 grid gap-2"
      data-testid="app-setup-sign-in-fields"
      noValidate
      onClick={(event) => event.stopPropagation()}
      onSubmit={(event) => {
        event.preventDefault(); event.stopPropagation()
        const checked = checkConnectionFields(fields, values, appName)
        setErrors(checked.errors)
        if (Object.keys(checked.errors).length) return
        setEdited(new Set())
        onSubmit(checked.values)
      }}
    >
      <ConnectionFieldInputs
        appName={appName}
        disabled={pending}
        errors={shown}
        fields={fields}
        onChange={(key, value) => {
          onChange(key, value)
          setErrors((current) => without(current, key))
          setEdited((current) => new Set([...current, key]))
        }}
        values={values}
      />
      <div>
        <button className="admin-button admin-button-primary" disabled={pending} type="submit">
          {t('child.appSetup.continueToSignIn', { name: appName })}
        </button>
      </div>
    </form>
  )
}
