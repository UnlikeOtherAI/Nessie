import { useTranscriptRowRetention } from '../../primitives/transcript-row-state'
import type { AppConnectionFailureCode, AppSetupCardPresenter } from '@nessie/schemas'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyField } from '../../shared/CopyField'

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
  onSubmit,
  pending,
}: {
  agentName: string
  onSubmit: (client: { clientId: string; clientSecret: string }) => void
  pending: boolean
}) => {
  const { t } = useTranslation('channels')
  const idField = useId()
  const secretField = useId()
  const noteId = useId()
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')

  useTranscriptRowRetention(Boolean(clientId || clientSecret) || pending)

  return (
    <form
      className="mt-3 grid gap-2"
      data-testid="app-setup-own-app"
      onClick={(event) => event.stopPropagation()}
      onSubmit={(event) => {
        event.preventDefault()
        event.stopPropagation()
        const client = { clientId: clientId.trim(), clientSecret: clientSecret.trim() }
        // The secret leaves this component with the request and is not kept.
        setClientSecret('')
        onSubmit(client)
      }}
    >
      <label className="grid gap-1 text-sm text-[color:var(--tx2)]" htmlFor={idField}>
        {t('child.appSetup.ownApp.clientId')}
        <input
          autoComplete="off"
          className="admin-input"
          disabled={pending}
          id={idField}
          onChange={(event) => setClientId(event.target.value)}
          required
          value={clientId}
        />
      </label>
      <label className="grid gap-1 text-sm text-[color:var(--tx2)]" htmlFor={secretField}>
        {t('child.appSetup.ownApp.clientSecret')}
        <input
          aria-describedby={noteId}
          autoComplete="off"
          className="admin-input"
          disabled={pending}
          id={secretField}
          onChange={(event) => setClientSecret(event.target.value)}
          required
          type="password"
          value={clientSecret}
        />
      </label>
      <p className="text-xs text-[color:var(--tx3)]" id={noteId}>
        {t('child.appSetup.ownApp.secretNote', { name: agentName })}
      </p>
      <div>
        <button
          className="admin-button admin-button-primary"
          disabled={pending || !clientId.trim() || !clientSecret.trim()}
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
