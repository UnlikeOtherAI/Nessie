import { useTranslation } from 'react-i18next'

import {
  ALWAYS_ON_SUPERVISOR_CONCERN_KIND,
  SUPERVISOR_CONCERN_KINDS,
  supervisorAlertKindsOf,
  type SupervisorConcernKind,
  type UserPreferences,
} from '@nessie/schemas'

import { Checkbox } from '../../../components/primitives/Checkbox'
import { SettingsGroup } from '../../../components/shared/SettingsRows'
import { useIsOrganizationAdmin, type useUpdatePreferences } from '../../../facades/auth/hooks'

/**
 * Which kinds of "a supervisor should know" an admin is alerted for
 * (docs/standards/safeguarding-review.md → "Tell a supervisor"). Shown to the
 * team's admins, who are the ones alerted. Safety is always on and cannot be
 * cleared. Each box saves as it is pressed; the bell row and the ring follow
 * the same choice, and push off, focus and quiet hours still decide the ring.
 */
export const SupervisorAlertKindsSection = ({ preferences, updatePreferences }: {
  preferences: UserPreferences
  updatePreferences: ReturnType<typeof useUpdatePreferences>
}) => {
  const { t } = useTranslation('settings')
  const isAdmin = useIsOrganizationAdmin()
  if (!isAdmin) return null
  const chosen = supervisorAlertKindsOf(preferences.supervisorAlertKinds)
  const toggle = (kind: SupervisorConcernKind, on: boolean) => {
    const next = SUPERVISOR_CONCERN_KINDS.filter((candidate) =>
      candidate === kind ? on : chosen.has(candidate))
    updatePreferences.mutate({ supervisorAlertKinds: next })
  }
  return (
    <SettingsGroup description={t('notifications.supervision.description')} title={t('notifications.supervision.title')}>
      <div className="settings-group-inset grid gap-1 py-2" data-testid="supervisor-alert-kinds">
        {SUPERVISOR_CONCERN_KINDS.map((kind) => (
          <Checkbox
            checked={chosen.has(kind)}
            description={t(`notifications.supervision.kinds.${kind}.description`)}
            disabled={kind === ALWAYS_ON_SUPERVISOR_CONCERN_KIND || updatePreferences.isPending}
            key={kind}
            label={t(`notifications.supervision.kinds.${kind}.label`)}
            onChange={(on) => toggle(kind, on)}
            target="row"
          />
        ))}
      </div>
    </SettingsGroup>
  )
}
