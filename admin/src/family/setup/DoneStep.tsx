import { findTeamMainChat } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useChannels } from '../../facades/channels/hooks'
import { FamilyButton, FamilyCard, FamilyPage, HelperPortrait } from '../shell'
import { useSetupProgress } from './useSetupProgress'

const FAMILY_CHAT_PATH = '/family/chat'

/**
 * Done: what was put off waits in Me, and the one way on opens the family
 * chat. Pressing it records the whole setup as passed.
 */
export const DoneStep = ({ busy, onOpen }: {
  busy: boolean
  onOpen: (path: string) => void
}) => {
  const { t } = useTranslation('family-setup')
  const channels = useChannels()
  const { progress } = useSetupProgress()
  const chat = findTeamMainChat(channels.data ?? [])
  const putOff = Object.values(progress.steps).includes('later')
  return (
    <FamilyPage title={t('done.title')}>
      <div className="fsetup-step" data-setup-step="done">
        <FamilyCard className="fsetup-welcome">
          <HelperPortrait helper="nessie" label={t('welcome.nessie')} size={72} />
          <div className="fsetup-done-words">
            <p className="fsetup-lede">{t('done.lede')}</p>
            {putOff ? <p className="fsetup-note">{t('done.putOff')}</p> : null}
          </div>
        </FamilyCard>
        <div className="fsetup-actions">
          <FamilyButton className="fsetup-continue" data-testid="family-setup-open-chat" disabled={busy}
            onClick={() => onOpen(chat ? `${FAMILY_CHAT_PATH}/${chat.id}` : FAMILY_CHAT_PATH)}>
            {t('done.open')}
          </FamilyButton>
        </div>
      </div>
    </FamilyPage>
  )
}
