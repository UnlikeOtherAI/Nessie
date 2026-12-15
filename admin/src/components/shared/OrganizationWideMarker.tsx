import { useTranslation } from 'react-i18next'

import { Pill } from '../primitives/Pill'

/**
 * The one mark of an organisation-wide team — a team everyone in the
 * organisation is in (docs/standards/team-model.md). Drawn wherever a team is
 * named for choosing or managing it: the team picker, Admin › Teams and the
 * team's own page.
 */
export const OrganizationWideMarker = () => {
  const { t } = useTranslation('shell')
  return (
    <Pill data-testid="organization-wide-marker" radius="chip" size="sm" tone="info" uppercase={false}>
      {t('teams.organizationWideMarker')}
    </Pill>
  )
}
