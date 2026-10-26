import { useTranscriptRowRetention } from '../../primitives/transcript-row-state'
import type { AppConnectionFailureCode, AppSetupCardPresenter } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyField } from '../../shared/CopyField'
import { OAuthClientForm } from '../../shared/OAuthClientForm'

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
  const [retained, setRetained] = useState(false)
  useTranscriptRowRetention(retained)
  return <div className="mt-3"><OAuthClientForm pending={pending}
    secretHelp={t('child.appSetup.ownApp.secretNote', { name: agentName })}
    onRetainChange={setRetained}
    onSubmit={client => onSubmit({ clientId: client.clientId, clientSecret: client.clientSecret! })} /></div>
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
