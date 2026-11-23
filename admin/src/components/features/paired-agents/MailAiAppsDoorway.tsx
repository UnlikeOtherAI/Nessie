import { useTranslation } from 'react-i18next'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { usePersonalSettingsPath } from '../../../navigation/usePersonalSettingsPath'
import { Section } from '../../shared/PageBody'

/** Your own connected programs: Security › Nessie MCP, in whichever settings context is open. */
export const PROGRAMS_PATH = '/settings/security?tab=programs'

/** Opens your Programs list, keeping you inside the settings context you came from. */
export const useOpenPrograms = () => {
  const navigate = useOpenRoute()
  const settingsPath = usePersonalSettingsPath()
  return () => void navigate(settingsPath(PROGRAMS_PATH))
}

/**
 * Where a person reading their mail learns that an AI app can be asked about
 * it, and how: one section shared by Clients › Mailboxes, a mailbox's account
 * page and a Clients email channel. A live mailbox is read through the mail
 * permission and the mailboxes ticked when the app connects; a Clients
 * channel's conversations are read through Read Clients and only as far as
 * Clients has received them. Either way the button only opens Programs:
 * connecting is the app's own sign-in, and adding a mailbox grants nothing.
 */
export const MailAiAppsDoorway = ({ kind }: { kind: 'mailbox' | 'channel' }) => {
  const { t } = useTranslation('settings')
  const openPrograms = useOpenPrograms()
  return (
    <Section
      description={t(kind === 'mailbox' ? 'pairedAgents.mailDoorway.mailbox' : 'pairedAgents.mailDoorway.channel')}
      title={t('pairedAgents.mailDoorway.title')}
    >
      <div>
        <button className="admin-button admin-button-secondary admin-button-compact" onClick={openPrograms} type="button">
          {t('pairedAgents.mailDoorway.open')}
        </button>
      </div>
    </Section>
  )
}
