import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { PageHeaderActionMenu } from '../../components/shared/PageHeaderActionMenu'
import { toPublishedBar } from '../../components/shared/screen-bar-actions'
import { NAV_ITEMS } from '../../navigation/nav-items'
import { useNavLabel } from '../../navigation/useNavLabel'
import { usePhoneNavigation } from './PhoneNavigationProvider'
import { useTransientMenu } from './TransientMenuContext'

/** The native fifth tab is a trigger for the web's existing section navigation. */
export const NativeTabMenu = () => {
  const { t } = useTranslation('common')
  const navLabel = useNavLabel()
  const navigation = usePhoneNavigation()
  const location = useLocation()
  const anchorRef = useRef<HTMLButtonElement>(null)
  const { close, toggle, isOpen } = useTransientMenu()
  const sections = NAV_ITEMS.slice(4)
  const published = toPublishedBar({ title: '', leading: null, onBack: null, navigate: () => {},
    actions: sections.map((item) => ({
    id: item.id, priority: 10, label: navLabel(item.id), kind: 'link', href: item.to,
    icon: item.id === 'search' ? 'search' : 'settings', selected: item.isActive(location.pathname),
  })) })
  useEffect(() => {
    const target = window as Window & { __nessieToggleTabMenu?: () => void }
    target.__nessieToggleTabMenu = toggle
    return () => { delete target.__nessieToggleTabMenu }
  }, [toggle])
  useEffect(() => { close() }, [close, location.key])
  useEffect(() => {
    window.addEventListener('resize', close)
    return () => window.removeEventListener('resize', close)
  }, [close])
  return <>
    <button aria-hidden="true" className="pointer-events-none fixed right-3 h-px w-px opacity-0"
      style={{ bottom: 'var(--nessie-native-phone-tabbar-clearance, 88px)' }} ref={anchorRef} tabIndex={-1} type="button" />
    <PageHeaderActionMenu actions={published.bar.items} anchorRef={anchorRef} label={t('header.moreActions')}
      open={isOpen} onClose={close} placement="top-end" onSelect={(id) => {
        const section = sections.find((item) => item.id === id)
        if (!section) return
        close()
        navigation?.selectTab(section.to)
      }} />
  </>
}
