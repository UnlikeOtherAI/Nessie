import type { AppConnectionFailureCode, AppSetupCardPresenter } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

/**
 * The parts of an app connection card that an app with its own sign-in client
 * needs: why a sign-in failed, in words with the fix beside them, and the
 * choice between the organisations a sign-in authorised. The form for a
 * person's own API app is the Apps one (`apps/AppOwnClientForm.tsx`).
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
