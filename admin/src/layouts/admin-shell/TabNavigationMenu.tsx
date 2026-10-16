import { useEffect, type RefObject } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { PageHeaderActionMenu } from '../../components/shared/PageHeaderActionMenu'
import { toPublishedBar } from '../../components/shared/screen-bar-actions'
import { NAV_ITEMS } from '../../navigation/nav-items'
import { useNavLabel } from '../../navigation/useNavLabel'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'

type Props = {
  anchorRef: RefObject<HTMLButtonElement | null>
  id?: string
  onClose: () => void
  open: boolean
}

/** iPhone and narrow phone browsers share the same section overflow menu. */
export const TabNavigationMenu = ({ anchorRef, id, onClose, open }: Props) => {
  const { t } = useTranslation('shell')
  const navLabel = useNavLabel()
  const navigation = usePhoneNavigation()
  const location = useLocation()
  const sections = NAV_ITEMS.slice(4)
  const published = toPublishedBar({ title: '', leading: null, onBack: null, navigate: () => {},
    actions: sections.map((item) => ({
      id: item.id, priority: 10, label: navLabel(item.id), kind: 'link', href: item.to,
      icon: item.id === 'search' ? 'search' : 'settings', selected: item.isActive(location.pathname),
    })) })
  useEffect(() => { onClose() }, [location.key, onClose])
  useEffect(() => {
    window.addEventListener('resize', onClose)
    return () => window.removeEventListener('resize', onClose)
  }, [onClose])
  return <PageHeaderActionMenu actions={published.bar.items} anchorRef={anchorRef} id={id}
    label={t('navigation.more')} open={open} onClose={onClose} placement="top-end" onSelect={(selectedId) => {
      const section = sections.find((item) => item.id === selectedId)
      if (!section) return
      onClose()
      navigation?.selectTab(section.to)
    }} />
}
