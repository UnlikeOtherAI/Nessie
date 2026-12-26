import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FamTab, FamTabBar } from '@nessie/family-ui'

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
  return (
    <FamTabBar label={t('navigation.main')}>
      {tabs.map((item) => (
        <FamilyNavButton active={item.isActive(pathname)} count={counts.get(item.id)} item={item} key={item.id}
          onSelect={select} />
      ))}
      {more.length ? (
        <FamTab aria-expanded={moreOpen} aria-haspopup="dialog" current={more.some((item) => item.isActive(pathname))}
          data-family-section="more" icon={<NavigationIcon className="family-nav-icon" name="ellipsis" />}
          onOpen={() => setMoreOpen(true)}>
          {t('navigation.more')}
        </FamTab>
      ) : null}
      <FamilyMoreSheet items={more} onClose={() => setMoreOpen(false)} onSelect={select} open={moreOpen}
        pathname={pathname} />
    </FamTabBar>
  )
}
