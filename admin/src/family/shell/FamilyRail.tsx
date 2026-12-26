import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FamSidebar, FamTab } from '@nessie/family-ui'

import { activeTeam } from '../../lib/teams'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { familyAsset } from './assets'
import { FamilyNavButton } from './FamilyNavButton'
import { FamilyPicture } from './FamilyPicture'
import { useFamilyNavigation } from './useFamilyNavigation'

/** The sidebar of a screen wider than a phone: the family's name, the sections, and the person at its foot. */
export const FamilyRail = () => {
  const { pathname } = useLocation()
  const { t } = useTranslation('family-shell')
  const { me } = useAuthSession()
  const { counts, picture, rail, select } = useFamilyNavigation()
  return (
    <FamSidebar
      foot={picture ? (
        <FamTab current={picture.isActive(pathname)} data-family-section={picture.id} icon={<FamilyPicture size="regular" />}
          onOpen={() => select(picture)}>
          {me?.user.displayName?.trim() || picture.label}
        </FamTab>
      ) : null}
      label={t('navigation.main')}
      mark={<img alt="" src={familyAsset('logo/mark.webp')} />}
      name={activeTeam(me)?.label ?? t('navigation.logo')}
    >
      {rail.map((item) => (
        <FamilyNavButton active={item.isActive(pathname)} count={counts.get(item.id)} item={item} key={item.id}
          onSelect={select} />
      ))}
    </FamSidebar>
  )
}
