import type { ConnectionField, ConnectionFieldValues } from '@nessie/schemas'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useTranscriptRowRetention } from '../../primitives/transcript-row-state'
import { CopyField } from '../../shared/CopyField'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { appText } from '../../../i18n/apps'
import { ConnectionFieldInputs } from './ConnectionFieldInputs'
import { checkConnectionFields } from './connection-field-copy'

/**
 * A person's own sign-in client for an app whose vendor will not register
 * Nessie by itself (ServiceNow, Zoom, a store's own Shopify app): the app they
 * registered, its client id and secret, with the app's connection fields above
 * them. One form for every doorway — the chat card and the Apps connect
 * dialog — so a person meets the same words in both
 * (docs/standards/mcp-connectors.md → "A person's own sign-in client").
 */

export type AppOwnClient = { clientId: string; clientSecret: string; connectionFields?: ConnectionFieldValues }

/** The address to register in the person's own app, where they can copy it. */
export const AppRedirectUri = ({ value }: { value: string }) => (
  <div className="mt-3" data-testid="app-setup-redirect-uri">
    <CopyField label={appText('ownClient.redirectUri')} value={value} />
  </div>
)

export function checkAppClient(connectionFields: readonly ConnectionField[], values: Readonly<Record<string, string>>,
  appName: string, clientId: string, clientSecret: string, required: string) {
  const checked = checkConnectionFields(connectionFields, values, appName)
  const errors = {
    ...checked.errors,
    ...(!clientId.trim() ? { clientId: required } : {}),
    ...(!clientSecret.trim() ? { clientSecret: required } : {}),
  }
  const client = {
    clientId: clientId.trim(), clientSecret: clientSecret.trim(),
    ...(connectionFields.length ? { connectionFields: checked.values } : {}),
  }
  return { errors, client }
}

export const AppOwnClientForm = ({
  agentName,
  appName,
  connectionFields = [],
  initialFieldValues = {},
  onSubmit,
  pending,
  refusedFields,
}: {
  /** In a conversation, the agent that asked: it never sees the secret. */
  agentName?: string
  appName: string
  /** For an app at the customer's own address: where the client was made, asked with it. */
  connectionFields?: readonly ConnectionField[]
  initialFieldValues?: Readonly<Record<string, string>>
  onSubmit: (client: AppOwnClient) => void
  pending: boolean
  /** The server's refusal of the last submission, by field, shown until the person edits it. */
  refusedFields?: Readonly<Record<string, string>> | null
}) => {
  const { t: commonT } = useTranslation('common')
  const idField = useId()
  const secretField = useId()
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [values, setValues] = useState<Record<string, string>>({ ...initialFieldValues })
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | undefined>>({})
  const [edited, setEdited] = useState<ReadonlySet<string>>(new Set())

  useTranscriptRowRetention(Boolean(clientId || clientSecret) || pending)
  const shown = {
    ...Object.fromEntries(Object.entries(refusedFields ?? {}).filter(([key]) => !edited.has(key))),
    ...Object.fromEntries(Object.entries(fieldErrors).filter((entry): entry is [string, string] => Boolean(entry[1]))),
  }

  return (
    <form
      className="mt-3 grid gap-2"
      data-testid="app-setup-own-app"
      noValidate
      onClick={(event) => event.stopPropagation()}
      onSubmit={(event) => {
        event.preventDefault()
        event.stopPropagation()
        const { errors, client } = checkAppClient(connectionFields, values, appName,
          clientId, clientSecret, commonT('required'))
        setFieldErrors(errors)
        if (Object.keys(errors).length) return
        setEdited(new Set())
        // The secret leaves this component with the request and is not kept.
        setClientSecret('')
        onSubmit(client)
      }}
    >
      <ConnectionFieldInputs
        appName={appName}
        disabled={pending}
        errors={shown}
        fields={connectionFields}
        onChange={(key, value) => {
          setFieldErrors((current) => ({ ...current, [key]: undefined }))
          setEdited((current) => new Set([...current, key]))
          setValues((current) => ({ ...current, [key]: value }))
        }}
        values={values}
      />
      <FormField error={fieldErrors.clientId} id={idField} label={appText('ownClient.clientId')} required>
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
      <FormField
        error={fieldErrors.clientSecret}
        help={agentName ? appText('ownClient.secretNoteAgent', { name: agentName }) : appText('ownClient.secretNote')}
        id={secretField}
        label={appText('ownClient.clientSecret')}
        required
      >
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
        <button className="admin-button admin-button-primary" disabled={pending} type="submit">
          {appText(pending ? 'ownClient.saving' : 'ownClient.save')}
        </button>
      </div>
    </form>
  )
}
