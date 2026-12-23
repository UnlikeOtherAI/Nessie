import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Icon as NavigationIcon } from '../../components/primitives/icons'
import { FamilyMoreSheet } from './FamilyMoreSheet'
import { FamilyNavButton } from './FamilyNavButton'
import { useFamilyNavigation } from './useFamilyNavigation'

/** The phone browser's bottom bar: four sections and More. A native app draws its own. */
export const FamilyTabBar = () => {
  const { pathname } = useLocation()
  const { t } = useTranslation('family-shell')
  const { counts, more, select, tabs } = useFamilyNavigation()
  const [moreOpen, setMoreOpen] = useState(false)
  const moreActive = more.some((item) => item.isActive(pathname))
  return (
    <nav aria-label={t('navigation.main')} className="family-tabbar">
      {tabs.map((item) => (
        <FamilyNavButton active={item.isActive(pathname)} count={counts.get(item.id)} item={item} key={item.id}
          onSelect={select} />
      ))}
      {more.length ? (
        <button
          aria-current={moreActive ? 'page' : undefined}
          aria-expanded={moreOpen}
          aria-haspopup="dialog"
          className="family-nav-item"
          data-family-section="more"
          onClick={() => setMoreOpen(true)}
          type="button"
        >
          <NavigationIcon className="family-nav-icon" name="ellipsis" />
          <span className="family-nav-label">{t('navigation.more')}</span>
        </button>
      ) : null}
      <FamilyMoreSheet
        items={more}
        onClose={() => setMoreOpen(false)}
        onSelect={select}
        open={moreOpen}
        pathname={pathname}
      />
    </nav>
  )
}
