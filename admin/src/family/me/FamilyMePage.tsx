import { PERSON_COLOURS, type PersonColour } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { FormOfAddressField } from '../../components/features/person-settings/FormOfAddressField'
import { PersonColourChoice } from '../../components/features/person-settings/PersonColourChoice'
import { usePersonSettings } from '../../facades/person-settings/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { SetupDoorwayCard } from '../setup/doorway'
import { FamilyCard, FamilyPage } from '../shell'
import { AccountCard, LanguageCard } from './AccountCard'
import { ConnectionsCard } from './ConnectionsCard'
import { PictureCard } from './PictureCard'
import { showsOwnConnections } from './viewer'
import './family-me.css'

/**
 * Me: how a person appears to the family and is spoken to — their picture,
 * colour, what helpers call them and their language — and their own email and
 * calendar. Everyone has it, children included, and it only ever changes the
 * signed-in person's own settings (docs/standards/person-settings.md).
 */
export const FamilyMePage = () => {
  const { t } = useTranslation('family-me')
  const { me } = useAuthSession()
  const settings = usePersonSettings()
  const names = Object.fromEntries(PERSON_COLOURS.map((colour) =>
    [colour, t(`colour.names.${colour}`)])) as Record<PersonColour, string>
  return (
    <FamilyPage subtitle={t('subtitle')} title={t('title')}>
      {settings.isError ? (
        <p className="fme-error" role="alert">
          {t('loadFailed')}{' '}
          <button className="fme-link" onClick={() => void settings.refetch()} type="button">{t('retry')}</button>
        </p>
      ) : null}
      <div className="fme-layout">
        <div className="fme-column">
          <PictureCard colour={settings.colour} />
          <FamilyCard className="fme-colour" title={t('colour.title')}>
            <p className="fme-note">{t('colour.hint')}</p>
            <PersonColourChoice labels={{ ariaLabel: t('colour.title'), names, saveFailed: t('colour.saveFailed') }} size={48} />
          </FamilyCard>
        </div>
        <div className="fme-column">
          <FamilyCard className="fme-address" title={t('address.title')}>
            <FormOfAddressField
              labels={{
                label: t('address.label'),
                hint: t('address.hint'),
                placeholder: t('address.placeholder'),
                save: t('address.save'),
                saved: t('address.saved'),
                saveFailed: t('address.saveFailed'),
              }}
            />
          </FamilyCard>
          <LanguageCard />
          {showsOwnConnections(me) ? <ConnectionsCard /> : null}
          <SetupDoorwayCard />
          <AccountCard />
        </div>
      </div>
    </FamilyPage>
  )
}
