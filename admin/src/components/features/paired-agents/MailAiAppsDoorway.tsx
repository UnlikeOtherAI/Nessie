import { useTranslation } from 'react-i18next'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { usePersonalSettingsPath } from '../../../navigation/usePersonalSettingsPath'
import { Icon } from '../../primitives/icons'
import { SetupDoorway } from '../../shared/SetupDoorway'

/** Your own connected programs: Security › Nessie MCP, in whichever settings context is open. */
export const PROGRAMS_PATH = '/settings/security?tab=programs'

/** How to connect ChatGPT, Claude or Codex, on nessie.works. */
const AI_APPS_GUIDE_URL = 'https://nessie.works/docs/connect'

/** Opens your Programs list, keeping you inside the settings context you came from. */
export const useOpenPrograms = () => {
  const navigate = useOpenRoute()
  const settingsPath = usePersonalSettingsPath()
  return () => void navigate(settingsPath(PROGRAMS_PATH))
}

/**
 * Where a person reading their mail learns that an AI app can be asked about
 * it, and how: one doorway shared by Clients › Mailboxes, a mailbox's account
 * page and a Clients email channel. A live mailbox is read through the mail
 * permission and the mailboxes ticked when the app connects; a Clients
 * channel's conversations are read through Read Clients and only as far as
 * Clients has received them. Either way the button only opens Programs, named
 * as the settings menus name it, with the AI-app guide beside it
 * (docs/standards/setup-flows.md): connecting is the app's own sign-in, and
 * adding a mailbox grants nothing.
 */
export const MailAiAppsDoorway = ({ kind = 'inbox' }: { kind?: 'mailbox' | 'channel' | 'inbox' }) => {
  const { t } = useTranslation('settings')
  const { t: shell } = useTranslation('shell')
  const settingsPath = usePersonalSettingsPath()
  const messageKey = kind === 'mailbox'
    ? 'pairedAgents.mailDoorway.mailbox'
    : kind === 'channel'
      ? 'pairedAgents.mailDoorway.channel'
      : 'pairedAgents.mailDoorway.inbox'
  return (
    <SetupDoorway
      guide={{ href: AI_APPS_GUIDE_URL }}
      home={{
        place: [shell('overhaul.yourSettings'), shell('overhaul.settingsNav.security'), t('security.nessieMcp')],
        to: settingsPath(PROGRAMS_PATH),
      }}
      mark={<Icon name="bot" size="lg" />}
      testId={`mail-ai-apps-doorway-${kind}`}
      title={t('pairedAgents.mailDoorway.title')}
    >
      {t(messageKey)}
    </SetupDoorway>
  )
}
