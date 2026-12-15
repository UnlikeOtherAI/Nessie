import { useTranslation } from 'react-i18next'

import { COMPUTERS_PATH } from '../../../navigation/computers'
import { SetupDoorway } from '../../shared/SetupDoorway'
import { COMPUTER_GUIDE_URL } from '../executors/home/computer-downloads'
import { NessieComputerIcon } from '../executors/home/computer-glyphs'

/**
 * Dev before the reader can reach any computer: what Dev shows, that it needs
 * a machine running Nessie Computer, and the way to Admin › Computers, which
 * owns installing and connecting one (docs/standards/setup-flows.md). A
 * computer a teammate shared counts, so this is only ever read by somebody
 * with nothing to watch.
 */
export const DevComputerDoorway = () => {
  const { t } = useTranslation('dev')
  const { t: shell } = useTranslation('shell')
  return (
    <SetupDoorway
      guide={{ href: COMPUTER_GUIDE_URL, label: t('doorway.guide') }}
      home={{
        place: [shell('navigation.admin'), shell('adminNav.adminNavigation.groups.computers')],
        to: COMPUTERS_PATH,
      }}
      mark={<NessieComputerIcon size={72} />}
      testId="dev-setup-doorway"
      title={t('doorway.title')}
    >
      {t('doorway.body')}
    </SetupDoorway>
  )
}
