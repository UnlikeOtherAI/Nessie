import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  ALWAYS_ON_SUPERVISOR_CONCERN_KIND,
  SUPERVISOR_CONCERN_KINDS,
  supervisorAlertKindsOf,
  type SupervisorConcernKind,
  type UserPreferences,
} from '@nessie/schemas'

import { Checkbox } from '../../primitives/Checkbox'
import { SettingsGroup } from '../../shared/SettingsRows'
import { useIsOrganizationAdmin, type useUpdatePreferences } from '../../../facades/auth/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useTeamInterface } from '../../../facades/team/interface'
import { claimError } from '../../../lib/claimed-errors'

/**
 * Which kinds of "a supervisor should know" an admin is alerted for
 * (docs/standards/safeguarding-review.md → "Tell a supervisor"). Shown to the
 * team's admins, who are the ones alerted. Safety is always on and cannot be
 * cleared. Each box saves as it is pressed; the bell row and the ring follow
 * the same choice, and push off, focus and quiet hours still decide the ring.
 * A refused save leaves the boxes as the account holds them and says so under
 * them. The mutation is shared with the preferences form, so the failure is
 * this section's own state, not `updatePreferences.isError`.
 * Settings › Notifications places it; so does a child's page in the family's
 * Parents section, where it speaks of parents and children (`family-shell` →
 * `supervision.alertKinds.*`).
 */
export const useSupervisorAlertKinds = ({ preferences, updatePreferences }: {
  preferences: UserPreferences
  updatePreferences: ReturnType<typeof useUpdatePreferences>
}) => {
  const family = useTeamInterface() === 'family'
  const { t, ready } = useTranslation(['settings', 'family-shell'])
  const isAdmin = useIsOrganizationAdmin()
  const [failure, setFailure] = useState<string | null>(null)
  const word = (key: string) => family
    ? t(`supervision.alertKinds.${key}`, { ns: 'family-shell' })
    : t(`notifications.supervision.${key}`, { ns: 'settings' })
  const chosen = supervisorAlertKindsOf(preferences.supervisorAlertKinds)
  const toggle = (kind: SupervisorConcernKind, on: boolean) => {
    const next = SUPERVISOR_CONCERN_KINDS.filter((candidate) =>
      candidate === kind ? on : chosen.has(candidate))
    setFailure(null)
    updatePreferences.mutate({ supervisorAlertKinds: next }, {
      onError: (error) => {
        claimError(error)
        setFailure(formErrorMessage(error, t('notifications.supervision.saveFailed', { ns: 'settings' })))
      },
    })
  }
  return { visible: isAdmin && ready, chosen, failure, word, toggle }
}

export const SupervisorAlertKindsSection = ({ preferences, updatePreferences }: {
  preferences: UserPreferences
  updatePreferences: ReturnType<typeof useUpdatePreferences>
}) => {
  const { visible, chosen, failure, word, toggle } = useSupervisorAlertKinds({ preferences, updatePreferences })
  if (!visible) return null
  return (
    <SettingsGroup description={word('description')} title={word('title')}>
      <div className="settings-group-inset grid gap-1 py-2" data-testid="supervisor-alert-kinds">
        {SUPERVISOR_CONCERN_KINDS.map((kind) => (
          <Checkbox
            checked={chosen.has(kind)}
            description={word(`kinds.${kind}.description`)}
            disabled={kind === ALWAYS_ON_SUPERVISOR_CONCERN_KIND || updatePreferences.isPending}
            key={kind}
            label={word(`kinds.${kind}.label`)}
            onChange={(on) => toggle(kind, on)}
            target="row"
          />
        ))}
        {failure ? (
          <p className="px-1 text-sm text-[color:var(--danger-text)]" data-testid="supervisor-alert-kinds-error" role="alert">
            {failure}
          </p>
        ) : null}
      </div>
    </SettingsGroup>
  )
}
