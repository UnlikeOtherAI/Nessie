import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { familyAsset } from './assets'
import { FamilyNavButton } from './FamilyNavButton'
import { FamilyPicture } from './FamilyPicture'
import { useFamilyNavigation } from './useFamilyNavigation'

/** The left rail wider than a phone: the family's mark, the sections, the person's picture. */
export const FamilyRail = () => {
  const { pathname } = useLocation()
  const { t } = useTranslation('family-shell')
  const { counts, picture, rail, select } = useFamilyNavigation()
  return (
    <nav aria-label={t('navigation.main')} className="family-rail">
      <span className="family-rail-mark">
        <img alt={t('navigation.logo')} height={52} src={familyAsset('logo/mark.webp')} width={52} />
      </span>
      {rail.map((item) => (
        <FamilyNavButton active={item.isActive(pathname)} count={counts.get(item.id)} item={item} key={item.id}
          onSelect={select} />
      ))}
      {picture ? (
        <div className="family-rail-picture">
          <button
            aria-current={picture.isActive(pathname) ? 'page' : undefined}
            aria-label={picture.label}
            className="family-picture-button"
            data-family-section={picture.id}
            onClick={() => select(picture)}
            type="button"
          >
            <FamilyPicture size={40} />
          </button>
        </div>
      ) : null}
    </nav>
  )
}
