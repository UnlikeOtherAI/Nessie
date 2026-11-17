import { useTranscriptRowRetention } from '../../primitives/transcript-row-state'
import type {
  AppConnectionFailureCode, AppSetupCardPresenter, ConnectionField, ConnectionFieldValues,
} from '@nessie/schemas'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyField } from '../../shared/CopyField'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { ConnectionFieldInputs } from '../apps/ConnectionFieldInputs'
import { checkConnectionFields } from '../apps/connection-field-copy'

/**
 * The parts of an app connection card that an app with its own sign-in client
 * needs: why a sign-in failed, in words with the fix beside them; the form for
 * a person's own API app; and the choice between the organisations a sign-in
 * authorised.
 *
 * Design: docs/plans/2026-10-05-finance-agent/ui.md §5.
 */

/** A failure a person can fix, said plainly. Anything else keeps its raw code in the details fold. */
export const AppSetupFailureNote = ({ app, code }: { app: string; code: AppConnectionFailureCode }) => {
  const { t } = useTranslation('channels')
  return (
    <p className="mt-2 text-sm text-[color:var(--danger)]" data-testid="app-setup-failure" role="alert">
      {t(`child.appSetup.failure.${code}`, { app })}
    </p>
  )
}

/** The value to register in the person's own API app, where they can copy it. */
export const AppSetupRedirectUri = ({ value }: { value: string }) => {
  const { t } = useTranslation('channels')
  return (
    <div className="mt-3" data-testid="app-setup-redirect-uri">
      <CopyField label={t('child.appSetup.ownApp.redirectUri')} value={value} />
    </div>
  )
}

/**
 * A person's own API app: its client id and its secret. The secret is typed
 * into a masked field and held only until the request is sent.
 */
export const AppSetupOwnAppForm = ({
  agentName,
  appName,
  connectionFields = [],
  initialFieldValues = {},
  onSubmit,
  pending,
}: {
  agentName: string
  appName: string
  /** For an app at the customer's own address: where the client was made, asked with it. */
  connectionFields?: readonly ConnectionField[]
  initialFieldValues?: Readonly<Record<string, string>>
  onSubmit: (client: { clientId: string; clientSecret: string; connectionFields?: ConnectionFieldValues }) => void
  pending: boolean
}) => {
  const { t } = useTranslation('channels')
  const { t: commonT } = useTranslation('common')
  const idField = useId()
  const secretField = useId()
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [values, setValues] = useState<Record<string, string>>({ ...initialFieldValues })
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | undefined>>({})

  useTranscriptRowRetention(Boolean(clientId || clientSecret) || pending)

  return (
    <form
      className="mt-3 grid gap-2"
      data-testid="app-setup-own-app"
      noValidate
      onClick={(event) => event.stopPropagation()}
      onSubmit={(event) => {
        event.preventDefault()
        event.stopPropagation()
        const checked = checkConnectionFields(connectionFields, values, appName)
        const errors = {
          ...checked.errors,
          ...(!clientId.trim() ? { clientId: commonT('required') } : {}),
          ...(!clientSecret.trim() ? { clientSecret: commonT('required') } : {}),
        }
        setFieldErrors(errors)
        if (Object.keys(errors).length) return
        const client = {
          clientId: clientId.trim(), clientSecret: clientSecret.trim(),
          ...(connectionFields.length ? { connectionFields: checked.values } : {}),
        }
        // The secret leaves this component with the request and is not kept.
        setClientSecret('')
        onSubmit(client)
      }}
    >
      <ConnectionFieldInputs
        appName={appName}
        disabled={pending}
        errors={Object.fromEntries(Object.entries(fieldErrors)
          .filter((entry): entry is [string, string] => Boolean(entry[1])))}
        fields={connectionFields}
        onChange={(key, value) => {
          setFieldErrors((current) => ({ ...current, [key]: undefined }))
          setValues((current) => ({ ...current, [key]: value }))
        }}
        values={values}
      />
      <FormField error={fieldErrors.clientId} id={idField} label={t('child.appSetup.ownApp.clientId')} required>
        <Input
          autoComplete="off"
          disabled={pending}
          id={idField}
          onChange={(event) => {
            setFieldErrors((current) => ({ ...current, clientId: undefined }))
            setClientId(event.target.value)
          }}
          required
          value={clientId}
        />
      </FormField>
      <FormField error={fieldErrors.clientSecret} help={t('child.appSetup.ownApp.secretNote', { name: agentName })}
        id={secretField} label={t('child.appSetup.ownApp.clientSecret')} required>
        <Input
          autoComplete="off"
          disabled={pending}
          id={secretField}
          onChange={(event) => {
            setFieldErrors((current) => ({ ...current, clientSecret: undefined }))
            setClientSecret(event.target.value)
          }}
          required
          type="password"
          value={clientSecret}
        />
      </FormField>
      <div>
        <button
          className="admin-button admin-button-primary"
          disabled={pending}
          type="submit"
        >
          {t(pending ? 'child.appSetup.ownApp.saving' : 'child.appSetup.ownApp.save')}
        </button>
      </div>
    </form>
  )
}

/** A sign-in that authorised several organisations: which one the agent works in. */
export const AppSetupResources = ({
  agentName,
  onChoose,
  pending,
  resources,
}: {
  agentName: string
  onChoose: (resourceId: string) => void
  pending: boolean
  resources: NonNullable<AppSetupCardPresenter['resources']>
}) => {
  const { t } = useTranslation('channels')
  const label = t('child.appSetup.chooseResource', { name: agentName })
  return (
    <div className="mt-3 grid gap-2" data-testid="app-setup-resources">
      <p className="text-sm text-[color:var(--tx2)]">{label}</p>
      <ul aria-label={label} className="grid gap-1.5">
        {resources.map((resource) => (
          <li key={resource.id}>
            <button
              className="admin-button admin-button-secondary w-full justify-start"
              disabled={pending}
              onClick={(event) => {
                event.stopPropagation()
                onChoose(resource.id)
              }}
              type="button"
            >
              {resource.label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
