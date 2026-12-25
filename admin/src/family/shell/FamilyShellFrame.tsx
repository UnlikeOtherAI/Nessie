import { useLayoutEffect, type ComponentType, type ReactNode } from 'react'
import { useLocation, useOutlet } from 'react-router-dom'
import { PersonPictureContext } from '../../components/shared/person-picture'
import { useAppViewport } from '../../navigation/app-viewport'
import { useMobileLayout, useNavigationLayout } from '../../navigation/mobile-shell'
import { SeededRoute, useShellRoutes } from '../../navigation/SeededRoute'
import { SHELL_MAIN_ID, SkipToContentLink } from '../../navigation/SkipToContentLink'
import { ToastProvider } from '../../providers/ToastProvider'
import { PhoneNavigationViewport } from '../../layouts/admin-shell/PhoneNavigationViewport'
import { TransientMenuProvider } from '../../layouts/admin-shell/TransientMenuContext'
import { drawFamilyPerson } from './FamilyPersonPicture'
import { FamilyRail } from './FamilyRail'
import { FamilyTabBar } from './FamilyTabBar'
import { useFamilyNavigation } from './useFamilyNavigation'
import './family-shell.css'

export const FamilyShellFrame = ({ layoutComponent }: { layoutComponent: ComponentType }) => {
  const outlet = useOutlet()
  const { pathname } = useLocation()
  const navigationLayout = useNavigationLayout()
  const mobileLayout = useMobileLayout()
  const routes = useShellRoutes(layoutComponent)
  const { presentation } = useFamilyNavigation()
  useAppViewport()
  // The person's presentation, where the family tokens read it: on the root,
  // so a dialog or a sheet drawn outside this frame is sized the same.
  useLayoutEffect(() => {
    document.documentElement.dataset.familyView = presentation
    return () => { delete document.documentElement.dataset.familyView }
  }, [presentation])
  const phoneLayout = navigationLayout === 'single'
  // A cold start seeds the screens beneath the landed route from the same table.
  const seed = (path: string): ReactNode => <SeededRoute pathname={path} routes={routes} />
  return (
    <PersonPictureContext.Provider value={drawFamilyPerson}><ToastProvider>
      <TransientMenuProvider>
        <SkipToContentLink />
        <div className="family-frame" data-family-shell="" data-family-view={presentation}
          data-navigation={navigationLayout}>
          {mobileLayout ? null : <FamilyRail />}
          <main className="family-main" id={SHELL_MAIN_ID} tabIndex={-1}>
            <PhoneNavigationViewport layout={phoneLayout ? 'single' : 'split'} pathname={pathname} seed={seed}>
              {outlet}
            </PhoneNavigationViewport>
          </main>
          {mobileLayout ? <FamilyTabBar /> : null}
        </div>
      </TransientMenuProvider>
    </ToastProvider></PersonPictureContext.Provider>
  )
}
