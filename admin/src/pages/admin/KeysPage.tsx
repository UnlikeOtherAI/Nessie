import { useTranslation } from 'react-i18next'

import type { SettingsTabHostProps } from '../../components/shared/SettingsPanel'
import { SecurityKeysRedirect } from '../settings/SecurityKeysRedirect'
import { SecretsPanel } from '../settings/SecretsPanel'

/**
 * Keys: the organisation's credentials, which every team and person inherits,
 * and the working team's own over them — together on one page, the same
 * `SecretsPanel` Saved keys uses. Saving or revoking a shared key is for
 * organisation owners and admins, who choose in the form whether a new key is
 * the team's or the whole organisation's; anybody else reads what is in force.
 * Another team's keys are that team's: switch team to see them.
 */
export const KeysPage = SecurityKeysRedirect

export const KeysPanel = ({ host: parentHost }: { host?: SettingsTabHostProps }) => {
  const { t } = useTranslation('operations')
  const host: SettingsTabHostProps = {
    eyebrow: t('adminPages.organisation'), title: t('adminPages.keys'), ...parentHost,
  }
  return <SecretsPanel host={host} scope="team" />
}
